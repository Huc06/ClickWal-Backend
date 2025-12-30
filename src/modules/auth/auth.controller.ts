import { Controller, Get, UseGuards, Req, Res, HttpException, HttpStatus } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Response } from 'express';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly isGithubEnabled: boolean;

  constructor(
    private authService: AuthService,
    private configService: ConfigService,
  ) {
    this.isGithubEnabled = !!(
      configService.get('GITHUB_CLIENT_ID') &&
      configService.get('GITHUB_CLIENT_SECRET')
    );
  }

  @Get('github')
  @UseGuards(AuthGuard('github'))
  @ApiOperation({ summary: 'Initiate GitHub OAuth' })
  async githubAuth() {
    // Guard redirects to GitHub automatically
  }

  @Get('github/callback')
  @UseGuards(AuthGuard('github'))
  @ApiOperation({ summary: 'GitHub OAuth callback' })
  async githubAuthCallback(@Req() req, @Res() res: Response) {
    console.log('📥 GitHub callback received');
    console.log('User:', req.user);
    
    const { accessToken } = await this.authService.login(req.user);
    const frontendUrl = this.configService.get('FRONTEND_URL') || 'http://localhost:5173';
    
    console.log('✅ Login success, redirecting to:', `${frontendUrl}/auth/callback?token=${accessToken}`);
    
    // Redirect to frontend with token
    res.redirect(`${frontendUrl}/auth/callback?token=${accessToken}`);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get current user' })
  async getMe(@Req() req) {
    return this.authService.getUserById(req.user.sub);
  }

  @Get('logout')
  @ApiOperation({ summary: 'Logout user' })
  async logout(@Res() res: Response) {
    const frontendUrl = this.configService.get('FRONTEND_URL') || 'http://localhost:5173';
    res.redirect(frontendUrl);
  }

  @Get('status')
  @ApiOperation({ summary: 'Check auth configuration status' })
  async status() {
    return {
      github: this.isGithubEnabled,
      jwt: true,
    };
  }
}
