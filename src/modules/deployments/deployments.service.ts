import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { StorageService, Deployment } from '@/common/storage/storage.service';
import { WalrusService } from './services/walrus.service';
import { BuildService } from './services/build.service';
import { SealService } from '../seal/seal.service';
import { SuinsService } from '../suins/suins.service';
import { PlatformWalletService } from './services/platform-wallet.service';
import { CreateDeploymentDto } from './dto/create-deployment.dto';
import * as fs from 'fs';
import * as path from 'path';

@Injectable()
export class DeploymentsService {
  private readonly logger = new Logger(DeploymentsService.name);

  constructor(
    private storage: StorageService,
    private walrusService: WalrusService,
    private buildService: BuildService,
    private sealService: SealService,
    private suinsService: SuinsService,
    private platformWallet: PlatformWalletService,
  ) { }

  async create(userId: string, dto: CreateDeploymentDto) {
    // Verify project exists and belongs to user
    const project = await this.storage.findProjectById(dto.projectId);

    if (!project || project.userId !== userId) {
      throw new NotFoundException('Project not found');
    }

    // Validate real mode
    if (dto.deploymentMode === 'real' && !dto.userWalletAddress) {
      throw new BadRequestException('User wallet address is required for real mode deployment');
    }

    // Determine epochs (deployment override > project config > undefined)
    const epochs = dto.epochs ?? project.epochs;

    // Create deployment record
    const deployment = await this.storage.createDeployment({
      projectId: dto.projectId,
      userId,
      branch: dto.branch || project.repoBranch,
      commitHash: dto.commitHash,
      commitMessage: dto.commitMessage,
      status: 'PENDING',
      deploymentMode: dto.deploymentMode || 'test',
      userWalletAddress: dto.userWalletAddress,
      epochs,
    });

    // Start deployment process (async)
    this.startDeployment(deployment.id);

    return deployment;
  }

  async startDeployment(deploymentId: string) {
    // Declare buildResult in outer scope for cleanup in finally block
    let buildResult: { success: boolean; outputPath: string; logs: string; error?: string } | null = null;

    try {
      // Update status to BUILDING
      await this.updateStatus(deploymentId, 'BUILDING');

      const deployment = await this.storage.findDeploymentById(deploymentId);
      if (!deployment) return;

      const project = await this.storage.findProjectById(deployment.projectId);
      if (!project) return;

      const startTime = Date.now();
      const network = project.network || 'testnet';
      const deploymentMode = deployment.deploymentMode || 'test';
      const epochs = deployment.epochs ?? project.epochs;

      // Step 0: Check wallet based on mode
      if (deploymentMode === 'test') {
        // Test mode: Use platform wallet
        try {
          const walletStatus = await this.platformWallet.getWalletStatus(network);
          if (!walletStatus.configured) {
            this.logger.warn('⚠️ Platform wallet not configured. site-builder will use Sui CLI config.');
          } else {
            this.logger.log(`💰 Platform wallet balance: ${walletStatus.balance} SUI (Test Mode)`);
          }
        } catch (error) {
          this.logger.warn(`Failed to check wallet status: ${error.message}`);
        }
      } else {
        // Real mode: User wallet
        if (!deployment.userWalletAddress) {
          throw new Error('User wallet address is required for real mode deployment');
        }
        this.logger.log(`💰 Real Mode: User wallet ${deployment.userWalletAddress} will pay gas fees`);
      }

      // Step 1: Clone and build
      // Get user's GitHub token for private repos
      const user = await this.storage.findUserById(deployment.userId);
      const githubToken = user?.githubAccessToken;

      if (githubToken) {
        this.logger.log('🔑 Using GitHub token for authentication');
      }

      buildResult = await this.buildService.build({
        repoUrl: project.repoUrl,
        branch: deployment.branch,
        buildCommand: project.buildCommand,
        outputDir: project.outputDir,
        githubToken,
      });

      // Update build logs
      await this.storage.updateDeployment(deploymentId, {
        buildLogs: buildResult.logs
      });

      if (!buildResult.success) {
        throw new Error(buildResult.error || 'Build failed');
      }

      // Step 2: Handle private deployment (Seal encryption)
      if (project.isPrivate) {
        this.logger.log('🔐 Private deployment - Creating Seal Site object...');

        // Create Site object on-chain for access control
        const siteObjectId = await this.sealService.createSiteOnChain(
          project.name,
          '', // blob_id will be updated after Walrus deploy
          deployment.userId, // owner address (from user record)
        );

        this.logger.log(`✅ Site object created: ${siteObjectId}`);

        // Encrypt all files
        this.logger.log('🔐 Encrypting files with Seal...');
        await this.sealService.encryptDirectory(
          buildResult.outputPath,
          siteObjectId,
        );
        this.logger.log('✅ Files encrypted');

        // Save siteObjectId to project for later use
        await this.storage.updateProject(project.id, {
          sealSiteId: siteObjectId,
        });
      }

      // Step 3: Deploy to Walrus Sites
      await this.updateStatus(deploymentId, 'DEPLOYING');

      const walrusResult = await this.walrusService.deploy(
        buildResult.outputPath,
        project.slug,
        project.network,
        epochs
      );

      // Step 3: Update project and deployment with Walrus info
      const buildDuration = Math.round((Date.now() - startTime) / 1000);

      await this.storage.updateDeployment(deploymentId, {
        status: 'SUCCESS',
        walrusBlobId: walrusResult.blobId,
        walrusUrl: walrusResult.url,
        buildDuration,
        completedAt: new Date().toISOString(),
      });

      // Step 3: (Optional) auto-attach SuiNS domain
      // NOTE: Actual on-chain SuiNS linking is not implemented automatically.
      // The user should link the domain to the Walrus site on suins.io using
      // the Walrus site object ID. We only store suinsDomain on the project
      // when the user explicitly attaches it via the SuiNS API/FE flow.

      // Update project with latest deployment info
      await this.storage.updateProject(project.id, {
        walrusBlobId: walrusResult.blobId,
        walrusSiteUrl: walrusResult.url,
        walrusObjectId: walrusResult.objectId, // Save Sui object ID for SuiNS attachment
        walrusManifest: walrusResult.manifest,
      });

      this.logger.log(`🎉 Deployment SUCCESS!`);
      this.logger.log(`📦 Blob ID: ${walrusResult.blobId}`);
      if (project.suinsDomain) {
        this.logger.log(`🌐 SuiNS Domain: ${project.suinsDomain}`);
      }
      this.logger.log(`🌐 Site URL: ${walrusResult.url}`);
      this.logger.log(`🆔 Object ID: ${walrusResult.objectId || 'N/A'}`);

    } catch (error) {
      await this.storage.updateDeployment(deploymentId, {
        status: 'FAILED',
        errorMessage: error.message,
        completedAt: new Date().toISOString(),
      });
    } finally {
      // Cleanup build directory after deployment completes (success or failure)
      // This ensures site-builder has finished before we delete the directory
      if (buildResult?.outputPath) {
        try {
          this.buildService.cleanupBuildDirectory(buildResult.outputPath);
        } catch (cleanupError) {
          this.logger.warn(`Failed to cleanup build directory: ${cleanupError.message}`);
        }
      }
    }
  }

