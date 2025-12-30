import { Module } from '@nestjs/common';
import { DeploymentsController } from './deployments.controller';
import { DeploymentsService } from './deployments.service';
import { WalrusService } from './services/walrus.service';
import { BuildService } from './services/build.service';

@Module({
  controllers: [DeploymentsController],
  providers: [DeploymentsService, WalrusService, BuildService],
  exports: [DeploymentsService],
})
export class DeploymentsModule {}
