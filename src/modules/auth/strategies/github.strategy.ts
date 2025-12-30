import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-github2';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../auth.service';

@Injectable()
export class GithubStrategy extends PassportStrategy(Strategy, 'github') {
  constructor(
    private configService: ConfigService,
    private authService: AuthService,
  ) {
    // Build callback URL from config or default
    const port = configService.get('PORT') || 3001;
    const callbackURL = configService.get('GITHUB_CALLBACK_URL') || 
      `http://localhost:${port}/api/auth/github/callback`;

    super({
      clientID: configService.get('GITHUB_CLIENT_ID'),
      clientSecret: configService.get('GITHUB_CLIENT_SECRET'),
      callbackURL,
      scope: ['user:email', 'repo'],
    });

    console.log(`🔐 GitHub OAuth callback URL: ${callbackURL}`);
  }

  async validate(
    accessToken: string,
    refreshToken: string,
    profile: any,
  ): Promise<any> {
    const user = await this.authService.validateGithubUser({
      id: profile.id,
      username: profile.username,
      displayName: profile.displayName,
      emails: profile.emails,
      photos: profile.photos,
      accessToken,
    });

    return user;
  }
}



