import { Injectable, Logger } from '@nestjs/common';
import { StorageService } from '@/common/storage/storage.service';
import { DeploymentsService } from '../deployments/deployments.service';

interface GithubPushPayload {
  ref: string;
  after: string;
  repository: {
    full_name: string;
    html_url: string;
  };
  head_commit?: {
    message: string;
  };
  pusher: {
    name: string;
  };
}

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(
    private storage: StorageService,
    private deploymentsService: DeploymentsService,
  ) {}

  async handleGithubPush(payload: GithubPushPayload) {
    const branch = payload.ref.replace('refs/heads/', '');
    const repoName = payload.repository.full_name;

    this.logger.log(`Received push to ${repoName}/${branch}`);

    // Get all projects and filter by repo/branch
    // Note: In production, you'd want to index this better
    const stats = this.storage.getStats();
    
    // For now, we'll need to iterate through users to find matching projects
    // This is a simplified approach for MVP
    this.logger.log(`Looking for projects matching ${repoName}/${branch}`);

    // Since we don't have a direct repo index, we'll return early for now
    // In a real implementation, you'd maintain an index of repoName -> projectIds
    
    return {
      triggered: 0,
      message: 'Webhook received. Auto-deploy requires project indexing.',
    };
  }

  verifyGithubSignature(payload: string, signature: string, secret: string): boolean {
    const crypto = require('crypto');
    const hmac = crypto.createHmac('sha256', secret);
    const digest = 'sha256=' + hmac.update(payload).digest('hex');
    
    try {
      return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(digest));
    } catch {
      return false;
    }
  }
}



