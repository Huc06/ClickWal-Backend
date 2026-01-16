import { Injectable, Logger, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { StorageService } from '@/common/storage/storage.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import axios from 'axios';

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);

  constructor(private storage: StorageService) { }

  async create(userId: string, dto: CreateProjectDto) {
    this.logger.log(`Creating project for user: ${userId}`);
    this.logger.log(`Project data: ${JSON.stringify(dto)}`);

    // Generate slug from name
    const slug = this.generateSlug(dto.name);
    this.logger.log(`Generated slug: ${slug}`);

    // Check if slug already exists
    const existing = await this.storage.findProjectBySlug(slug);
    if (existing) {
      this.logger.warn(`Project with slug "${slug}" already exists`);
      throw new ConflictException('Project with this name already exists');
    }

    // Validate repository exists (for GitHub repos)
    await this.validateRepository(dto.repoUrl, userId);

    const project = await this.storage.createProject({
      userId,
      name: dto.name,
      slug,
      description: dto.description,
      repoUrl: dto.repoUrl,
      repoName: dto.repoName,
      repoBranch: dto.repoBranch || 'main',
      framework: dto.framework || 'vite',
      buildCommand: dto.buildCommand || 'npm run build',
      outputDir: dto.outputDir || 'dist',
      installCommand: dto.installCommand || 'npm install',
      network: dto.network || 'testnet',
      suinsDomain: dto.suinsDomain,
      epochs: dto.epochs, // Optional; Walrus will default if undefined
    });

    this.logger.log(`✅ Project created: ${project.id}`);
    return project;
  }

  async findAll(userId: string) {
    const projects = await this.storage.findProjectsByUserId(userId);

    // Add deployment count for each project
    const projectsWithCount = await Promise.all(
      projects.map(async (project) => {
        const deployments = await this.storage.findDeploymentsByUserId(userId, project.id);
        return {
          ...project,
          _count: { deployments: deployments.length },
          deployments: deployments.slice(0, 1), // Last deployment
        };
      })
    );

    return projectsWithCount;
  }

  async findOne(userId: string, id: string) {
    const project = await this.storage.findProjectById(id);

    if (!project || project.userId !== userId) {
      throw new NotFoundException('Project not found');
    }

    const deployments = await this.storage.findDeploymentsByUserId(userId, id);

    return {
      ...project,
      deployments: deployments.slice(0, 10),
    };
  }

  async findBySlug(slug: string) {
    const project = await this.storage.findProjectBySlug(slug);

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    return project;
  }

  async update(userId: string, id: string, dto: UpdateProjectDto) {
    const project = await this.findOne(userId, id);

    return this.storage.updateProject(project.id, dto);
  }

  async remove(userId: string, id: string) {
    const project = await this.findOne(userId, id);

    await this.storage.deleteProject(project.id);
    return { deleted: true };
  }

  private generateSlug(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .substring(0, 50);
  }

  /**
   * Validate that a GitHub repository exists and is accessible
   * This helps catch typos and private repos early before deployment
   */
  private async validateRepository(repoUrl: string, userId: string): Promise<void> {
    // Only validate GitHub repositories
    if (!repoUrl.includes('github.com')) {
      this.logger.log('Non-GitHub repo, skipping validation');
      return;
    }

    try {
      // Extract owner/repo from URL
      // e.g., https://github.com/owner/repo or https://github.com/owner/repo.git
      const match = repoUrl.match(/github\.com\/([^\/]+\/[^\/]+?)(\.git)?$/);
      if (!match) {
        throw new BadRequestException('Invalid GitHub repository URL format');
      }

      const repoPath = match[1];

      // First, try to access via GitHub API (works for public repos)
      try {
        const apiUrl = `https://api.github.com/repos/${repoPath}`;

        // Get user's GitHub token if available for private repos
        const user = await this.storage.findUserById(userId);
        const headers: any = {};

        if (user?.githubAccessToken) {
          headers['Authorization'] = `Bearer ${user.githubAccessToken}`;
          this.logger.log('Using GitHub token for repo validation');
        }

        const response = await axios.get(apiUrl, { headers, timeout: 5000 });

        if (response.status === 200) {
          this.logger.log(`✅ Repository validated: ${repoPath}`);
          return;
        }
      } catch (apiError) {
        // If API fails, it might be because the repo is private or doesn't exist
        if (apiError.response?.status === 404) {
          throw new BadRequestException(
            `Repository "${repoPath}" not found. Please check:
1. Repository URL is correct
2. Repository exists on GitHub
3. If private, ensure you're logged in with GitHub`
          );
        } else if (apiError.response?.status === 403) {
          throw new BadRequestException(
            `Access denied to repository "${repoPath}". If this is a private repository, please ensure you're logged in with GitHub.`
          );
        }

        // For other errors, just log and continue (network issues, etc.)
        this.logger.warn(`Could not validate repository via API: ${apiError.message}`);
      }
    } catch (error) {
      // Re-throw BadRequestException
      if (error instanceof BadRequestException) {
        throw error;
      }

      // For other errors, just warn and allow creation
      this.logger.warn(`Repository validation failed: ${error.message}`);
    }
  }
}

