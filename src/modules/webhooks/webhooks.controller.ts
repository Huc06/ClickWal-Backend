import {
  Controller,
  Post,
  Body,
  Headers,
  HttpCode,
  Logger,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiHeader } from '@nestjs/swagger';
import { WebhooksService } from './webhooks.service';

@ApiTags('webhooks')
@Controller('webhooks')
export class WebhooksController {
  private readonly logger = new Logger(WebhooksController.name);

  constructor(private webhooksService: WebhooksService) {}

  @Post('github')
  @HttpCode(200)
  @ApiOperation({ summary: 'Handle GitHub webhook events' })
  @ApiHeader({ name: 'X-GitHub-Event', required: true })
  @ApiHeader({ name: 'X-Hub-Signature-256', required: false })
  async handleGithubWebhook(
    @Body() payload: any,
    @Headers('X-GitHub-Event') event: string,
    @Headers('X-Hub-Signature-256') signature: string,
  ) {
    this.logger.log(`Received GitHub webhook: ${event}`);

    // TODO: Verify signature in production
    // if (signature) {
    //   const secret = this.configService.get('GITHUB_WEBHOOK_SECRET');
    //   if (!this.webhooksService.verifyGithubSignature(JSON.stringify(payload), signature, secret)) {
    //     throw new UnauthorizedException('Invalid signature');
    //   }
    // }

    switch (event) {
      case 'push':
        return this.webhooksService.handleGithubPush(payload);
      
      case 'ping':
        this.logger.log('GitHub webhook ping received');
        return { message: 'pong' };
      
      default:
        this.logger.log(`Unhandled event: ${event}`);
        return { message: `Event ${event} not handled` };
    }
  }
}



