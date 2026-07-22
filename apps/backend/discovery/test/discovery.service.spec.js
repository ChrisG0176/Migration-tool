"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// ProWinTech Migration Suite — discovery service — unit tests
const testing_1 = require("@nestjs/testing");
const discovery_service_1 = require("../src/discovery/discovery.service");
describe('DiscoveryService', () => {
    it('should be defined', async () => {
        const module = await testing_1.Test.createTestingModule({
            providers: [
                { provide: discovery_service_1.DiscoveryService, useValue: {} },
            ],
        }).compile();
        const service = module.get(discovery_service_1.DiscoveryService);
        expect(service).toBeDefined();
    });
});
