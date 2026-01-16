import { Module } from '@nestjs/common';
import { DeploymentsController } from './deployments.controller';
import { DeploymentsService } from './deployments.service';
import { WalrusService } from './services/walrus.service';
import { BuildService } from './services/build.service';
import { SealModule } from '../seal/seal.module';

@Module({
  imports: [SealModule],
  controllers: [DeploymentsController],
  providers: [DeploymentsService, WalrusService, BuildService],
  exports: [DeploymentsService],
})
export class DeploymentsModule { }
