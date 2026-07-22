import {
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as jwt from 'jsonwebtoken';
import * as jwksClient from 'jwks-rsa';
import { UserProfileEntity } from './entities/user-profile.entity';
import { UpdateProfileDto } from './dto/update-profile.dto';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectRepository(UserProfileEntity)
    private readonly userProfileRepo: Repository<UserProfileEntity>,
    private readonly configService: ConfigService,
  ) {}

  // ---------------------------------------------------------------------------
  // validateToken
  // ---------------------------------------------------------------------------

  async validateToken(token: string): Promise<jwt.JwtPayload | string> {
    const jwksUri = this.configService.getOrThrow<string>('PWT_MS_KEYCLOAK_JWKS_URI');
    const issuer = this.configService.getOrThrow<string>('PWT_MS_KEYCLOAK_ISSUER');

    const client = jwksClient.default({ jwksUri });

    const getKey = (
      header: jwt.JwtHeader,
      callback: jwt.SigningKeyCallback,
    ): void => {
      if (!header.kid) {
        callback(new Error('No "kid" found in JWT header'));
        return;
      }
      client.getSigningKey(header.kid, (err, key) => {
        if (err) {
          callback(err);
          return;
        }
        const signingKey = key?.getPublicKey();
        callback(null, signingKey);
      });
    };

    return new Promise<jwt.JwtPayload | string>((resolve, reject) => {
      jwt.verify(
        token,
        getKey,
        { issuer },
        (err, decoded) => {
          if (err) {
            this.logger.warn(`JWT verification failed: ${err.message}`);
            reject(new UnauthorizedException('Invalid or expired token'));
            return;
          }
          if (!decoded) {
            reject(new UnauthorizedException('Token decoded to empty payload'));
            return;
          }
          resolve(decoded);
        },
      );
    });
  }

  // ---------------------------------------------------------------------------
  // getOrCreateProfile
  // ---------------------------------------------------------------------------

  async getOrCreateProfile(sub: string, email: string): Promise<UserProfileEntity> {
    let profile = await this.userProfileRepo.findOne({ where: { id: sub } });

    if (!profile) {
      this.logger.log(`Creating new user profile for sub=${sub}`);
      profile = this.userProfileRepo.create({
        id: sub,
        email,
        role: 'engineer',
        locale: 'en',
        projectIds: [],
        displayName: null,
        lastLoginAt: null,
      });
    }

    profile.lastLoginAt = new Date();
    return this.userProfileRepo.save(profile);
  }

  // ---------------------------------------------------------------------------
  // updateProfile
  // ---------------------------------------------------------------------------

  async updateProfile(userId: string, dto: UpdateProfileDto): Promise<UserProfileEntity> {
    const profile = await this.userProfileRepo.findOne({ where: { id: userId } });

    if (!profile) {
      throw new NotFoundException(`User with id "${userId}" not found`);
    }

    if (dto.displayName !== undefined) {
      profile.displayName = dto.displayName;
    }
    if (dto.locale !== undefined) {
      profile.locale = dto.locale;
    }

    this.logger.log(`Updating profile for userId=${userId}`);
    return this.userProfileRepo.save(profile);
  }

  // ---------------------------------------------------------------------------
  // findAllUsers
  // ---------------------------------------------------------------------------

  async findAllUsers(): Promise<UserProfileEntity[]> {
    return this.userProfileRepo.find();
  }

  // ---------------------------------------------------------------------------
  // updateRole
  // ---------------------------------------------------------------------------

  async updateRole(userId: string, role: string): Promise<UserProfileEntity> {
    const profile = await this.userProfileRepo.findOne({ where: { id: userId } });

    if (!profile) {
      throw new NotFoundException(`User with id "${userId}" not found`);
    }

    profile.role = role;
    this.logger.log(`Updating role for userId=${userId} to role=${role}`);
    return this.userProfileRepo.save(profile);
  }
}
