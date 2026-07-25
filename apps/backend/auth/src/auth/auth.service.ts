import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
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
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name);
  private jwksClientInstance!: jwksClient.JwksClient;

  constructor(
    @InjectRepository(UserProfileEntity)
    private readonly userProfileRepo: Repository<UserProfileEntity>,
    private readonly configService: ConfigService,
  ) {}

  // ---------------------------------------------------------------------------
  // validateToken
  // ---------------------------------------------------------------------------

  onModuleInit(): void {
    // Previously a new jwks-rsa client (with its own empty key cache) was
    // constructed on every single validateToken() call, so this endpoint
    // never benefited from jwks-rsa's built-in key cache or rate limiter —
    // every request re-fetched the JWKS document from Keycloak. Hoisting the
    // client to a singleton, initialized once at module startup, matches the
    // pattern already used by GatewayService and the shared JwksService in
    // @pwt-ms/auth-guard.
    const jwksUri = this.configService.getOrThrow<string>('PWT_MS_KEYCLOAK_JWKS_URI');
    this.jwksClientInstance = jwksClient.default({
      jwksUri,
      cache: true,
      cacheMaxEntries: 5,
      cacheMaxAge: 10 * 60 * 1000,
      rateLimit: true,
      jwksRequestsPerMinute: 10,
    });
    this.logger.log(`Auth service JWKS client initialized — ${jwksUri}`);
  }

  async validateToken(token: string): Promise<jwt.JwtPayload | string> {
    const issuer = this.configService.getOrThrow<string>('PWT_MS_KEYCLOAK_ISSUER');

    const getKey = (
      header: jwt.JwtHeader,
      callback: jwt.SigningKeyCallback,
    ): void => {
      if (!header.kid) {
        callback(new Error('No "kid" found in JWT header'));
        return;
      }
      this.jwksClientInstance.getSigningKey(header.kid, (err, key) => {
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
