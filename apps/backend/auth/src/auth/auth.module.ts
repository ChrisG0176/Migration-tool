import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { UserProfileEntity } from './entities/user-profile.entity';
import { KEYCLOAK_ROLE_ADMIN, KeycloakRoleAdminService } from './keycloak-role-admin.service';

@Module({
  imports: [TypeOrmModule.forFeature([UserProfileEntity])],
  controllers: [AuthController],
  providers: [
    AuthService,
    KeycloakRoleAdminService,
    { provide: KEYCLOAK_ROLE_ADMIN, useExisting: KeycloakRoleAdminService },
  ],
  exports: [AuthService],
})
export class AuthModule {}
