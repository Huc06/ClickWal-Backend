import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { DeploymentsService } from './deployments.service';
import { CreateDeploymentDto } from './dto/create-deployment.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@ApiTags('deployments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('deployments')
export class DeploymentsController {
  constructor(private deploymentsService: DeploymentsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new deployment' })
  create(@Req() req, @Body() dto: CreateDeploymentDto) {
    return this.deploymentsService.create(req.user.sub, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Get all deployments' })
  @ApiQuery({ name: 'projectId', required: false })
  findAll(@Req() req, @Query('projectId') projectId?: string) {
    return this.deploymentsService.findAll(req.user.sub, projectId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a deployment by ID' })
  findOne(@Req() req, @Param('id') id: string) {
    return this.deploymentsService.findOne(req.user.sub, id);
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel a deployment' })
  cancel(@Req() req, @Param('id') id: string) {
    return this.deploymentsService.cancel(req.user.sub, id);
  }
}



