import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { Request, Response } from 'express';
import * as jwt from 'jsonwebtoken';
import jwksClient, { type JwksClient } from 'jwks-rsa';
import { InternalAuthService } from '@pwt-ms/internal-auth';

const SERVICE_PORTS: Record<string, number> = {
  discovery: 3101, topology: 3102, migration: 3103, dns: 3104,
  'ad-migration': 3105, 'vm-migration': 3106, 'cloud-migration': 3107,
  'install-wizard': 3108, 'ai-runbook': 3109, troubleshoot: 3110,
  reports: 3111, auth: 3112,
  'hyperv-migration': 3113, 'standalone-migration': 3114,
  validation: 3115, 'risk-analysis': 3116,
  dependency: 3117, planning: 3118, 'migration-center': 3119,
};

const PUBLIC_PROXY_PATHS = ['/health', '/metrics'];

@Injectable()
export class GatewayService {
  private readonly logger = new Logger(GatewayService.name);
  private jwksClientInstance!: JwksClient;

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
    private readonly internalAuth: InternalAuthService,
  ) {}

  onModuleInit(): void {
    const jwksUri = this.config.getOrThrow<string>('PWT_MS_KEYCLOAK_JWKS_URI');
    this.jwksClientInstance = jwksClient({
      jwksUri,
      cache: true,
      cacheMaxEntries: 5,
      cacheMaxAge: 10 * 60 * 1000,
      rateLimit: true,
      jwksRequestsPerMinute: 10,
    });
    this.logger.log(`Gateway JWKS client initialized — ${jwksUri}`);
  }

  async validateJwt(token: string): Promise<jwt.JwtPayload> {
    const issuer = this.config.get<string>('PWT_MS_KEYCLOAK_ISSUER');
    const audience = this.config.get<string>('PWT_MS_KEYCLOAK_AUDIENCE') ?? 'account';

    const getKey = (header: jwt.JwtHeader, callback: jwt.SigningKeyCallback): void => {
      if (!header.kid) {
        callback(new Error('Token header missing "kid"'));
        return;
      }
      this.jwksClientInstance.getSigningKey(header.kid, (err, key) => {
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

  async proxyRequest(service: string, req: Request, res: Response): Promise<void> {
    const port = SERVICE_PORTS[service];
    if (!port) {
      res.status(404).json({ error: 'Unknown service: ' + service });
      return;
    }

    const servicePath = req.path.replace('/proxy/' + service, '') || '/';
    const isPublicPath = PUBLIC_PROXY_PATHS.some((p) => servicePath.startsWith(p));

    if (!isPublicPath) {
      const authHeader = req.headers.authorization;
      if (!authHeader?.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Missing Authorization header' });
        return;
      }
      const token = authHeader.slice(7);
      try {
        const payload = await this.validateJwt(token);
        req.headers['x-nf-user-id'] = payload.sub ?? '';
        req.headers['x-nf-user-email'] = payload.email ?? '';
        req.headers['x-nf-user-roles'] = JSON.stringify(payload.realm_access?.roles ?? []);
      } catch {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
    }

    // `service` is also the Docker Compose/service-discovery hostname for
    // every backend service (see SERVICE_PORTS' keys vs. the service names
    // in docker-compose*.yml) - gateway and every backend service share the
    // `backend` network, so this resolves via Docker's embedded DNS.
    // Using `localhost` here was a real bug: in any real deployment gateway
    // runs in its own container, so `localhost` only ever reaches gateway
    // itself, never another service - confirmed via a live docker compose
    // run, where every proxied request 502'd.
    const targetUrl = `http://${service}:${port}${servicePath}`;
    this.logger.log(`Proxy ${req.method} → ${service}:${port}${servicePath}`);

    const bodyStr = req.body ? JSON.stringify(req.body) : '';
    const internalHeaders = this.internalAuth.signRequest(req.method, servicePath, bodyStr, 'gateway');

    try {
      const response = await this.http.axiosRef.request({
        method: req.method as 'GET',
        url: targetUrl,
        data: req.body,
        headers: { ...req.headers, ...internalHeaders, host: `${service}:${port}` },
        params: req.query,
        responseType: 'stream',
        timeout: 30000,
      });

      res.status(response.status);
      Object.entries(response.headers).forEach(([k, v]) => {
        if (typeof v === 'string') res.setHeader(k, v);
      });
      (response.data as NodeJS.ReadableStream).pipe(res);
    } catch (err: unknown) {
      // The request above uses responseType: 'stream', so axios's error
      // response body (err.response.data) is ALSO an unconsumed stream, not
      // parsed JSON - calling res.json() on it tries to JSON.stringify the
      // underlying Socket/ClientRequest objects and throws "Converting
      // circular structure to JSON", turning every non-2xx upstream
      // response (any 404/400/403/etc. from any backend service) into an
      // unhandled 500 that masks the real status and body. Confirmed live:
      // a real 404 from the auth service surfaced to the client as a 500
      // with no useful information. Pipe the stream through instead, same
      // as the success path.
      const axiosError = err as { response?: { status: number; data: NodeJS.ReadableStream } };
      if (axiosError.response) {
        res.status(axiosError.response.status);
        axiosError.response.data.pipe(res);
      } else {
        this.logger.error(`Proxy error: ${String(err)}`);
        res.status(502).json({ error: 'Bad Gateway', service });
      }
    }
  }
}
