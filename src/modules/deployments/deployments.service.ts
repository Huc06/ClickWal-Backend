import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { StorageService, Deployment } from '@/common/storage/storage.service';
import { WalrusService } from './services/walrus.service';
import { BuildService } from './services/build.service';
import { CreateDeploymentDto } from './dto/create-deployment.dto';

@Injectable()
export class DeploymentsService {
  private readonly logger = new Logger(DeploymentsService.name);

  constructor(
    private storage: StorageService,
    private walrusService: WalrusService,
    private buildService: BuildService,
  ) {}

  async create(userId: string, dto: CreateDeploymentDto) {
    // Verify project exists and belongs to user
    const project = await this.storage.findProjectById(dto.projectId);

    if (!project || project.userId !== userId) {
      throw new NotFoundException('Project not found');
    }

    // Create deployment record
    const deployment = await this.storage.createDeployment({
      projectId: dto.projectId,
      userId,
      branch: dto.branch || project.repoBranch,
      commitHash: dto.commitHash,
      commitMessage: dto.commitMessage,
      status: 'PENDING',
    });

    // Start deployment process (async)
    this.startDeployment(deployment.id);

    return deployment;
  }

  async startDeployment(deploymentId: string) {
    try {
      // Update status to BUILDING
      await this.updateStatus(deploymentId, 'BUILDING');

      const deployment = await this.storage.findDeploymentById(deploymentId);
      if (!deployment) return;

      const project = await this.storage.findProjectById(deployment.projectId);
      if (!project) return;

      const startTime = Date.now();

      // Step 1: Clone and build
      const buildResult = await this.buildService.build({
        repoUrl: project.repoUrl,
        branch: deployment.branch,
        installCommand: project.installCommand,
        buildCommand: project.buildCommand,
        outputDir: project.outputDir,
      });

      // Update build logs
      await this.storage.updateDeployment(deploymentId, { 
        buildLogs: buildResult.logs 
      });

      if (!buildResult.success) {
        throw new Error(buildResult.error || 'Build failed');
      }

      // Step 2: Deploy to Walrus Sites
      await this.updateStatus(deploymentId, 'DEPLOYING');

      const walrusResult = await this.walrusService.deploy(
        buildResult.outputPath,
        project.slug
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

      // Update project with latest deployment info
      await this.storage.updateProject(project.id, {
        walrusBlobId: walrusResult.blobId,
        walrusSiteUrl: walrusResult.url,
        walrusManifest: walrusResult.manifest,
      });

      this.logger.log(`🎉 Deployment SUCCESS!`);
      this.logger.log(`📦 Blob ID: ${walrusResult.blobId}`);
      this.logger.log(`🌐 Site URL: ${walrusResult.url}`);
      this.logger.log(`🆔 Object ID: ${walrusResult.objectId || 'N/A'}`);

    } catch (error) {
      await this.storage.updateDeployment(deploymentId, {
        status: 'FAILED',
        errorMessage: error.message,
        completedAt: new Date().toISOString(),
      });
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

  private async updateStatus(deploymentId: string, status: Deployment['status']) {
    return this.storage.updateDeployment(deploymentId, { status });
  }
}

