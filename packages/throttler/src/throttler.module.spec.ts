import { Test } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NfThrottlerModule } from './throttler.module';

describe('NfThrottlerModule', () => {
  it('is defined', () => {
    expect(NfThrottlerModule).toBeDefined();
  });

  it('registers only the "global" tier, not a second "auth" tier', async () => {
    // Regression test: a second "auth" tier (10 req/60s) used to be
    // registered unconditionally here. @nestjs/throttler applies every
    // registered tier to every route by default unless a route explicitly
    // opts out - nothing in this codebase ever opted in to "auth" via
    // @Throttle(), so its only real effect was making it the binding
    // 10-req/minute limit for all traffic on every endpoint of every
    // service, confirmed live against a real running stack (ordinary
    // sequential requests through the gateway started returning 429
    // within seconds).
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        NfThrottlerModule,
      ],
    })
      .overrideProvider(ConfigService)
      .useValue({ get: () => undefined })
      .compile();

    const options = moduleRef.get<Array<{ name: string }>>('THROTTLER:MODULE_OPTIONS');
    expect(options).toHaveLength(1);
    expect(options.map((o) => o.name)).toEqual(['global']);
  });
});
