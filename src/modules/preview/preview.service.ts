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
   * Fetch blob content from Walrus aggregator
   * Uses caching and fallback strategy (local → testnet)
   */
  async fetchBlob(blobId: string): Promise<Buffer> {
    // Check cache first
    if (this.blobCache.has(blobId)) {
      return this.blobCache.get(blobId)!;
    }

    this.logger.log(`Fetching blob: ${blobId} from ${this.aggregatorUrl}`);

    try {
      const response = await axios.get(
        `${this.aggregatorUrl}/v1/blobs/${blobId}`,
        {
          responseType: 'arraybuffer',
          timeout: 30000,
        }
      );

      const buffer = Buffer.from(response.data);
      
      // Cache (limit: 100 blobs)
      if (this.blobCache.size < 100) {
        this.blobCache.set(blobId, buffer);
      }

      this.logger.log(`✅ Fetched blob ${blobId} (${buffer.length} bytes)`);
      return buffer;
    } catch (error) {
      this.logger.error(`Failed to fetch blob ${blobId}: ${error.message}`);
      
      // Fallback to testnet if using local
      if (this.aggregatorUrl.includes('127.0.0.1') || this.aggregatorUrl.includes('localhost')) {
        this.logger.log(`Trying testnet aggregator as fallback...`);
        try {
          const fallbackUrl = 'https://aggregator.walrus-testnet.walrus.space';
          const response = await axios.get(
            `${fallbackUrl}/v1/blobs/${blobId}`,
            {
              responseType: 'arraybuffer',
              timeout: 30000,
            }
          );
          return Buffer.from(response.data);
        } catch (fallbackError) {
          this.logger.error(`Fallback also failed: ${fallbackError.message}`);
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
