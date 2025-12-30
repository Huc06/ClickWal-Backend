import { IsString, IsOptional, IsNotEmpty } from 'class-validator';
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
}



