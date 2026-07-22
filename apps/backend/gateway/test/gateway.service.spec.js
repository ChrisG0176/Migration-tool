"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// ProWinTech Migration Suite — gateway service — minimal smoke test
const testing_1 = require("@nestjs/testing");
const gateway_service_1 = require("../src/gateway/gateway.service");
const config_1 = require("@nestjs/config");
const axios_1 = require("@nestjs/axios");
const internal_auth_1 = require("@pwt-ms/internal-auth");
jest.mock('jwks-rsa', () => {
    const client = jest.fn().mockReturnValue({ getSigningKey: jest.fn() });
    client.default = client;
    return { __esModule: true, default: client };
});
describe('GatewayService (smoke)', () => {
    it('should be defined when all dependencies are provided', async () => {
        const module = await testing_1.Test.createTestingModule({
            providers: [
                gateway_service_1.GatewayService,
                { provide: config_1.ConfigService, useValue: { get: jest.fn(), getOrThrow: jest.fn().mockReturnValue('http://localhost/jwks') } },
                { provide: axios_1.HttpService, useValue: { axiosRef: { request: jest.fn() } } },
                { provide: internal_auth_1.InternalAuthService, useValue: { signRequest: jest.fn().mockReturnValue({}) } },
            ],
        }).compile();
        const svc = module.get(gateway_service_1.GatewayService);
        expect(svc).toBeDefined();
    });
});
//# sourceMappingURL=gateway.service.spec.js.map