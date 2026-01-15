import { Module } from '@nestjs/common';
import { DeploymentsController } from './deployments.controller';
import { DeploymentsService } from './deployments.service';
import { WalrusService } from './services/walrus.service';
import { BuildService } from './services/build.service';
import { PlatformWalletService } from './services/platform-wallet.service';
import { SuinsModule } from '../suins/suins.module';

@Module({
  imports: [SuinsModule],
  controllers: [DeploymentsController],
  providers: [DeploymentsService, WalrusService, BuildService, PlatformWalletService],
  exports: [DeploymentsService],
})
export class DeploymentsModule {}
