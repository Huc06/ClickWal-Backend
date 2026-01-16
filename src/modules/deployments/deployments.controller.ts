import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { DeploymentsService } from './deployments.service';
import { CreateDeploymentDto } from './dto/create-deployment.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PlatformWalletService } from './services/platform-wallet.service';

@ApiTags('deployments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('deployments')
export class DeploymentsController {
  constructor(
    private deploymentsService: DeploymentsService,
    private platformWallet: PlatformWalletService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Create a new deployment' })
  create(@Req() req, @Body() dto: CreateDeploymentDto) {
    return this.deploymentsService.create(req.user.sub, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Get all deployments' })
  @ApiQuery({ name: 'projectId', required: false })
  findAll(@Req() req, @Query('projectId') projectId?: string) {
    return this.deploymentsService.findAll(req.user.sub, projectId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a deployment by ID' })
  findOne(@Req() req, @Param('id') id: string) {
    return this.deploymentsService.findOne(req.user.sub, id);
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel a deployment' })
  cancel(@Req() req, @Param('id') id: string) {
    return this.deploymentsService.cancel(req.user.sub, id);
  }

  @Get('estimate/sui')
  @ApiOperation({
    summary: 'Estimate SUI requirement and current balance for a deploy',
    description:
      'Uses the same Sui CLI wallet that site-builder uses to check if there is enough SUI (especially for mainnet).',
  })
  @ApiQuery({ name: 'network', required: false, enum: ['testnet', 'mainnet'] })
  @ApiQuery({
    name: 'epochs',
    required: false,
    description: 'Walrus storage duration in epochs (1-53). If omitted, backend default is used.',
  })
  async estimateSui(
    @Req() req,
    @Query('network') network: 'testnet' | 'mainnet' = 'testnet',
    @Query('epochs') epochs?: string,
  ) {
    const parsedEpochs = epochs ? Math.max(1, Math.min(53, parseInt(epochs, 10) || 0)) : undefined;
    return this.deploymentsService.estimateSuiForDeploy(
      req.user.sub,
      network,
      parsedEpochs,
    );
  }

  @Get('wallet/status')
  @ApiOperation({ summary: 'Check platform wallet status' })
  @ApiQuery({ name: 'network', required: false, enum: ['testnet', 'mainnet'] })
  async getWalletStatus(@Query('network') network: 'testnet' | 'mainnet' = 'testnet') {
    return this.platformWallet.getWalletStatus(network);
  }

  @Get('cli/status')
  @ApiOperation({
    summary: 'Check if site-builder CLI is available on backend server',
    description:
      'Note: CLI runs on backend server, NOT on user\'s machine. Frontend users do NOT need to install site-builder.',
  })
  async getCliStatus() {
    return this.deploymentsService.checkCliAvailability();
  }
}



