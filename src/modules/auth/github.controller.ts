import { Controller, Get, UseGuards, Req, Query, UnauthorizedException } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { StorageService } from '@/common/storage/storage.service';

@ApiTags('github')
@ApiBearerAuth()
@Controller('github')
export class GithubController {
  constructor(private storage: StorageService) {}

  @Get('repos')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'List GitHub repositories for current user' })
  @ApiQuery({ name: 'search', required: false, description: 'Filter by repository name' })
  async listRepos(@Req() req, @Query('search') search?: string) {
    const userId = req.user.sub;
    const user = await this.storage.findUserById(userId);

    if (!user || !user.githubAccessToken) {
      throw new UnauthorizedException('GitHub not connected for this user');
    }

    // Lazy import axios to avoid impacting global bundle
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const axios = require('axios');

    const response = await axios.get('https://api.github.com/user/repos', {
      headers: {
        Authorization: `token ${user.githubAccessToken}`,
        'User-Agent': 'ClickWal',
        Accept: 'application/vnd.github+json',
      },
      params: {
        per_page: 100,
        sort: 'updated',
      },
    });

    let repos = response.data as any[];

    if (search) {
      const q = search.toLowerCase();
      repos = repos.filter((repo) =>
        String(repo.full_name || '').toLowerCase().includes(q),
      );
    }

    return repos.map((repo) => ({
      id: repo.id,
      name: repo.name,
      fullName: repo.full_name,
      owner: repo.owner?.login,
      private: repo.private,
      htmlUrl: repo.html_url,
      defaultBranch: repo.default_branch,
      description: repo.description,
      updatedAt: repo.updated_at,
      language: repo.language,
    }));
  }
}

