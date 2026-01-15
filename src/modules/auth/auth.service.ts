import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { StorageService } from '@/common/storage/storage.service';

interface GithubProfile {
  id: string;
  username: string;
  displayName: string;
  emails?: { value: string }[];
  photos?: { value: string }[];
  accessToken: string;
}

@Injectable()
export class AuthService {
  constructor(
    private storage: StorageService,
    private jwtService: JwtService,
  ) {}

  async validateGithubUser(profile: GithubProfile) {
    const { id, username, emails, photos, accessToken } = profile;

    let user = await this.storage.findUserByGithubId(id);

    if (user) {
      // Update existing user
      user = await this.storage.updateUser(user.id, {
        username,
        email: emails?.[0]?.value,
        avatarUrl: photos?.[0]?.value,
        githubAccessToken: accessToken,
      });
    } else {
      // Create new user
      user = await this.storage.createUser({
        githubId: id,
        username,
        email: emails?.[0]?.value,
        avatarUrl: photos?.[0]?.value,
        githubAccessToken: accessToken,
      });
    }

    return user;
  }

  async login(user: any) {
    const payload = {
      sub: user.id,
      username: user.username,
      githubId: user.githubId,
    };

    return {
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        avatarUrl: user.avatarUrl,
      },
      accessToken: this.jwtService.sign(payload),
    };
  }

  async getUserById(userId: string) {
    return this.storage.findUserById(userId);
  }
}



