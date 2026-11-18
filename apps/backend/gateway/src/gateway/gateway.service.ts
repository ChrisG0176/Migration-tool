import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { Request, Response } from 'express';
import * as jwt from 'jsonwebtoken';
import jwksClient, { type JwksClient } from 'jwks-rsa';
import { InternalAuthService, canonicalBody } from '@pwt-ms/internal-auth';
import { resolveProxyRoute, rawQueryString } from './proxy-route';

/**
 * Request headers never forwarded from the client:
 * - `x-nf-*`: identity/signature headers are set by the gateway only
 *   (prevents spoofing x-nf-user-roles on public paths or x-nf-signature).
 * - hop-by-hop / length headers: the body is re-serialised by axios, so the
 *   client's content-length / transfer-encoding no longer apply.
 */
const STRIPPED_REQUEST_HEADERS = new Set(['content-length', 'transfer-encoding', 'connection', 'keep-alive', 'upgrade']);

function sanitizeClientHeaders(headers: Request['headers']): void {
  for (const key of Object.keys(headers)) {
    const k = key.toLowerCase();
    if (k.startsWith('x-nf-') || STRIPPED_REQUEST_HEADERS.has(k)) delete headers[key];
  }
}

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
    // ADR-010: /proxy/<service>/<rest> is forwarded as /<service>/<rest>;
    // /proxy/<service>/internal/* is never forwarded (ADR-003).
    const route = resolveProxyRoute(service, req.path);
    if (!route.ok) {
      res.status(route.status).json({ error: route.error });
      return;
    }
    const { port, forwardPath, isPublic } = route;

    sanitizeClientHeaders(req.headers);

    if (!isPublic) {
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
    // The query string is passed through verbatim (not re-serialised from
    // req.query) so the HMAC below signs exactly the request target sent.
    const query = rawQueryString(req.originalUrl);
    const targetUrl = `http://${service}:${port}${forwardPath}${query}`;
    // Never log the query string (may carry tokens/filters).
    this.logger.log(`Proxy ${req.method} → ${service}:${port}${forwardPath}`);

    const internalHeaders = this.internalAuth.signRequest(
      req.method,
      forwardPath + query,
      canonicalBody(req.body),
      'gateway',
    );

    try {
      const response = await this.http.axiosRef.request({
        method: req.method as 'GET',
        url: targetUrl,
        data: req.body,
        headers: { ...req.headers, ...internalHeaders, host: `${service}:${port}` },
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
