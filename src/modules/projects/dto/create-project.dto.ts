import { IsString, IsOptional, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateProjectDto {
  @ApiProperty({ example: 'My Awesome Project' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'A description of my project', required: false })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiProperty({ example: 'https://github.com/user/repo' })
  @IsString()
  @IsNotEmpty()
  repoUrl: string;

  @ApiProperty({ example: 'user/repo' })
  @IsString()
  @IsNotEmpty()
  repoName: string;

  @ApiProperty({ example: 'main', required: false })
  @IsString()
  @IsOptional()
  repoBranch?: string;

  @ApiProperty({ example: 'vite', required: false })
  @IsString()
  @IsOptional()
  framework?: string;

  @ApiProperty({ example: 'npm run build', required: false })
  @IsString()
  @IsOptional()
  buildCommand?: string;

  @ApiProperty({ example: 'dist', required: false })
  @IsString()
  @IsOptional()
  outputDir?: string;

  @ApiProperty({ example: 'npm install', required: false })
  @IsString()
  @IsOptional()
  installCommand?: string;

  @ApiProperty({ example: false, required: false })
  @IsOptional()
  isPrivate?: boolean;
}
