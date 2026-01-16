import { Module } from '@nestjs/common';
import { SuinsController } from './suins.controller';
import { SuinsService } from './suins.service';
import { StorageModule } from '@/common/storage/storage.module';

@Module({
  imports: [StorageModule],
  controllers: [SuinsController],
  providers: [SuinsService],
  exports: [SuinsService],
})
export class SuinsModule {}
