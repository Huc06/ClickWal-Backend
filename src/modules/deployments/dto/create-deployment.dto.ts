import { IsString, IsOptional, IsNotEmpty, IsEnum, IsInt, Min, Max } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateDeploymentDto {
  @ApiProperty({ example: 'clxxx123' })
  @IsString()
  @IsNotEmpty()
  projectId: string;

  @ApiProperty({ example: 'main', required: false })
  @IsString()
  @IsOptional()
  branch?: string;

  @ApiProperty({ example: 'abc123def456', required: false })
  @IsString()
  @IsOptional()
  commitHash?: string;

  @ApiProperty({ example: 'feat: add new feature', required: false })
  @IsString()
  @IsOptional()
  commitMessage?: string;

  @ApiProperty({ 
    example: 'test', 
    required: false,
    enum: ['test', 'real'],
    description: 'Deployment mode: test (platform wallet) or real (user wallet)'
  })
  @IsEnum(['test', 'real'])
  @IsOptional()
  deploymentMode?: 'test' | 'real';

  @ApiProperty({ 
    example: '0x123...', 
    required: false,
    description: 'User wallet address (required for real mode)'
  })
  @IsString()
  @IsOptional()
  userWalletAddress?: string;

  @ApiProperty({
    example: 30,
    required: false,
    description: 'Override Walrus storage duration in epochs (1-53). If omitted, project or default config is used.',
  })
  @IsInt()
  @Min(1)
  @Max(53)
  @IsOptional()
  epochs?: number;
}



