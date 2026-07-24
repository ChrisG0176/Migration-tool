import { Injectable, Logger, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import * as jwksClient from 'jwks-rsa';

@Injectable()
export class JwksService implements OnModuleInit {
  private readonly logger = new Logger(JwksService.name);
  private client!: jwksClient.JwksClient;

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    const jwksUri = this.config.getOrThrow<string>('PWT_MS_KEYCLOAK_JWKS_URI');
    this.client = jwksClient.default({
      jwksUri,
      cache: true,
      cacheMaxEntries: 5,
      cacheMaxAge: 10 * 60 * 1000,
      rateLimit: true,
      jwksRequestsPerMinute: 10,
    });
    this.logger.log(`JWKS client initialized — ${jwksUri}`);
  }

  async verifyToken(token: string): Promise<jwt.JwtPayload> {
    const issuer = this.config.getOrThrow<string>('PWT_MS_KEYCLOAK_ISSUER');
    const audience = this.config.get<string>('PWT_MS_KEYCLOAK_AUDIENCE') ?? 'account';

    const getKey = (header: jwt.JwtHeader, callback: jwt.SigningKeyCallback): void => {
      if (!header.kid) {
        callback(new Error('Token header missing "kid"'));
        return;
      }
      this.client.getSigningKey(header.kid, (err, key) => {
        if (err) { callback(err); return; }
        callback(null, key?.getPublicKey());
      });
    };

    return new Promise<jwt.JwtPayload>((resolve, reject) => {
      jwt.verify(
        token,
        getKey,
        { algorithms: ['RS256'], issuer, audience, clockTolerance: 30 },
        (err, decoded) => {
          if (err) {
            this.logger.warn(`JWT verification failed: ${err.message}`);
            reject(new UnauthorizedException('Invalid or expired token'));
            return;
          }
          if (!decoded || typeof decoded === 'string') {
            reject(new UnauthorizedException('Invalid token payload'));
            return;
          }
          resolve(decoded as jwt.JwtPayload);
        },
      );
    });
  }
}
