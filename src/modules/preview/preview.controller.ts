import { Controller, Get, Post, Param, Res, Query, Logger } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Response } from 'express';
import { PreviewService } from './preview.service';
import { StorageService } from '@/common/storage/storage.service';

@ApiTags('preview')
@Controller('preview')
export class PreviewController {
  private readonly logger = new Logger(PreviewController.name);

  constructor(
    private previewService: PreviewService,
    private storage: StorageService,
  ) {}

  /**
   * Service status check
   */
  @Get('test')
  @ApiOperation({ summary: 'Check preview service status' })
  async test() {
    const localAggregator = 'http://127.0.0.1:31415';
    let aggregatorStatus = { running: false, error: '' };
    
    try {
      const axios = require('axios');
      await axios.get(`${localAggregator}/v1/api`, { timeout: 2000 });
      aggregatorStatus = { running: true, error: '' };
    } catch (error) {
      aggregatorStatus = { running: false, error: error.message };
    }

    return {
      service: 'Preview Service',
      status: 'running',
      aggregator: {
        local: aggregatorStatus,
        testnet: 'https://aggregator.walrus-testnet.walrus.space',
        mainnet: 'https://aggregator.walrus-mainnet.walrus.space',
      },
      storage: this.storage.getStats(),
      endpoints: {
        previewSite: 'GET /api/preview/site/:slug',
        previewBlob: 'GET /api/preview/blob/:blobId',
        projectInfo: 'GET /api/preview/info/:slug',
        aggregatorStatus: 'GET /api/preview/aggregator/status',
        serveStatus: 'GET /api/preview/serve/status',
      },
    };
  }

