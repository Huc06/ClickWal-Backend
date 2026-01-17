import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { SealService } from './seal.service';

@Module({
    imports: [ConfigModule],
    providers: [SealService],
    exports: [SealService],
})
export class SealModule { }
