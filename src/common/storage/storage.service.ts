import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import * as fs from 'fs';
import * as path from 'path';

/**
 * StorageService - Lưu trữ data lên Walrus (decentralized)
 * 
 * Data flow:
 * 1. App data (users, projects, deployments) -> JSON -> Upload to Walrus
 * 2. Mỗi user có 1 blob chứa data của họ
 * 3. Index blob chứa mapping: walletAddress -> userDataBlobId
 */

export interface User {
  id: string;
  githubId: string;
  username: string;
  email?: string;
  avatarUrl?: string;
  githubAccessToken?: string;
  walletAddress?: string;
  createdAt: string;
}

export interface Project {
  id: string;
  userId: string;
  name: string;
  slug: string;
  description?: string;
  repoUrl: string;
  repoName: string;
  repoBranch: string;
  framework: string;
  buildCommand: string;
  outputDir: string;
  installCommand: string;
  network?: 'testnet' | 'mainnet';
  // Walrus storage duration in epochs (max 53)
  epochs?: number;
  walrusBlobId?: string;
  walrusSiteUrl?: string;
  walrusObjectId?: string; // Sui object ID of the Walrus site (0x...)
  walrusManifest?: Record<string, { blob_id: string; content_type: string }>; // Path -> Blob mapping
  suinsName?: string; // Deprecated, use suinsDomain
  suinsDomain?: string;
  isPrivate?: boolean;        // If true, files are Seal-encrypted
  sealSiteId?: string;        // Sui object ID of Site (for Seal access control)
  createdAt: string;
  updatedAt: string;
}

export interface Deployment {
  id: string;
  projectId: string;
  userId: string;
  status: 'PENDING' | 'BUILDING' | 'DEPLOYING' | 'SUCCESS' | 'FAILED' | 'CANCELLED';
  branch: string;
  commitHash?: string;
  commitMessage?: string;
  buildLogs?: string;
  buildDuration?: number;
  walrusBlobId?: string;
  walrusUrl?: string;
  errorMessage?: string;
  deploymentMode?: 'test' | 'real';
  userWalletAddress?: string;
  // Walrus storage duration in epochs (max 53)
  epochs?: number;
  createdAt: string;
  completedAt?: string;
}

