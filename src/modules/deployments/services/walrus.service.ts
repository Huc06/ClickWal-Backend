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
  private readonly useApiFallback: boolean;

  constructor(private configService: ConfigService) {
    const network = this.configService.get('SUI_NETWORK');
    this.network = (network === 'mainnet' || network === 'testnet') ? network : 'testnet';
    
    // Allow disabling API fallback via env (default: true for backward compatibility)
    // Set WALRUS_USE_API_FALLBACK=false to enforce CLI-only deployment
    // Note: Docker-based deployment is another option but not implemented yet
    this.useApiFallback = this.configService.get('WALRUS_USE_API_FALLBACK') !== 'false';
    
    // Check CLI availability on startup (non-blocking, just log)
    this.checkCliAvailability().catch(() => {
      // Ignore errors during startup check
    });
  }

  /**
   * Check if site-builder CLI is available on the backend server
   * Note: CLI runs on backend, NOT on user's machine/frontend
   */
  async checkCliAvailability(): Promise<{
    available: boolean;
    path?: string;
    version?: string;
    error?: string;
  }> {
    try {
      const { stdout } = await execAsync('which site-builder', { timeout: 2000 });
      const cliPath = stdout.trim();
      
      if (!cliPath) {
        return {
          available: false,
          error: 'site-builder CLI not found in PATH',
        };
      }

      // Try to get version
      try {
        const { stdout: versionOut } = await execAsync('site-builder --version', {
          timeout: 2000,
        });
        const version = versionOut.trim();
        this.logger.log(`✅ site-builder CLI found: ${cliPath} (${version})`);
        return { available: true, path: cliPath, version };
      } catch {
        this.logger.log(`✅ site-builder CLI found: ${cliPath}`);
        return { available: true, path: cliPath };
      }
    } catch (error: any) {
      this.logger.warn(
        `⚠️ site-builder CLI not found. Deployments will fail unless API fallback is enabled. Error: ${error.message}`,
      );
      return {
        available: false,
        error: error.message || 'CLI check failed',
      };
    }
  }

  /**
   * Deploy a directory to Walrus Sites
   */
  async deploy(
    outputPath: string,
    siteName?: string,
    network?: 'testnet' | 'mainnet',
    epochs?: number,
  ): Promise<WalrusSiteDeployResult> {
    const targetNetwork: 'testnet' | 'mainnet' = (network === 'mainnet' || network === 'testnet') 
      ? network 
      : (this.network === 'mainnet' ? 'mainnet' : 'testnet');
    this.logger.log(`Deploying to Walrus Sites (${targetNetwork}) from: ${outputPath}`);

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
      const result = await this.deployWithSiteBuilder(
        outputPath,
        siteName,
        targetNetwork,
        epochs,
      );
      return result;
    } catch (builderError) {
      this.logger.warn(`Site builder deploy failed: ${builderError.message}`);
      
      // Fallback to direct Walrus API (if enabled)
      // Set WALRUS_USE_API_FALLBACK=false to enforce CLI-only deployment
      // Note: Docker-based deployment is another option but not implemented yet
      if (!this.useApiFallback) {
        const isInsufficientSui = builderError.name === 'InsufficientSuiBalanceError' ||
          builderError.message?.includes('insufficient balance') ||
          builderError.message?.includes('could not find SUI coins');

        let errorMessage = 'Deployment failed: site-builder CLI error. ';
        
        if (isInsufficientSui) {
          errorMessage +=
            `The backend wallet on ${targetNetwork} has insufficient SUI. ` +
            `Please fund the wallet (check SUI_PRIVATE_KEY or ~/.sui/sui_config/client.yaml) ` +
            `or use the SUI cost estimation feature before deploying. ` +
            `Alternatively, enable API fallback by setting WALRUS_USE_API_FALLBACK=true.`;
        } else {
          errorMessage +=
            `Fix the CLI issue (e.g., insufficient SUI, wrong network config, missing site-builder) ` +
            `or enable API fallback by setting WALRUS_USE_API_FALLBACK=true.`;
        }

        this.logger.error(errorMessage);
        const enhancedError = new Error(errorMessage);
        enhancedError.name = builderError.name || 'DeploymentError';
        throw enhancedError;
      }
      
      this.logger.log('Falling back to direct Walrus Publisher API...');
      try {
        const result = await this.deployWithWalrusAPI(
          outputPath,
          siteName,
          targetNetwork,
          epochs,
        );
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
    siteName?: string,
    network?: 'testnet' | 'mainnet',
    epochsOverride?: number,
  ): Promise<WalrusSiteDeployResult> {
    const targetNetwork = network || this.network;
    this.logger.log(`Attempting deploy with site-builder context=${targetNetwork}...`);

    // Use safe epochs value (max is 53)
    const epochs =
      epochsOverride && epochsOverride >= 1 && epochsOverride <= 53
        ? epochsOverride
        : DEFAULT_EPOCHS;
    // Use new deploy command with explicit context (testnet/mainnet)
    // Example from docs:
    // site-builder --context=testnet deploy --epochs 1 ./walrus-snake
    const command = `site-builder --context=${targetNetwork} deploy --epochs ${epochs} ${outputPath}`;

    // Prepare environment for site-builder
    // site-builder sẽ sử dụng:
    // 1. SUI_PRIVATE_KEY từ environment (nếu có)
    // 2. Hoặc Sui CLI config (~/.sui/sui_config/sui.keystore)
    const env = {
      ...process.env,
      SUI_NETWORK: targetNetwork,
      // Note: site-builder sẽ tự động sử dụng wallet từ:
      // - SUI_PRIVATE_KEY environment variable
      // - Hoặc Sui CLI keystore nếu SUI_PRIVATE_KEY không có
    };

    // Log wallet info (không log private key)
    // Note: For real mode, user wallet will be used via transaction signing in frontend
    // For test mode, platform wallet (SUI_PRIVATE_KEY) will be used
    if (process.env.SUI_PRIVATE_KEY) {
      this.logger.log('✅ SUI_PRIVATE_KEY found - site-builder will use platform wallet (Test Mode)');
    } else {
      this.logger.log('ℹ️ SUI_PRIVATE_KEY not set - site-builder will use Sui CLI config');
    }

    try {
      const { stdout, stderr } = await execAsync(command, {
        timeout: 300000,
        maxBuffer: 50 * 1024 * 1024,
        env,
      });

      this.logger.log('Site builder output:', stdout);
      if (stderr) this.logger.warn('Site builder stderr:', stderr);

      return this.parseDeployOutput(stdout);
    } catch (error: any) {
      // Log as much context as possible before falling back to Walrus API
      if (error.stdout) {
        this.logger.error('site-builder stdout (on error): ' + String(error.stdout));
      }
      if (error.stderr) {
        this.logger.error('site-builder stderr (on error): ' + String(error.stderr));
      }
      this.logger.error(`site-builder publish failed: ${error.message}`);

      // Parse common errors and provide helpful messages
      const errorMessage = String(error.message || '');
      const errorOutput = String(error.stdout || '') + String(error.stderr || '');

      // Check if deployment actually succeeded but failed to save ws-resources.json
      // This happens when the build directory is cleaned up before site-builder finishes
      const objectIdMatch = errorOutput.match(/ObjectID\s*\(0x([a-f0-9]+)\)/i) || 
                           errorOutput.match(/New ObjectID\s*\(0x([a-f0-9]+)\)/i);
      const isWsResourcesError = errorMessage.includes('Failed to save ws-resources.json') ||
                                 errorOutput.includes('Failed to save ws-resources.json') ||
                                 errorMessage.includes('No such file or directory');
      
      if (objectIdMatch && isWsResourcesError) {
        // Deployment succeeded but failed to save ws-resources.json (directory was deleted)
        // Extract the objectId and try to parse the output to get deployment info
        const objectId = '0x' + objectIdMatch[1];
        this.logger.warn(
          `⚠️ Deployment succeeded but failed to save ws-resources.json (directory was likely cleaned up). ` +
          `Object ID: ${objectId}. Attempting to parse deployment info from stdout...`,
        );
        
        try {
          // Try to parse the output anyway to get blobId and URL
          const parsed = this.parseDeployOutput(String(error.stdout || ''));
          if (parsed.objectId) {
            this.logger.log(`✅ Successfully parsed deployment info despite ws-resources.json error`);
            return parsed;
          }
        } catch (parseError) {
          this.logger.warn(`Failed to parse deployment output: ${parseError.message}`);
        }
        
        // If we can't parse, create a minimal result with just the objectId
        // The frontend can use this to construct the URL
        const urlMatch = errorOutput.match(/https?:\/\/[^\s]+\.walrus\.site/i);
        const blobIdMatch = errorOutput.match(/blob[_-]?id[:\s]+([a-zA-Z0-9_-]+)/i);
        
        return {
          blobId: blobIdMatch ? blobIdMatch[1] : 'unknown',
          url: urlMatch ? urlMatch[0] : `https://${objectId.slice(2)}.walrus.site`,
          objectId,
          manifest: undefined,
        };
      }

      // Check for insufficient SUI balance error
      if (
        errorMessage.includes('could not find SUI coins with sufficient balance') ||
        errorOutput.includes('could not find SUI coins with sufficient balance')
      ) {
        // Extract requested amount if available
        const requestedMatch = errorOutput.match(/requested_amount=Some\((\d+)\)/);
        const requestedMist = requestedMatch ? requestedMatch[1] : null;
        const requestedSui = requestedMist
          ? (Number(requestedMist) / 1_000_000_000).toFixed(6)
          : '~0.5';

        const enhancedError = new Error(
          `Insufficient SUI balance in backend wallet for ${targetNetwork} deployment. ` +
          `Required: ${requestedSui} SUI (${requestedMist || '~500000000'} mist). ` +
          `Please fund the backend's Sui wallet (configured via SUI_PRIVATE_KEY or ~/.sui/sui_config/client.yaml) ` +
          `or check balance using: sui client gas --json. ` +
          `You can also use the /api/deployments/estimate/sui endpoint to check balance before deploying.`,
        );
        enhancedError.name = 'InsufficientSuiBalanceError';
        throw enhancedError;
      }

      // Check for network/wallet configuration errors (but not ws-resources.json errors)
      // Only match specific wallet/network errors, not generic mentions
      const isWalletConfigError = (
        errorMessage.includes('wallet configuration') ||
        errorOutput.includes('wallet configuration') ||
        errorMessage.includes('wallet not found') ||
        errorOutput.includes('wallet not found') ||
        errorMessage.includes('network configuration') ||
        errorOutput.includes('network configuration') ||
        (errorMessage.includes('wallet') && !isWsResourcesError) ||
        (errorOutput.includes('wallet') && !isWsResourcesError && !errorOutput.includes('wallet env'))
      ) && !isWsResourcesError;

      if (isWalletConfigError) {
        const enhancedError = new Error(
          `Wallet or network configuration issue: ${error.message}. ` +
          `Ensure SUI_PRIVATE_KEY is set correctly or Sui CLI is configured for ${targetNetwork}.`,
        );
        enhancedError.name = 'WalletConfigError';
        throw enhancedError;
      }

      throw error;
    }
  }

  /**
   * Estimate required SUI for a deploy (via Sui CLI) and check current balance.
   * 
   * Note: This is a pragmatic preflight check to avoid "could not find SUI coins"
   * errors from site-builder on mainnet. It does NOT call Walrus directly,
   * it only inspects the Sui wallet that site-builder is using (~/.sui config).
   */
  async estimateSuiForDeploy(
    network: 'testnet' | 'mainnet' = (this.network === 'mainnet' ? 'mainnet' : 'testnet'),
    epochs?: number,
  ): Promise<{
    network: 'testnet' | 'mainnet';
    epochs: number;
    requiredMist: string;
    requiredSui: string;
    balanceMist: string;
    balanceSui: string;
    hasEnough: boolean;
    note: string;
  }> {
    // Heuristic: from real error log on mainnet, Walrus requested 500_000_000 Mist (~0.5 SUI)
    // for a small site with ~14 files and epochs=30. For now we use a conservative
    // fixed budget that scales linearly with epochs.
    const baseRequiredMist = 500_000_000n; // 0.5 SUI for 30 epochs
    const effectiveEpochs: number =
      epochs && epochs >= 1 && epochs <= 53 ? epochs : DEFAULT_EPOCHS;
    const normalizedEpochs = BigInt(
      Math.max(1, Math.min(effectiveEpochs, DEFAULT_EPOCHS)),
    );
    const requiredMist =
      network === 'mainnet'
        ? (baseRequiredMist * normalizedEpochs) / BigInt(DEFAULT_EPOCHS)
        : 0n; // testnet typically free / faucet-funded, we don't enforce here

    let balanceMist = 0n;
    let note = '';

    try {
      const { stdout } = await execAsync('sui client gas --json', {
        env: {
          ...process.env,
          // Respect the same Sui config that site-builder uses
        },
        timeout: 15000,
      });

      const coins = JSON.parse(stdout) as Array<{
        mistBalance: number | string;
        suiBalance?: string;
      }>;
      balanceMist = coins.reduce(
        (sum, coin) => {
          // Prefer mistBalance as integer; fallback to suiBalance * 1e9 if needed
          if (coin.mistBalance !== undefined && coin.mistBalance !== null) {
            return sum + BigInt(coin.mistBalance);
          }
          if (coin.suiBalance !== undefined) {
            const asNumber = Number(coin.suiBalance);
            if (!Number.isNaN(asNumber)) {
              return sum + BigInt(Math.round(asNumber * 1_000_000_000));
            }
          }
          return sum;
        },
        0n,
      );
      note =
        coins.length === 0
          ? 'No SUI coins found in current Sui CLI wallet.'
          : `Found ${coins.length} SUI coins in current Sui CLI wallet.`;
    } catch (error: any) {
      this.logger.warn(
        `Failed to read SUI balance via 'sui client gas --json': ${error.message}`,
      );
      note =
        "Could not read SUI balance from Sui CLI. Make sure 'sui' is installed and configured.";
    }

    const hasEnough = balanceMist >= requiredMist;

    const toSui = (mist: bigint) =>
      (Number(mist) / 1_000_000_000).toFixed(6); // SUI has 9 decimal places

    return {
      network,
      epochs: effectiveEpochs,
      requiredMist: requiredMist.toString(),
      requiredSui: toSui(requiredMist),
      balanceMist: balanceMist.toString(),
      balanceSui: toSui(balanceMist),
      hasEnough,
      note,
    };
  }

  /**
   * Deploy using direct Walrus API
   * Creates site manifest and uploads files individually
   */
  private async deployWithWalrusAPI(
    outputPath: string,
    siteName?: string,
    network?: 'testnet' | 'mainnet',
    epochsOverride?: number,
  ): Promise<WalrusSiteDeployResult> {
    const targetNetwork = network || this.network;
    this.logger.log(`Deploying with Walrus API (${targetNetwork})...`);

    // Resolve epochs
    const epochs =
      epochsOverride && epochsOverride >= 1 && epochsOverride <= 53
        ? epochsOverride
        : DEFAULT_EPOCHS;

    // Get publisher URL based on network
    // Note: Mainnet doesn't have public publisher, site-builder will handle it via SUI_NETWORK
    // This is only used for direct API fallback
    const publisherUrl = targetNetwork === 'mainnet'
      ? (this.configService.get('WALRUS_PUBLISHER_URL_MAINNET') || 'https://publisher.walrus-mainnet.walrus.space')
      : (this.configService.get('WALRUS_PUBLISHER_URL') || 'https://publisher.walrus-testnet.walrus.space');
    
    this.logger.log(`Using publisher URL: ${publisherUrl}`);

    // Get all files in the output directory
    const files = this.getAllFiles(outputPath);
    this.logger.log(`Found ${files.length} files to upload`);

    // Upload each file and collect blob IDs
    const routes: Record<string, { blob_id: string; content_type: string }> = {};
    
    for (const file of files) {
      const relativePath = '/' + path.relative(outputPath, file).replace(/\\/g, '/');
      const contentType = this.getContentType(file);
      const content = fs.readFileSync(file);

      this.logger.log(`Uploading: ${relativePath} (${contentType}), epochs=${epochs}`);

      try {
        const blobId = await this.uploadBlob(publisherUrl, content, contentType, epochs);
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
      'application/json',
      epochs,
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
    contentType: string,
    epochs: number,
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
          epochs, // Use provided epochs (already validated)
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
    // Match formats like:
    // - "New site object ID: 0x..."
    // - "ObjectID: 0x..."
    // - "New ObjectID (0x...)"
    const objectIdMatch = output.match(/(?:New\s+(?:site\s+)?object\s+ID|ObjectID)[:\s(]+(0x[a-fA-F0-9]+)/i);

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
