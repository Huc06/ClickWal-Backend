import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';

const execAsync = promisify(exec);

// Max epochs for Walrus storage (currently 53)
const DEFAULT_EPOCHS = 30;

interface WalrusSiteDeployResult {
  blobId: string;
  url: string;
  objectId?: string;
  manifest?: Record<string, { blob_id: string; content_type: string }>; // Path -> Blob mapping
}

@Injectable()
export class WalrusService {
  private readonly logger = new Logger(WalrusService.name);
  private readonly network: string;

  constructor(private configService: ConfigService) {
    this.network = this.configService.get('SUI_NETWORK') || 'testnet';
  }

  /**
   * Deploy a directory to Walrus Sites
   */
  async deploy(outputPath: string, siteName?: string): Promise<WalrusSiteDeployResult> {
    this.logger.log(`Deploying to Walrus Sites from: ${outputPath}`);

    // Verify output directory exists
    if (!fs.existsSync(outputPath)) {
      throw new Error(`Output directory not found: ${outputPath}`);
    }

    // Check if index.html exists
    const indexPath = path.join(outputPath, 'index.html');
    if (!fs.existsSync(indexPath)) {
      throw new Error('index.html not found in output directory');
    }

    // Try site-builder first (most reliable)
    try {
      const result = await this.deployWithSiteBuilder(outputPath, siteName);
      return result;
    } catch (builderError) {
      this.logger.warn(`Site builder deploy failed: ${builderError.message}`);
      
      // Fallback to direct Walrus API
      try {
        const result = await this.deployWithWalrusAPI(outputPath, siteName);
        return result;
      } catch (apiError) {
        this.logger.error(`Walrus API deploy failed: ${apiError.message}`);
        throw new Error(`All deploy methods failed. Last error: ${apiError.message}`);
      }
    }
  }

  /**
   * Deploy using site-builder CLI directly
   * https://github.com/MystenLabs/walrus-sites
   */
  private async deployWithSiteBuilder(
    outputPath: string,
    siteName?: string
  ): Promise<WalrusSiteDeployResult> {
    this.logger.log('Attempting deploy with site-builder...');

    // Use safe epochs value (max is 53)
    const epochs = DEFAULT_EPOCHS;
    const command = `site-builder publish ${outputPath} --epochs ${epochs}`;

    const { stdout, stderr } = await execAsync(command, {
      timeout: 300000,
      maxBuffer: 50 * 1024 * 1024,
      env: {
        ...process.env,
        SUI_NETWORK: this.network,
      },
    });

    this.logger.log('Site builder output:', stdout);
    if (stderr) this.logger.warn('Site builder stderr:', stderr);

    return this.parseDeployOutput(stdout);
  }

  /**
   * Deploy using direct Walrus API
   * Creates site manifest and uploads files individually
   */
  private async deployWithWalrusAPI(
    outputPath: string,
    siteName?: string
  ): Promise<WalrusSiteDeployResult> {
    this.logger.log('Deploying with Walrus API...');

    const publisherUrl = this.configService.get('WALRUS_PUBLISHER_URL') ||
      'https://publisher.walrus-testnet.walrus.space';

    // Get all files in the output directory
    const files = this.getAllFiles(outputPath);
    this.logger.log(`Found ${files.length} files to upload`);

    // Upload each file and collect blob IDs
    const routes: Record<string, { blob_id: string; content_type: string }> = {};
    
    for (const file of files) {
      const relativePath = '/' + path.relative(outputPath, file).replace(/\\/g, '/');
      const contentType = this.getContentType(file);
      const content = fs.readFileSync(file);

      this.logger.log(`Uploading: ${relativePath} (${contentType})`);

      try {
        const blobId = await this.uploadBlob(publisherUrl, content, contentType);
        routes[relativePath] = { blob_id: blobId, content_type: contentType };

        // Also map index.html to root
        if (relativePath === '/index.html') {
          routes['/'] = { blob_id: blobId, content_type: contentType };
        }
        
        this.logger.log(`✅ Uploaded: ${relativePath} -> ${blobId.substring(0, 20)}...`);
      } catch (uploadError) {
        this.logger.error(`Failed to upload ${relativePath}: ${uploadError.message}`);
        throw uploadError;
      }
    }

    // Create site manifest
    const manifest = {
      version: 1,
      routes,
    };

    this.logger.log('Uploading site manifest...');

    // Upload manifest
    const manifestBlob = await this.uploadBlob(
      publisherUrl,
      Buffer.from(JSON.stringify(manifest)),
      'application/json'
    );

    // Generate site URL
    const siteUrl = `https://${manifestBlob}.walrus.site`;

    this.logger.log(`✅ Site deployed successfully!`);
    this.logger.log(`📦 Manifest Blob ID: ${manifestBlob}`);
    this.logger.log(`🌐 Site URL: ${siteUrl}`);

    return {
      blobId: manifestBlob,
      url: siteUrl,
      manifest: routes, // Include manifest for preview service
    };
  }

