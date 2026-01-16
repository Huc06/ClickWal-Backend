import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './modules/auth/auth.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { DeploymentsModule } from './modules/deployments/deployments.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';
import { PreviewModule } from './modules/preview/preview.module';
import { SuinsModule } from './modules/suins/suins.module';
import { StorageModule } from './common/storage/storage.module';
import { SealModule } from './modules/seal/seal.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    StorageModule,
    AuthModule.forRoot(),
    ProjectsModule,
    DeploymentsModule,
    WebhooksModule,
    PreviewModule,
    SealModule,
    SuinsModule,
  ],
})
export class AppModule { }

