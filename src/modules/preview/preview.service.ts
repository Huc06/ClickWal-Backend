import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';

@Injectable()
export class PreviewService {
  private readonly logger = new Logger(PreviewService.name);
  private readonly aggregatorUrl: string;
  private blobCache: Map<string, Buffer> = new Map();

  constructor(private configService: ConfigService) {
    this.aggregatorUrl = 
      this.configService.get('WALRUS_AGGREGATOR_URL') ||
      this.configService.get('WALRUS_LOCAL_AGGREGATOR_URL') ||
      'https://aggregator.walrus-testnet.walrus.space';
    
    this.logger.log(`Using aggregator: ${this.aggregatorUrl}`);
  }

  /**
   * Get aggregator URL for a specific network
   */
  private getAggregatorUrl(network?: 'testnet' | 'mainnet'): string {
    if (network === 'mainnet') {
      return this.configService.get('WALRUS_AGGREGATOR_URL_MAINNET') ||
             'https://aggregator.walrus-mainnet.walrus.space';
    }
    
    // Default to testnet or configured URL
    return this.aggregatorUrl;
  }

  /**
   * Fetch blob content from Walrus aggregator
   * Uses caching and fallback strategy (local → testnet → mainnet)
   */
  async fetchBlob(blobId: string, network?: 'testnet' | 'mainnet'): Promise<Buffer> {
    // Check cache first
    const cacheKey = `${blobId}:${network || 'default'}`;
    if (this.blobCache.has(cacheKey)) {
      return this.blobCache.get(cacheKey)!;
    }

    const aggregatorUrl = this.getAggregatorUrl(network);
    this.logger.log(`Fetching blob: ${blobId} from ${aggregatorUrl} (network: ${network || 'default'})`);

    try {
      const response = await axios.get(
        `${aggregatorUrl}/v1/blobs/${blobId}`,
        {
          responseType: 'arraybuffer',
          timeout: 30000,
        }
      );

      const buffer = Buffer.from(response.data);
      
      // Cache (limit: 100 blobs)
      if (this.blobCache.size < 100) {
        this.blobCache.set(cacheKey, buffer);
      }

      this.logger.log(`✅ Fetched blob ${blobId} (${buffer.length} bytes)`);
      return buffer;
    } catch (error) {
      this.logger.error(`Failed to fetch blob ${blobId} from ${aggregatorUrl}: ${error.message}`);
      
      // Fallback strategy: local → testnet → mainnet
      if (aggregatorUrl.includes('127.0.0.1') || aggregatorUrl.includes('localhost')) {
        // Try testnet first
        this.logger.log(`Trying testnet aggregator as fallback...`);
        try {
          const testnetUrl = 'https://aggregator.walrus-testnet.walrus.space';
          const response = await axios.get(
            `${testnetUrl}/v1/blobs/${blobId}`,
            {
              responseType: 'arraybuffer',
              timeout: 30000,
            }
          );
          return Buffer.from(response.data);
        } catch (testnetError) {
          this.logger.warn(`Testnet fallback failed: ${testnetError.message}`);
          
          // Try mainnet as last resort
          if (network !== 'mainnet') {
            this.logger.log(`Trying mainnet aggregator as fallback...`);
            try {
              const mainnetUrl = this.getAggregatorUrl('mainnet');
              const response = await axios.get(
                `${mainnetUrl}/v1/blobs/${blobId}`,
                {
                  responseType: 'arraybuffer',
                  timeout: 30000,
                }
              );
              return Buffer.from(response.data);
            } catch (mainnetError) {
              this.logger.error(`Mainnet fallback also failed: ${mainnetError.message}`);
            }
          }
        }
      }
      
      throw new NotFoundException(`Blob not found: ${blobId}`);
    }
  }

  /**
   * Get content type from file path
   */
  getContentType(path: string): string {
    const ext = path.split('.').pop()?.toLowerCase() || '';
    const types: Record<string, string> = {
      'html': 'text/html; charset=utf-8',
      'css': 'text/css; charset=utf-8',
      'js': 'application/javascript; charset=utf-8',
      'mjs': 'application/javascript; charset=utf-8',
      'json': 'application/json; charset=utf-8',
      'png': 'image/png',
      'jpg': 'image/jpeg',
      'jpeg': 'image/jpeg',
      'gif': 'image/gif',
      'svg': 'image/svg+xml',
      'ico': 'image/x-icon',
      'webp': 'image/webp',
      'woff': 'font/woff',
      'woff2': 'font/woff2',
      'ttf': 'font/ttf',
      'mp4': 'video/mp4',
      'webm': 'video/webm',
      'mp3': 'audio/mpeg',
      'pdf': 'application/pdf',
      'txt': 'text/plain; charset=utf-8',
    };
    return types[ext] || 'application/octet-stream';
  }
}