  /**
   * Upload a blob to Walrus
   */
  private async uploadBlob(
    publisherUrl: string,
    content: Buffer,
    contentType: string
  ): Promise<string> {
    const axios = require('axios');
    
    const response = await axios.put(
      `${publisherUrl}/v1/blobs`,
      content,
      {
        headers: {
          'Content-Type': contentType,
        },
        params: {
          epochs: DEFAULT_EPOCHS, // Use safe epochs value
        },
        timeout: 60000, // 60 seconds per file
        maxContentLength: 50 * 1024 * 1024, // 50MB max
      }
    );

    // Response contains the blob info
    if (response.data?.newlyCreated?.blobObject?.blobId) {
      return response.data.newlyCreated.blobObject.blobId;
    } else if (response.data?.alreadyCertified?.blobId) {
      return response.data.alreadyCertified.blobId;
    }

    throw new Error('Failed to get blob ID from response');
  }

  /**
   * Parse deploy command output to extract blob ID, URL, and manifest
   */
  private parseDeployOutput(output: string): WalrusSiteDeployResult {
    // Get subdomain from localhost URL
    // Example: http://45pyz7brkqolz4ndyl1dmd0zfwsc624a486ihbc81lg11a1h9c.localhost:3000
    const subdomainMatch = output.match(/http:\/\/([a-z0-9]+)\.localhost:\d+/i);
    
    // Get Object ID
    const objectIdMatch = output.match(/(?:New site object ID|ObjectID)[:\s]*(0x[a-fA-F0-9]+)/i);

    // Get index.html blob ID for preview
    // Example: - created resource /index.html with blob ID TBnHEMcPS4A5cK0pYZ-sPbkAeTWZV15CU0aJHiKKe5Y
    const indexBlobMatch = output.match(/\/index\.html with blob ID ([A-Za-z0-9_-]+)/i);

    // Parse manifest from output
    // Format: - created resource /path/to/file with blob ID <blob-id>
    const manifest: Record<string, { blob_id: string; content_type: string }> = {};
    const resourceMatches = output.matchAll(/- created resource (\/[^\s]+) with blob ID ([A-Za-z0-9_-]+)/g);
    
    for (const match of resourceMatches) {
      const [, path, blobId] = match;
      const contentType = this.getContentType(path);
      manifest[path] = { blob_id: blobId, content_type: contentType };
      
      // Also map index.html to root
      if (path === '/index.html') {
        manifest['/'] = { blob_id: blobId, content_type: contentType };
      }
    }

    const subdomain = subdomainMatch ? subdomainMatch[1] : null;
    const objectId = objectIdMatch ? objectIdMatch[1] : undefined;
    const indexBlobId = indexBlobMatch ? indexBlobMatch[1] : null;

    // Create public URL from subdomain
    const walrusUrl = subdomain 
      ? `https://${subdomain}.walrus.site`
      : null;

    this.logger.log(`✅ Parsed:`);
    this.logger.log(`   - Subdomain: ${subdomain}`);
    this.logger.log(`   - Object ID: ${objectId}`);
    this.logger.log(`   - Index Blob ID: ${indexBlobId}`);
    this.logger.log(`   - Manifest routes: ${Object.keys(manifest).length}`);
    this.logger.log(`🌐 Walrus URL: ${walrusUrl}`);

    return {
      blobId: indexBlobId || subdomain || '',
      url: walrusUrl || `https://${subdomain}.walrus.site`,
      objectId,
      manifest: Object.keys(manifest).length > 0 ? manifest : undefined,
    };
  }

  /**
   * Get all files in a directory recursively
   */
  private getAllFiles(dirPath: string, files: string[] = []): string[] {
    const items = fs.readdirSync(dirPath);

    for (const item of items) {
      const fullPath = path.join(dirPath, item);
      const stat = fs.statSync(fullPath);

      if (stat.isDirectory()) {
        this.getAllFiles(fullPath, files);
      } else {
        files.push(fullPath);
      }
    }

    return files;
  }

  /**
   * Get content type based on file extension
   */
  private getContentType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    const types: Record<string, string> = {
      '.html': 'text/html',
      '.css': 'text/css',
      '.js': 'application/javascript',
      '.mjs': 'application/javascript',
      '.json': 'application/json',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
      '.woff': 'font/woff',
      '.woff2': 'font/woff2',
      '.ttf': 'font/ttf',
      '.eot': 'application/vnd.ms-fontobject',
      '.webp': 'image/webp',
      '.mp4': 'video/mp4',
      '.webm': 'video/webm',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.pdf': 'application/pdf',
      '.xml': 'application/xml',
      '.txt': 'text/plain',
      '.md': 'text/markdown',
    };
    return types[ext] || 'application/octet-stream';
  }

}
