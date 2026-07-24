import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '@pwt-ms/auth-guard';
import { AuthService } from './auth.service';
import { ValidateTokenDto } from './dto/validate-token.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { UserProfileEntity } from './entities/user-profile.entity';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  // -------------------------------------------------------------------------
  // GET /auth/health
  // -------------------------------------------------------------------------
  @Get('health')
  @ApiOperation({ summary: 'Health check', description: 'Returns service liveness status.' })
  @ApiResponse({ status: 200, description: 'Service is healthy.' })
  getHealth(): { status: string; service: string } {
    return { status: 'ok', service: 'auth' };
  }

  // -------------------------------------------------------------------------
  // POST /auth/validate
  // -------------------------------------------------------------------------
  @Post('validate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Validate JWT token',
    description: 'Verifies a Keycloak-issued JWT against the configured JWKS endpoint. Returns the decoded payload on success.',
  })
  @ApiResponse({ status: 200, description: 'Token is valid — decoded payload returned.' })
  @ApiResponse({ status: 401, description: 'Token is invalid or expired.' })
  @ApiResponse({ status: 422, description: 'Request body failed validation.' })
  async validateToken(
    @Body() dto: ValidateTokenDto,
  ): Promise<Record<string, unknown>> {
    const payload = await this.authService.validateToken(dto.token);
    if (!payload) {
      throw new UnauthorizedException('Token validation failed');
    }
    return payload as Record<string, unknown>;
  }

  // -------------------------------------------------------------------------
  // GET /auth/profile?sub=&email=
  // -------------------------------------------------------------------------
  @Get('profile')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get user profile by Keycloak sub',
    description: 'Returns an existing user profile or creates one on first login.',
  })
  @ApiQuery({ name: 'sub', required: true, description: 'Keycloak subject UUID' })
  @ApiQuery({ name: 'email', required: true, description: 'User email address' })
  @ApiResponse({ status: 200, description: 'User profile returned.', type: UserProfileEntity })
  @ApiResponse({ status: 400, description: 'Missing required query parameters.' })
  async getProfile(
    @Query('sub') sub: string,
    @Query('email') email: string,
  ): Promise<UserProfileEntity> {
    return this.authService.getOrCreateProfile(sub, email);
  }

  // -------------------------------------------------------------------------
  // PATCH /auth/profile/:userId
  // -------------------------------------------------------------------------
  @Patch('profile/:userId')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Update user profile',
    description: 'Updates the display name and/or locale for the specified user.',
  })
  @ApiParam({ name: 'userId', description: 'Keycloak subject UUID' })
  @ApiResponse({ status: 200, description: 'Profile updated.', type: UserProfileEntity })
  @ApiResponse({ status: 404, description: 'User not found.' })
  @ApiResponse({ status: 422, description: 'Request body failed validation.' })
  async updateProfile(
    @Param('userId') userId: string,
    @Body() dto: UpdateProfileDto,
  ): Promise<UserProfileEntity> {
    return this.authService.updateProfile(userId, dto);
  }

  // -------------------------------------------------------------------------
  // GET /auth/users
  // -------------------------------------------------------------------------
  @Get('users')
  @Roles('admin')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'List users (admin only)',
    description: 'Returns all user profile records. Requires the admin role.',
  })
  @ApiResponse({ status: 200, description: 'List of all user profiles.', type: [UserProfileEntity] })
  async listUsers(): Promise<UserProfileEntity[]> {
    return this.authService.findAllUsers();
  }

  // -------------------------------------------------------------------------
  // PATCH /auth/users/:userId/role
  // -------------------------------------------------------------------------
  @Patch('users/:userId/role')
  @Roles('admin')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Update user role',
    description: 'Assigns a new role (admin | engineer | viewer) to the specified user. Requires the admin role.',
  })
  @ApiParam({ name: 'userId', description: 'Keycloak subject UUID' })
  @ApiResponse({ status: 200, description: 'Role updated.', type: UserProfileEntity })
  @ApiResponse({ status: 404, description: 'User not found.' })
  @ApiResponse({ status: 422, description: 'Request body failed validation.' })
  async updateUserRole(
    @Param('userId') userId: string,
    @Body() dto: UpdateUserRoleDto,
  ): Promise<UserProfileEntity> {
    return this.authService.updateRole(userId, dto.role);
  }
}
