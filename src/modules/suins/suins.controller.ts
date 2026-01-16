import { Controller, Get, Post, Query, Body, UseGuards, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { SuinsService } from './suins.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@ApiTags('suins')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('suins')
export class SuinsController {
  constructor(private suinsService: SuinsService) {}

  @Get('verify')
  @ApiOperation({ summary: 'Verify SuiNS domain ownership' })
  @ApiQuery({ name: 'domain', required: true, description: 'SuiNS domain (e.g., myproject.sui)' })
  @ApiQuery({ name: 'address', required: true, description: 'Wallet address to verify ownership' })
  @ApiQuery({ name: 'network', required: false, enum: ['testnet', 'mainnet'] })
  async verifyOwnership(
    @Query('domain') domain: string,
    @Query('address') address: string,
    @Query('network') network: 'testnet' | 'mainnet' = 'testnet',
  ) {
    const result = await this.suinsService.verifyDomainOwnership(domain, address, network);
    return result;
  }

  @Post('attach')
  @ApiOperation({ summary: 'Attach SuiNS domain to a Walrus site object' })
  async attachDomain(
    @Req() req,
    @Body()
    body: {
      domain: string;
      objectId: string;
      projectId: string;
      network: 'testnet' | 'mainnet';
      userWalletAddress?: string; // User's wallet address that owns the domain
      domainNftId?: string; // Optional: Domain NFT ID (if already verified)
    },
  ) {
    return this.suinsService.attachDomainToSite(
      body.domain,
      body.objectId,
      body.projectId,
      body.network,
      req.user.sub,
      body.userWalletAddress,
      body.domainNftId,
    );
  }
}