  async findAll(userId: string, projectId?: string) {
    const deployments = await this.storage.findDeploymentsByUserId(userId, projectId);

    // Add project info
    const deploymentsWithProject = await Promise.all(
      deployments.map(async (deployment) => {
        const project = await this.storage.findProjectById(deployment.projectId);
        return {
          ...deployment,
          project: project ? { name: project.name, slug: project.slug } : null,
        };
      })
    );

    return deploymentsWithProject.slice(0, 50);
  }

  async findOne(userId: string, id: string) {
    const deployment = await this.storage.findDeploymentById(id);

    if (!deployment || deployment.userId !== userId) {
      throw new NotFoundException('Deployment not found');
    }

    const project = await this.storage.findProjectById(deployment.projectId);

    return {
      ...deployment,
      project,
    };
  }

  async cancel(userId: string, id: string) {
    const deployment = await this.findOne(userId, id);

    if (deployment.status === 'SUCCESS' || deployment.status === 'FAILED') {
      throw new Error('Cannot cancel completed deployment');
    }

    return this.storage.updateDeployment(deployment.id, {
      status: 'CANCELLED',
      completedAt: new Date().toISOString(),
    });
  }

  /**
   * Estimate SUI requirement and current balance for a deploy, using the same
   * Sui CLI wallet that site-builder uses. This is a preflight check to inform
   * the user before they deploy, especially on mainnet.
   */
  async estimateSuiForDeploy(
    userId: string,
    network: 'testnet' | 'mainnet' = 'testnet',
    epochs?: number,
  ) {
    // For now this is global per-backend (Sui CLI wallet), not per-user.
    // We still require the caller to be authenticated (userId present).
    this.logger.log(
      `Estimating SUI requirement for deploy (requested by user ${userId}) on ${network}`,
    );
    return this.walrusService.estimateSuiForDeploy(network, epochs);
  }

  /**
   * Check if site-builder CLI is available on the backend server.
   * Note: CLI runs on backend, NOT on user's machine/frontend.
   */
  async checkCliAvailability() {
    return this.walrusService.checkCliAvailability();
  }

  private async updateStatus(deploymentId: string, status: Deployment['status']) {
    return this.storage.updateDeployment(deploymentId, { status });
  }
}

