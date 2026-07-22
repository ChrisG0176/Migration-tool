"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// ProWinTech Migration Suite — topology service — unit tests
const testing_1 = require("@nestjs/testing");
const topology_service_1 = require("../src/topology/topology.service");
describe('TopologyService', () => {
    it('should be defined', async () => {
        const m = await testing_1.Test.createTestingModule({ providers: [{ provide: topology_service_1.TopologyService, useValue: {} }] }).compile();
        expect(m.get(topology_service_1.TopologyService)).toBeDefined();
    });
});