  /**
   * Get preview URLs for a project
   */
  @Get('info/:slug')
  @ApiOperation({ summary: 'Get preview URLs for a project' })
  async getPreviewInfo(@Param('slug') slug: string) {
    const project = await this.storage.findProjectBySlug(slug);
    
    if (!project) {
      return { error: 'Project not found' };
    }

    const blobId = project.walrusBlobId;
    const subdomain = blobId;

    return {
      project: {
        id: project.id,
        name: project.name,
        slug: project.slug,
      },
      preview: {
        local: subdomain ? `http://${subdomain}.localhost:3000` : null,
        walrus: project.walrusSiteUrl || (subdomain ? `https://${subdomain}.walrus.site` : null),
        suins: project.suinsDomain ? `https://${project.suinsDomain}` : null,
        backend: blobId ? `http://localhost:3001/api/preview/site/${project.slug}` : null,
        network: project.network || 'testnet',
      },
      instructions: `
To preview your site:

Option 1: Backend Preview Proxy (Recommended - works immediately)
  ${blobId ? `http://localhost:3001/api/preview/site/${project.slug}` : 'Deploy first'}

Option 2: site-builder serve (requires setup)
  site-builder serve
  Then visit: http://${subdomain || '<subdomain>'}.localhost:3000
      `.trim(),
    };
  }

  /**
   * Debug Walrus preview (testnet vs mainnet) for a project
   */
  @Get('debug/:slug')
  @ApiOperation({ summary: 'Debug Walrus preview for a project' })
  async debugPreview(@Param('slug') slug: string) {
    const project = await this.storage.findProjectBySlug(slug);

    if (!project) {
      return { error: 'Project not found' };
    }

    if (!project.walrusBlobId) {
      return {
        error: 'Project not deployed yet',
        project: {
          id: project.id,
          name: project.name,
          slug: project.slug,
          network: project.network || 'testnet',
        },
      };
    }

    const blobId = project.walrusBlobId;

    const testnetUrl =
      process.env.WALRUS_AGGREGATOR_URL ||
      'https://aggregator.walrus-testnet.walrus.space';

    const mainnetUrl =
      process.env.WALRUS_AGGREGATOR_URL_MAINNET ||
      'https://aggregator.walrus-mainnet.walrus.space';

    // Lazy import axios (as used elsewhere in this controller)
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const axios = require('axios');

    const check = async (baseUrl: string) => {
      const url = `${baseUrl}/v1/blobs/${blobId}`;
      try {
        const response = await axios.get(url, { timeout: 5000 });
        return {
          ok: true,
          status: response.status,
          url,
        };
      } catch (error) {
        return {
          ok: false,
          status: error.response?.status ?? 0,
          url,
          error: error.message,
        };
      }
    };

    const [testnet, mainnet] = await Promise.all([
      check(testnetUrl),
      check(mainnetUrl),
    ]);

    return {
      project: {
        id: project.id,
        name: project.name,
        slug: project.slug,
        network: project.network || 'testnet',
        suinsDomain: project.suinsDomain,
        walrusBlobId: project.walrusBlobId,
        walrusSiteUrl: project.walrusSiteUrl,
      },
      preview: {
        testnet,
        mainnet,
      },
    };
  }

  /**
   * Fetch blob content directly
   */
  @Get('blob/:blobId')
  @ApiOperation({ summary: 'Fetch blob content directly' })
  async previewBlob(
    @Param('blobId') blobId: string,
    @Query('type') type: string,
    @Query('network') network: 'testnet' | 'mainnet',
    @Res() res: Response,
  ) {
    try {
      const content = await this.previewService.fetchBlob(blobId, network);
      const contentType = type || 'text/html; charset=utf-8';

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.send(content);
    } catch (error) {
      this.logger.error(`Failed to fetch blob ${blobId}: ${error.message}`);
      res.status(404).json({ error: 'Blob not found', blobId, message: error.message });
    }
  }

  /**
   * Backend Preview Proxy - Main preview endpoint
   * 
   * Fetches blobs from Walrus aggregator, injects base paths, and serves with correct Content-Type.
   * Works immediately without needing site-builder serve.
   */
  @Get('site/:slug')
  @ApiOperation({ 
    summary: 'Backend Preview Proxy - Preview full site',
    description: 'Proxy service that fetches and serves deployed sites from Walrus with proper asset paths.'
  })
  async previewSite(
    @Param('slug') slug: string,
    @Res() res: Response,
  ) {
    return this.serveSitePath(slug, '/index.html', res);
  }

  /**
   * Serve site assets (JS, CSS, images, etc.)
   */
  @Get('site/:slug/*')
  @ApiOperation({ summary: 'Serve site assets' })
  async serveSiteAsset(
    @Param('slug') slug: string,
    @Param('0') assetPath: string,
    @Res() res: Response,
  ) {
    const path = '/' + (assetPath || 'index.html');
    return this.serveSitePath(slug, path, res);
  }

  /**
   * Core method: Serve a path from a deployed site
   */
  private async serveSitePath(slug: string, path: string, res: Response) {
    try {
      const project = await this.storage.findProjectBySlug(slug);
      
      if (!project) {
        return res.status(404).json({ error: 'Project not found' });
      }

      if (!project.walrusBlobId) {
        return res.status(404).json({ error: 'Project not deployed yet' });
      }

      // Get blob ID from manifest or use default
      let blobId = project.walrusBlobId;
      if (project.walrusManifest?.[path]) {
        blobId = project.walrusManifest[path].blob_id;
      }

      // Fetch blob content (use project's network if available)
      let content = await this.previewService.fetchBlob(blobId, project.network);
      const contentType = project.walrusManifest?.[path]?.content_type || 
                          this.previewService.getContentType(path);

      const basePath = `/api/preview/site/${slug}`;

      // Inject base paths for HTML
      if (contentType.includes('text/html')) {
        const html = content.toString('utf-8');
        const modifiedHtml = html
          .replace(/href="(\/[^"]+)"/g, `href="${basePath}$1"`)
          .replace(/src="(\/[^"]+)"/g, `src="${basePath}$1"`)
          .replace(/<head([^>]*)>/, `<head$1><base href="${basePath}/">`);
        content = Buffer.from(modifiedHtml, 'utf-8');
      }
      
      // Inject base paths for CSS
      if (contentType.includes('text/css')) {
        const css = content.toString('utf-8');
        const modifiedCss = css.replace(/url\((['"]?)(\/[^'")]+)\1\)/g, (match, quote, urlPath) => {
          if (urlPath.startsWith('data:') || urlPath.startsWith('http://') || urlPath.startsWith('https://')) {
            return match;
          }
          return `url(${quote}${basePath}${urlPath}${quote})`;
        });
        content = Buffer.from(modifiedCss, 'utf-8');
      }

      // Set headers and send
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      
      if (contentType.startsWith('image/')) {
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      }
      
      res.send(content);

    } catch (error) {
      this.logger.error(`Error serving ${path}: ${error.message}`);
      res.status(500).json({ error: error.message });
    }
  }

  /**
   * Check local Walrus aggregator status
   */
  @Get('aggregator/status')
  @ApiOperation({ summary: 'Check local Walrus aggregator status' })
  async aggregatorStatus() {
    const localUrl = 'http://127.0.0.1:31415';
    try {
      const axios = require('axios');
      const response = await axios.get(`${localUrl}/v1/api`, { timeout: 2000 });
      return { 
        running: true, 
        url: localUrl,
        status: response.status,
      };
    } catch (error) {
      return { 
        running: false,
        url: localUrl,
        error: error.message,
      };
    }
  }

  /**
   * Check site-builder serve status
   */
  @Get('serve/status')
  @ApiOperation({ summary: 'Check site-builder serve status' })
  async serveStatus() {
    try {
      const { exec } = require('child_process');
      const { promisify } = require('util');
      const execAsync = promisify(exec);
      
      // Check if site-builder process is running
      try {
        const { stdout } = await execAsync('pgrep -f "site-builder serve" || pgrep -f "walrus-sites serve"', { timeout: 2000 });
        const pids = stdout.trim().split('\n').filter(Boolean);
        
        if (pids.length > 0) {
          try {
            const axios = require('axios');
            const response = await axios.get('http://localhost:3000', { timeout: 1000 });
            const isSiteBuilder = !response.data?.includes('Hello World');
            
            if (isSiteBuilder) {
              return { running: true, port: 3000, pids };
            } else {
              return {
                running: false,
                port: 3000,
                error: 'Port 3000 is in use by another service (not site-builder)',
                pids,
              };
            }
          } catch {
            return { running: false, pids, warning: 'Process found but port 3000 not responding' };
          }
        }
      } catch {
        // No process found
      }
      
      // Check if port 3000 is in use by something else
      try {
        const axios = require('axios');
        const response = await axios.get('http://localhost:3000', { timeout: 1000 });
        return { 
          running: false,
          port: 3000,
          error: 'Port 3000 is in use by another service',
          response: response.data?.substring(0, 50) || 'Unknown service',
        };
      } catch {
        return { running: false, port: 3000, message: 'site-builder serve is not running' };
      }
    } catch (error: any) {
      return { running: false, error: error.message };
    }
  }

  /**
   * Start site-builder serve (optional - Backend Preview Proxy works without this)
   */
  @Post('serve/start')
  @ApiOperation({ 
    summary: 'Start site-builder serve',
    description: 'Starts site-builder serve using npx. Optional - Backend Preview Proxy works without this.'
  })
  async startServe() {
    try {
      const { exec } = require('child_process');
      const { promisify } = require('util');
      const execAsync = promisify(exec);
      
      const status = await this.serveStatus();
      if (status.running) {
        return {
          success: true,
          message: 'site-builder serve is already running',
          port: 3000,
        };
      }
      
      if (status.error && status.error.includes('another service')) {
        return {
          success: false,
          message: 'Port 3000 is in use by another service',
          error: status.error,
          suggestion: 'Use Backend Preview Proxy instead (no setup needed)',
          alternative: 'http://localhost:3001/api/preview/site/<project-slug>',
        };
      }

      // Check if site-builder command exists
      let command = 'site-builder serve';
      try {
        await execAsync('which site-builder', { timeout: 2000 });
      } catch {
        command = 'npx -y @mysten/walrus-sites serve';
      }
      
      // Start in background
      const childProcess = exec(command, {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      
      childProcess.stdout?.on('data', (data: Buffer) => {
        this.logger.log(`[site-builder] ${data.toString().trim()}`);
      });
      
      childProcess.stderr?.on('data', (data: Buffer) => {
        this.logger.warn(`[site-builder] ${data.toString().trim()}`);
      });
      
      childProcess.unref();
      
      // Wait and check
      await new Promise(resolve => setTimeout(resolve, 2000));
      const finalStatus = await this.serveStatus();
      
      if (finalStatus.running) {
        return {
          success: true,
          message: 'site-builder serve started',
          port: 3000,
          command,
        };
      } else {
        return {
          success: false,
          message: 'Failed to start site-builder serve',
          error: 'Process started but service not responding on port 3000',
          suggestion: 'Try running manually: npx -y @mysten/walrus-sites serve',
        };
      }
    } catch (error: any) {
      this.logger.error(`Error starting site-builder: ${error.message}`);
      return {
        success: false,
        error: error.message,
        suggestion: 'Try running manually: npx -y @mysten/walrus-sites serve',
      };
    }
  }
}
