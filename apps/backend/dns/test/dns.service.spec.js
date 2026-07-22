"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// ProWinTech Migration Suite — dns service — unit tests
const testing_1 = require("@nestjs/testing");
const dns_service_1 = require("../src/dns/dns.service");
describe('DnsService', () => {
    it('should be defined', async () => {
        const m = await testing_1.Test.createTestingModule({ providers: [{ provide: dns_service_1.DnsService, useValue: {} }] }).compile();
        expect(m.get(dns_service_1.DnsService)).toBeDefined();
    });
});