interface UserData {
  user: User;
  projects: Project[];
  deployments: Deployment[];
}

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly publisherUrl: string;
  private readonly aggregatorUrl: string;
  private readonly dataFilePath: string;

  // In-memory cache (for MVP - will sync with Walrus)
  private users: Map<string, User> = new Map();
  private projects: Map<string, Project> = new Map();
  private deployments: Map<string, Deployment> = new Map();

  // Index: githubId -> userId
  private githubIndex: Map<string, string> = new Map();

  constructor(private configService: ConfigService) {
    this.publisherUrl = this.configService.get('WALRUS_PUBLISHER_URL') ||
      'https://publisher.walrus-testnet.walrus.space';
    this.aggregatorUrl = this.configService.get('WALRUS_AGGREGATOR_URL') ||
      'https://aggregator.walrus-testnet.walrus.space';

    // ✅ FIX: Data file path OUTSIDE project to avoid watch mode reload
    // Store in parent directory to prevent webpack from watching it
    const dataDir = path.join(process.cwd(), '..', 'clickwal-data');
    this.dataFilePath = path.join(dataDir, 'storage.json');

    // Ensure data directory exists
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
  }

  /**
   * Load data from file on module init
   */
  async onModuleInit() {
    await this.loadFromFile();
  }

  /**
   * Save all data to file
   */
  private async saveToFile() {
    try {
      const data = {
        users: Array.from(this.users.values()),
        projects: Array.from(this.projects.values()),
        deployments: Array.from(this.deployments.values()),
        githubIndex: Array.from(this.githubIndex.entries()),
        lastSaved: new Date().toISOString(),
      };

      fs.writeFileSync(this.dataFilePath, JSON.stringify(data, null, 2), 'utf-8');
      this.logger.log(`💾 Data saved to ${this.dataFilePath}`);
    } catch (error) {
      this.logger.error(`Failed to save data to file: ${error.message}`);
    }
  }

  /**
   * Load data from file
   */
  private async loadFromFile() {
    try {
      if (!fs.existsSync(this.dataFilePath)) {
        this.logger.log('No existing data file found, starting fresh');
        return;
      }

      const fileContent = fs.readFileSync(this.dataFilePath, 'utf-8');
      const data = JSON.parse(fileContent);

      // Restore users
      if (data.users && Array.isArray(data.users)) {
        this.users = new Map(data.users.map((u: User) => [u.id, u]));
        this.logger.log(`📂 Loaded ${this.users.size} users`);
      }

      // Restore projects
      if (data.projects && Array.isArray(data.projects)) {
        this.projects = new Map(data.projects.map((p: Project) => [p.id, p]));
        this.logger.log(`📂 Loaded ${this.projects.size} projects`);
      }

      // Restore deployments
      if (data.deployments && Array.isArray(data.deployments)) {
        this.deployments = new Map(data.deployments.map((d: Deployment) => [d.id, d]));
        this.logger.log(`📂 Loaded ${this.deployments.size} deployments`);
      }

      // Restore github index
      if (data.githubIndex && Array.isArray(data.githubIndex)) {
        this.githubIndex = new Map(data.githubIndex);
      }

      this.logger.log(`✅ Data loaded from ${this.dataFilePath}`);
    } catch (error) {
      this.logger.error(`Failed to load data from file: ${error.message}`);
      this.logger.warn('Starting with empty storage');
    }
  }

  // ============ USER METHODS ============

  async createUser(data: Omit<User, 'id' | 'createdAt'>): Promise<User> {
    const user: User = {
      ...data,
      id: this.generateId(),
      createdAt: new Date().toISOString(),
    };

    this.users.set(user.id, user);
    this.githubIndex.set(user.githubId, user.id);

    await this.saveToFile();
    this.logger.log(`Created user: ${user.username}`);
    return user;
  }

  async findUserByGithubId(githubId: string): Promise<User | null> {
    const userId = this.githubIndex.get(githubId);
    if (!userId) return null;
    return this.users.get(userId) || null;
  }

  async findUserById(id: string): Promise<User | null> {
    return this.users.get(id) || null;
  }

  async updateUser(id: string, data: Partial<User>): Promise<User | null> {
    const user = this.users.get(id);
    if (!user) return null;

    const updated = { ...user, ...data };
    this.users.set(id, updated);
    await this.saveToFile();
    return updated;
  }

  // ============ PROJECT METHODS ============

  async createProject(data: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>): Promise<Project> {
    const project: Project = {
      ...data,
      id: this.generateId(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.projects.set(project.id, project);
    await this.saveToFile();
    this.logger.log(`Created project: ${project.name}`);
    return project;
  }

  async findProjectsByUserId(userId: string): Promise<Project[]> {
    return Array.from(this.projects.values())
      .filter(p => p.userId === userId)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  async findProjectById(id: string): Promise<Project | null> {
    return this.projects.get(id) || null;
  }

  async findProjectBySlug(slug: string): Promise<Project | null> {
    return Array.from(this.projects.values()).find(p => p.slug === slug) || null;
  }

  async updateProject(id: string, data: Partial<Project>): Promise<Project | null> {
    const project = this.projects.get(id);
    if (!project) return null;

    const updated = {
      ...project,
      ...data,
      updatedAt: new Date().toISOString()
    };
    this.projects.set(id, updated);
    await this.saveToFile();
    return updated;
  }

  async deleteProject(id: string): Promise<boolean> {
    // Also delete related deployments
    const deploymentIds = Array.from(this.deployments.values())
      .filter(d => d.projectId === id)
      .map(d => d.id);

    deploymentIds.forEach(did => this.deployments.delete(did));

    const deleted = this.projects.delete(id);
    await this.saveToFile();
    return deleted;
  }

  // ============ DEPLOYMENT METHODS ============

  async createDeployment(data: Omit<Deployment, 'id' | 'createdAt'>): Promise<Deployment> {
    const deployment: Deployment = {
      ...data,
      id: this.generateId(),
      createdAt: new Date().toISOString(),
    };

    this.deployments.set(deployment.id, deployment);
    await this.saveToFile();
    this.logger.log(`Created deployment: ${deployment.id}`);
    return deployment;
  }

  async findDeploymentsByUserId(userId: string, projectId?: string): Promise<Deployment[]> {
    return Array.from(this.deployments.values())
      .filter(d => d.userId === userId && (!projectId || d.projectId === projectId))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  async findDeploymentById(id: string): Promise<Deployment | null> {
    return this.deployments.get(id) || null;
  }

  async updateDeployment(id: string, data: Partial<Deployment>): Promise<Deployment | null> {
    const deployment = this.deployments.get(id);
    if (!deployment) return null;

    const updated = { ...deployment, ...data };
    this.deployments.set(id, updated);
    await this.saveToFile();
    return updated;
  }

  // ============ WALRUS SYNC METHODS ============

  /**
   * Save user data to Walrus
   */
  async saveToWalrus(userId: string): Promise<string | null> {
    try {
      const user = this.users.get(userId);
      if (!user) return null;

      const userData: UserData = {
        user,
        projects: await this.findProjectsByUserId(userId),
        deployments: await this.findDeploymentsByUserId(userId),
      };

      const blobId = await this.uploadBlob(
        Buffer.from(JSON.stringify(userData)),
        'application/json'
      );

      this.logger.log(`Saved user data to Walrus: ${blobId}`);
      return blobId;

    } catch (error) {
      this.logger.error('Failed to save to Walrus:', error.message);
      return null;
    }
  }

  /**
   * Load user data from Walrus
   */
  async loadFromWalrus(blobId: string): Promise<UserData | null> {
    try {
      const response = await axios.get(
        `${this.aggregatorUrl}/v1/blobs/${blobId}`,
        { responseType: 'text' }
      );

      const userData: UserData = JSON.parse(response.data);

      // Restore to memory
      this.users.set(userData.user.id, userData.user);
      this.githubIndex.set(userData.user.githubId, userData.user.id);

      userData.projects.forEach(p => this.projects.set(p.id, p));
      userData.deployments.forEach(d => this.deployments.set(d.id, d));

      this.logger.log(`Loaded user data from Walrus: ${blobId}`);
      return userData;

    } catch (error) {
      this.logger.error('Failed to load from Walrus:', error.message);
      return null;
    }
  }

  /**
   * Upload blob to Walrus
   */
  private async uploadBlob(content: Buffer, contentType: string): Promise<string> {
    const response = await axios.put(
      `${this.publisherUrl}/v1/blobs`,
      content,
      {
        headers: { 'Content-Type': contentType },
        params: { epochs: 100 },
      }
    );

    if (response.data?.newlyCreated?.blobObject?.blobId) {
      return response.data.newlyCreated.blobObject.blobId;
    } else if (response.data?.alreadyCertified?.blobId) {
      return response.data.alreadyCertified.blobId;
    }

    throw new Error('Failed to get blob ID');
  }

  /**
   * Generate unique ID
   */
  private generateId(): string {
    return `${Date.now().toString(36)}_${Math.random().toString(36).substr(2, 9)}`;
  }

  // ============ STATS ============

  getStats() {
    return {
      users: this.users.size,
      projects: this.projects.size,
      deployments: this.deployments.size,
    };
  }
}
