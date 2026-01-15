import { Module, DynamicModule, Logger } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { GithubController } from './github.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';

@Module({})
export class AuthModule {
  private static readonly logger = new Logger('AuthModule');

  static forRoot(): DynamicModule {
    const providers: any[] = [AuthService, JwtStrategy];

    // Only load GithubStrategy if credentials are provided
    const hasGithubCredentials =
      process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET;

    if (hasGithubCredentials) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { GithubStrategy } = require('./strategies/github.strategy');
      providers.push(GithubStrategy);
      this.logger.log('GitHub OAuth enabled');
    } else {
      this.logger.warn('GitHub OAuth disabled - missing GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET');
    }

    return {
      module: AuthModule,
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.registerAsync({
          imports: [ConfigModule],
          useFactory: async (configService: ConfigService) => ({
            secret: configService.get('JWT_SECRET') || 'default-secret-change-me',
            signOptions: {
              expiresIn: configService.get('JWT_EXPIRES_IN') || '7d',
            },
          }),
          inject: [ConfigService],
        }),
      ],
      controllers: [AuthController, GithubController],
      providers,
      exports: [AuthService],
    };
  }
}
