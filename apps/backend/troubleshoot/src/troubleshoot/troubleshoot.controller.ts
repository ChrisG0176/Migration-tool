import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { TroubleshootService } from './troubleshoot.service';
import { CreateSessionDto } from './dto/create-session.dto';
import { AddMessageDto } from './dto/add-message.dto';
import { CreateKnownIssueDto } from './dto/create-known-issue.dto';
import { ResolveSessionDto } from './dto/resolve-session.dto';
import { TroubleshootSessionEntity } from './entities/troubleshoot-session.entity';
import { KnownIssueEntity } from './entities/known-issue.entity';

@ApiTags('Troubleshoot')
@Controller('troubleshoot')
export class TroubleshootController {
  constructor(private readonly troubleshootService: TroubleshootService) {}

  @Get('health')
  @ApiOperation({ summary: 'Health check for the Troubleshoot service' })
  @ApiResponse({ status: 200, description: 'Service is healthy' })
  health(): { status: string; timestamp: string } {
    return { status: 'ok', timestamp: new Date().toISOString() };
  }

  @Post('sessions')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new troubleshooting session' })
  @ApiResponse({
    status: 201,
    description: 'Session created successfully',
    type: TroubleshootSessionEntity,
  })
  @ApiResponse({ status: 400, description: 'Invalid request body' })
  createSession(
    @Body() dto: CreateSessionDto,
  ): Promise<TroubleshootSessionEntity> {
    return this.troubleshootService.createSession(dto);
  }

  @Get('sessions')
  @ApiOperation({ summary: 'List all sessions for a project' })
  @ApiQuery({ name: 'projectId', required: true, description: 'Project ID to filter sessions' })
  @ApiResponse({
    status: 200,
    description: 'List of sessions',
    type: [TroubleshootSessionEntity],
  })
  findAllSessions(
    @Query('projectId') projectId: string,
  ): Promise<TroubleshootSessionEntity[]> {
    return this.troubleshootService.findAllSessions(projectId);
  }

  @Get('sessions/:sessionId')
  @ApiOperation({ summary: 'Get a single troubleshooting session by ID' })
  @ApiParam({ name: 'sessionId', description: 'UUID of the session' })
  @ApiResponse({
    status: 200,
    description: 'Session found',
    type: TroubleshootSessionEntity,
  })
  @ApiResponse({ status: 404, description: 'Session not found' })
  findOneSession(
    @Param('sessionId') sessionId: string,
  ): Promise<TroubleshootSessionEntity> {
    return this.troubleshootService.findOneSession(sessionId);
  }

  @Post('sessions/:sessionId/message')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Add a user message to a session and receive an AI response',
  })
  @ApiParam({ name: 'sessionId', description: 'UUID of the session' })
  @ApiResponse({
    status: 200,
    description: 'Message added and AI response appended; returns updated session',
    type: TroubleshootSessionEntity,
  })
  @ApiResponse({ status: 404, description: 'Session not found' })
  @ApiResponse({ status: 400, description: 'Invalid message body' })
  addMessage(
    @Param('sessionId') sessionId: string,
    @Body() dto: AddMessageDto,
  ): Promise<TroubleshootSessionEntity> {
    return this.troubleshootService.addMessage(sessionId, dto);
  }

  @Patch('sessions/:sessionId/resolve')
  @ApiOperation({ summary: 'Mark a session as resolved with a resolution note' })
  @ApiParam({ name: 'sessionId', description: 'UUID of the session' })
  @ApiResponse({
    status: 200,
    description: 'Session resolved',
    type: TroubleshootSessionEntity,
  })
  @ApiResponse({ status: 404, description: 'Session not found' })
  resolveSession(
    @Param('sessionId') sessionId: string,
    @Body() dto: ResolveSessionDto,
  ): Promise<TroubleshootSessionEntity> {
    return this.troubleshootService.resolveSession(sessionId, dto.resolution);
  }

  @Get('known-issues')
  @ApiOperation({ summary: 'List all known issues in the knowledge base' })
  @ApiResponse({
    status: 200,
    description: 'List of known issues',
    type: [KnownIssueEntity],
  })
  findAllKnownIssues(): Promise<KnownIssueEntity[]> {
    return this.troubleshootService.findAllKnownIssues();
  }

  @Post('known-issues')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a new known issue to the knowledge base' })
  @ApiResponse({
    status: 201,
    description: 'Known issue created',
    type: KnownIssueEntity,
  })
  @ApiResponse({ status: 400, description: 'Invalid request body' })
  createKnownIssue(
    @Body() dto: CreateKnownIssueDto,
  ): Promise<KnownIssueEntity> {
    return this.troubleshootService.createKnownIssue(dto);
  }
}
