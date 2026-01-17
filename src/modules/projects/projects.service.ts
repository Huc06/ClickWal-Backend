import { Injectable, Logger, NotFoundException, ConflictException } from '@nestjs/common';
import { StorageService } from '@/common/storage/storage.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';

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
      isPrivate: dto.isPrivate || false, // Seal encryption flag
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
}

