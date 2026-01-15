import { Module } from '@nestjs/common';
import { DeploymentsController } from './deployments.controller';
import { DeploymentsService } from './deployments.service';
import { WalrusService } from './services/walrus.service';
import { BuildService } from './services/build.service';
import { SuinsService } from './services/suins.service';
import { PlatformWalletService } from './services/platform-wallet.service';

@Module({
  controllers: [DeploymentsController],
  providers: [DeploymentsService, WalrusService, BuildService, SuinsService, PlatformWalletService],
  exports: [DeploymentsService],
})
export class DeploymentsModule {}
