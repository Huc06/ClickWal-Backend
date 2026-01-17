import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './modules/auth/auth.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { DeploymentsModule } from './modules/deployments/deployments.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';
import { PreviewModule } from './modules/preview/preview.module';
import { SuinsModule } from './modules/suins/suins.module';
import { SealModule } from './modules/seal/seal.module';
import { StorageModule } from './common/storage/storage.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    StorageModule,
    SealModule,
    AuthModule.forRoot(),
    ProjectsModule,
    DeploymentsModule,
    WebhooksModule,
    PreviewModule,
    SuinsModule,
  ],
})
export class AppModule { }
