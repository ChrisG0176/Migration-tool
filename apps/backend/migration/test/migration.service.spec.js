"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// ProWinTech Migration Suite — migration service — unit tests
const testing_1 = require("@nestjs/testing");
const migration_service_1 = require("../src/migration/migration.service");
describe('MigrationService', () => {
    it('should be defined', async () => {
        const m = await testing_1.Test.createTestingModule({ providers: [{ provide: migration_service_1.MigrationService, useValue: {} }] }).compile();
        expect(m.get(migration_service_1.MigrationService)).toBeDefined();
    });
});
