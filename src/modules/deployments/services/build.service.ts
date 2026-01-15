import { Injectable, Logger } from '@nestjs/common';
import { exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const execAsync = promisify(exec);

interface BuildConfig {
  repoUrl: string;
  branch: string;
  installCommand: string;
  buildCommand: string;
  outputDir: string;
}

interface BuildResult {
  success: boolean;
  outputPath: string;
  logs: string;
  error?: string;
}

@Injectable()
export class BuildService {
  private readonly logger = new Logger(BuildService.name);
  private readonly buildDir: string;

  constructor() {
    this.buildDir = path.join(os.tmpdir(), 'clickwal-builds');
    if (!fs.existsSync(this.buildDir)) {
      fs.mkdirSync(this.buildDir, { recursive: true });
    }
  }

  async build(config: BuildConfig): Promise<BuildResult> {
    const buildId = Date.now().toString();
    const projectDir = path.join(this.buildDir, buildId);
    let logs = '';

    try {
      this.logger.log(`Starting build ${buildId}`);
      logs += `[${new Date().toISOString()}] Starting build...\n`;

      // Step 1: Clone repository
      logs += `[${new Date().toISOString()}] Cloning repository...\n`;
      await this.cloneRepo(config.repoUrl, config.branch, projectDir);
      logs += `[${new Date().toISOString()}] Repository cloned successfully\n`;

      // Step 2: Install dependencies
      logs += `[${new Date().toISOString()}] Installing dependencies...\n`;
      const installResult = await this.runCommand(config.installCommand, projectDir);
      logs += installResult.stdout + '\n';
      if (installResult.stderr) logs += installResult.stderr + '\n';
      logs += `[${new Date().toISOString()}] Dependencies installed\n`;

      // Step 3: Run build
      logs += `[${new Date().toISOString()}] Running build command...\n`;
      const buildResult = await this.runCommand(config.buildCommand, projectDir);
      logs += buildResult.stdout + '\n';
      if (buildResult.stderr) logs += buildResult.stderr + '\n';
      logs += `[${new Date().toISOString()}] Build completed\n`;

      // Step 4: Verify output
      const outputPath = path.join(projectDir, config.outputDir);
      if (!fs.existsSync(outputPath)) {
        throw new Error(`Output directory "${config.outputDir}" not found`);
      }

      logs += `[${new Date().toISOString()}] Build successful!\n`;
      this.logger.log(`Build ${buildId} completed successfully`);

      return {
        success: true,
        outputPath,
        logs,
      };

    } catch (error) {
      this.logger.error(`Build ${buildId} failed:`, error.message);
      logs += `[${new Date().toISOString()}] ERROR: ${error.message}\n`;

      return {
        success: false,
        outputPath: '',
        logs,
        error: error.message,
      };
    }
    // Note: Cleanup is handled by DeploymentsService after deployment completes
    // to avoid deleting the directory while site-builder is still running
  }

  /**
   * Manually cleanup a build directory
   * Called by DeploymentsService after deployment completes
   */
  cleanupBuildDirectory(outputPath: string): void {
    // Extract the build directory from outputPath
    // outputPath is like: /tmp/clickwal-builds/1234567890/dist
    // We want to cleanup: /tmp/clickwal-builds/1234567890
    const buildDir = path.dirname(outputPath);
    this.cleanup(buildDir);
  }

  private async cloneRepo(repoUrl: string, branch: string, targetDir: string): Promise<void> {
    const command = `git clone --depth 1 --branch ${branch} ${repoUrl} ${targetDir}`;
    await execAsync(command);
  }

  private async runCommand(command: string, cwd: string): Promise<{ stdout: string; stderr: string }> {
    try {
      const { stdout, stderr } = await execAsync(command, {
        cwd,
        maxBuffer: 50 * 1024 * 1024, // 50MB buffer
        timeout: 300000, // 5 minutes timeout
      });
      return { stdout, stderr };
    } catch (error) {
      // exec throws on non-zero exit code
      if (error.stdout || error.stderr) {
        return { stdout: error.stdout || '', stderr: error.stderr || error.message };
      }
      throw error;
    }
  }

  private cleanup(dir: string): void {
    try {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
        this.logger.log(`Cleaned up build directory: ${dir}`);
      }
    } catch (error) {
      this.logger.warn(`Failed to cleanup ${dir}: ${error.message}`);
    }
  }
}



