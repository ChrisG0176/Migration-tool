"use strict";
// ProWinTech Migration Suite — PlanningService unit tests
// Covers: generateRecommendation (all 8 types + unknown throws), getRecommendations
// (with/without type filter), getLatestRecommendation, createPlan, getPlans
// Target: >80% branch coverage of planning.service.ts
Object.defineProperty(exports, "__esModule", { value: true });
const testing_1 = require("@nestjs/testing");
const typeorm_1 = require("@nestjs/typeorm");
const config_1 = require("@nestjs/config");
const planning_service_1 = require("../src/planning/planning.service");
const migration_plan_entity_1 = require("../src/planning/entities/migration-plan.entity");
const ai_recommendation_entity_1 = require("../src/planning/entities/ai-recommendation.entity");
const ai_adapters_1 = require("@pwt-ms/ai-adapters");
// ---------------------------------------------------------------------------
// Module-level mock — replaces the real AiAdapterFactory across all tests
// ---------------------------------------------------------------------------
jest.mock('@pwt-ms/ai-adapters', () => ({
    AiAdapterFactory: {
        create: jest.fn(),
    },
}));
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function makeAiOutput(overrides = {}) {
    return {
        title: 'Test Title',
        contentMd: '## Test Content',
        provider: 'claude',
        promptTokens: 100,
        completionTokens: 200,
        modelUsed: 'claude-3-5-sonnet',
        generatedAt: new Date('2026-06-27T00:00:00Z'),
        ...overrides,
    };
}
function makeSavedRecommendation(overrides = {}) {
    return {
        id: 'rec-uuid-1',
        migrationProjectId: 'proj-1',
        type: 'migration-summary',
        title: 'Test Title',
        contentMd: '## Test Content',
        provider: 'claude',
        promptTokens: 100,
        completionTokens: 200,
        modelUsed: 'claude-3-5-sonnet',
        generatedAt: new Date('2026-06-27T00:00:00Z'),
        metadata: {},
        createdAt: new Date('2026-06-27T00:00:00Z'),
        ...overrides,
    };
}
function makeSavedPlan(overrides = {}) {
    return {
        id: 'plan-uuid-1',
        migrationProjectId: 'proj-1',
        sourceServerId: 'server-1',
        targetType: 'hyperv',
        targetSpec: {},
        rolesToMigrate: [],
        applicationsToMigrate: [],
        estimatedDurationMinutes: 60,
        storageRequiredGb: 100,
        networkMapping: [],
        validationChecks: [],
        rollbackPlan: [],
        status: 'pending',
        createdAt: new Date('2026-06-27T00:00:00Z'),
        updatedAt: new Date('2026-06-27T00:00:00Z'),
        ...overrides,
    };
}
// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------
describe('PlanningService', () => {
    let service;
    // Repository mocks
    const planRepoMock = {
        create: jest.fn(),
        save: jest.fn(),
        find: jest.fn(),
        findOne: jest.fn(),
    };
    const aiRepoMock = {
        create: jest.fn(),
        save: jest.fn(),
        find: jest.fn(),
        findOne: jest.fn(),
    };
    // ConfigService mock
    const configServiceMock = {
        get: jest.fn((key) => {
            const map = {
                PWT_MS_AI_PROVIDER: 'claude',
                PWT_MS_AI_API_KEY: 'test-api-key',
                PWT_MS_AI_MODEL: 'claude-3-5-sonnet',
            };
            return map[key];
        }),
    };
    // Shared AI adapter mock — each method returns a standard output
    let adapterMock;
    beforeEach(async () => {
        adapterMock = {
            generateMigrationSummary: jest.fn().mockResolvedValue(makeAiOutput({ title: 'Migration Summary' })),
            generateInfrastructureSummary: jest.fn().mockResolvedValue(makeAiOutput({ title: 'Infrastructure Summary' })),
            generateMigrationRunbook: jest.fn().mockResolvedValue(makeAiOutput({ title: 'Migration Runbook' })),
            generateRollbackPlan: jest.fn().mockResolvedValue(makeAiOutput({ title: 'Rollback Plan' })),
            generateValidationChecklist: jest.fn().mockResolvedValue(makeAiOutput({ title: 'Validation Checklist' })),
            generatePostMigrationTasks: jest.fn().mockResolvedValue(makeAiOutput({ title: 'Post Migration Tasks' })),
            generateExecutiveSummary: jest.fn().mockResolvedValue(makeAiOutput({ title: 'Executive Summary' })),
            generateTechnicalSummary: jest.fn().mockResolvedValue(makeAiOutput({ title: 'Technical Summary' })),
        };
        ai_adapters_1.AiAdapterFactory.create.mockReturnValue(adapterMock);
        const module = await testing_1.Test.createTestingModule({
            providers: [
                planning_service_1.PlanningService,
                { provide: (0, typeorm_1.getRepositoryToken)(migration_plan_entity_1.MigrationPlanEntity), useValue: planRepoMock },
                { provide: (0, typeorm_1.getRepositoryToken)(ai_recommendation_entity_1.AiRecommendationEntity), useValue: aiRepoMock },
                { provide: config_1.ConfigService, useValue: configServiceMock },
            ],
        }).compile();
        service = module.get(planning_service_1.PlanningService);
        // Reset all mock call history between tests
        jest.clearAllMocks();
        // Re-wire the adapter mock after clearAllMocks (which resets mock implementations)
        ai_adapters_1.AiAdapterFactory.create.mockReturnValue(adapterMock);
        adapterMock.generateMigrationSummary.mockResolvedValue(makeAiOutput({ title: 'Migration Summary' }));
        adapterMock.generateInfrastructureSummary.mockResolvedValue(makeAiOutput({ title: 'Infrastructure Summary' }));
        adapterMock.generateMigrationRunbook.mockResolvedValue(makeAiOutput({ title: 'Migration Runbook' }));
        adapterMock.generateRollbackPlan.mockResolvedValue(makeAiOutput({ title: 'Rollback Plan' }));
        adapterMock.generateValidationChecklist.mockResolvedValue(makeAiOutput({ title: 'Validation Checklist' }));
        adapterMock.generatePostMigrationTasks.mockResolvedValue(makeAiOutput({ title: 'Post Migration Tasks' }));
        adapterMock.generateExecutiveSummary.mockResolvedValue(makeAiOutput({ title: 'Executive Summary' }));
        adapterMock.generateTechnicalSummary.mockResolvedValue(makeAiOutput({ title: 'Technical Summary' }));
    });
    // -------------------------------------------------------------------------
    // Service instantiation
    // -------------------------------------------------------------------------
    it('should be defined', () => {
        expect(service).toBeDefined();
    });
    // -------------------------------------------------------------------------
    // AiAdapterFactory.create — called inside getAdapter()
    // -------------------------------------------------------------------------
    describe('getAdapter (via generateRecommendation)', () => {
        it('calls AiAdapterFactory.create with values from ConfigService', async () => {
            const savedRec = makeSavedRecommendation({ type: 'migration-summary' });
            aiRepoMock.create.mockReturnValue(savedRec);
            aiRepoMock.save.mockResolvedValue(savedRec);
            configServiceMock.get.mockImplementation((key) => {
                const map = {
                    PWT_MS_AI_PROVIDER: 'openai',
                    PWT_MS_AI_API_KEY: 'sk-test',
                    PWT_MS_AI_MODEL: 'gpt-4o',
                };
                return map[key];
            });
            await service.generateRecommendation('proj-1', 'migration-summary', {});
            expect(ai_adapters_1.AiAdapterFactory.create).toHaveBeenCalledWith({
                provider: 'openai',
                apiKey: 'sk-test',
                model: 'gpt-4o',
            });
        });
        it('falls back to "claude" provider when PWT_MS_AI_PROVIDER is not set', async () => {
            const savedRec = makeSavedRecommendation({ type: 'migration-summary' });
            aiRepoMock.create.mockReturnValue(savedRec);
            aiRepoMock.save.mockResolvedValue(savedRec);
            configServiceMock.get.mockReturnValue(undefined);
            await service.generateRecommendation('proj-1', 'migration-summary', {});
            expect(ai_adapters_1.AiAdapterFactory.create).toHaveBeenCalledWith(expect.objectContaining({ provider: 'claude' }));
        });
    });
    // -------------------------------------------------------------------------
    // generateRecommendation
    // -------------------------------------------------------------------------
    describe('generateRecommendation', () => {
        async function runType(type, adapterMethod, titleOverride) {
            const aiOutput = makeAiOutput({ title: titleOverride });
            adapterMock[adapterMethod].mockResolvedValue(aiOutput);
            const createdEntity = makeSavedRecommendation({ type: type, title: titleOverride });
            aiRepoMock.create.mockReturnValue(createdEntity);
            aiRepoMock.save.mockResolvedValue(createdEntity);
            const params = { migrationProjectId: 'proj-1' };
            const result = await service.generateRecommendation('proj-1', type, params);
            expect(adapterMock[adapterMethod]).toHaveBeenCalledWith(params);
            expect(aiRepoMock.create).toHaveBeenCalledWith(expect.objectContaining({
                migrationProjectId: 'proj-1',
                type,
                title: aiOutput.title,
                contentMd: aiOutput.contentMd,
                provider: aiOutput.provider,
                promptTokens: aiOutput.promptTokens,
                completionTokens: aiOutput.completionTokens,
                modelUsed: aiOutput.modelUsed,
                generatedAt: aiOutput.generatedAt,
                metadata: {},
            }));
            expect(aiRepoMock.save).toHaveBeenCalledWith(createdEntity);
            expect(result).toEqual(createdEntity);
        }
        it('handles type "migration-summary"', async () => {
            await runType('migration-summary', 'generateMigrationSummary', 'Migration Summary');
        });
        it('handles type "infrastructure-summary"', async () => {
            await runType('infrastructure-summary', 'generateInfrastructureSummary', 'Infrastructure Summary');
        });
        it('handles type "migration-runbook"', async () => {
            await runType('migration-runbook', 'generateMigrationRunbook', 'Migration Runbook');
        });
        it('handles type "rollback-plan"', async () => {
            await runType('rollback-plan', 'generateRollbackPlan', 'Rollback Plan');
        });
        it('handles type "validation-checklist"', async () => {
            await runType('validation-checklist', 'generateValidationChecklist', 'Validation Checklist');
        });
        it('handles type "post-migration-tasks"', async () => {
            await runType('post-migration-tasks', 'generatePostMigrationTasks', 'Post Migration Tasks');
        });
        it('handles type "executive-summary"', async () => {
            await runType('executive-summary', 'generateExecutiveSummary', 'Executive Summary');
        });
        it('handles type "technical-summary"', async () => {
            await runType('technical-summary', 'generateTechnicalSummary', 'Technical Summary');
        });
        it('throws an error for an unknown type', async () => {
            await expect(service.generateRecommendation('proj-1', 'unknown-type', {})).rejects.toThrow('Unknown generation type: unknown-type');
            // Adapter methods and repo must NOT be called for unknown type
            expect(aiRepoMock.create).not.toHaveBeenCalled();
            expect(aiRepoMock.save).not.toHaveBeenCalled();
        });
        it('propagates adapter errors', async () => {
            adapterMock.generateMigrationSummary.mockRejectedValue(new Error('AI provider unavailable'));
            await expect(service.generateRecommendation('proj-1', 'migration-summary', {})).rejects.toThrow('AI provider unavailable');
            expect(aiRepoMock.save).not.toHaveBeenCalled();
        });
        it('propagates repository save errors', async () => {
            const aiOutput = makeAiOutput();
            adapterMock.generateMigrationSummary.mockResolvedValue(aiOutput);
            aiRepoMock.create.mockReturnValue(makeSavedRecommendation());
            aiRepoMock.save.mockRejectedValue(new Error('DB write failed'));
            await expect(service.generateRecommendation('proj-1', 'migration-summary', {})).rejects.toThrow('DB write failed');
        });
    });
    // -------------------------------------------------------------------------
    // getRecommendations
    // -------------------------------------------------------------------------
    describe('getRecommendations', () => {
        it('returns all recommendations for a project when type is omitted', async () => {
            const recs = [
                makeSavedRecommendation({ id: 'rec-1', type: 'migration-summary' }),
                makeSavedRecommendation({ id: 'rec-2', type: 'migration-runbook' }),
            ];
            aiRepoMock.find.mockResolvedValue(recs);
            const result = await service.getRecommendations('proj-1');
            expect(aiRepoMock.find).toHaveBeenCalledWith({
                where: { migrationProjectId: 'proj-1' },
                order: { createdAt: 'DESC' },
            });
            expect(result).toEqual(recs);
        });
        it('filters by type when type is supplied', async () => {
            const recs = [makeSavedRecommendation({ id: 'rec-1', type: 'migration-runbook' })];
            aiRepoMock.find.mockResolvedValue(recs);
            const result = await service.getRecommendations('proj-1', 'migration-runbook');
            expect(aiRepoMock.find).toHaveBeenCalledWith({
                where: { migrationProjectId: 'proj-1', type: 'migration-runbook' },
                order: { createdAt: 'DESC' },
            });
            expect(result).toEqual(recs);
        });
        it('returns an empty array when no recommendations exist', async () => {
            aiRepoMock.find.mockResolvedValue([]);
            const result = await service.getRecommendations('proj-no-recs');
            expect(result).toEqual([]);
        });
        it('does NOT include type in where clause when type is an empty string', async () => {
            aiRepoMock.find.mockResolvedValue([]);
            // empty string is falsy — should be treated the same as omitted
            await service.getRecommendations('proj-1', '');
            expect(aiRepoMock.find).toHaveBeenCalledWith({
                where: { migrationProjectId: 'proj-1' },
                order: { createdAt: 'DESC' },
            });
        });
    });
    // -------------------------------------------------------------------------
    // getLatestRecommendation
    // -------------------------------------------------------------------------
    describe('getLatestRecommendation', () => {
        it('returns the most recent recommendation of the specified type', async () => {
            const rec = makeSavedRecommendation({ type: 'migration-summary' });
            aiRepoMock.findOne.mockResolvedValue(rec);
            const result = await service.getLatestRecommendation('proj-1', 'migration-summary');
            expect(aiRepoMock.findOne).toHaveBeenCalledWith({
                where: { migrationProjectId: 'proj-1', type: 'migration-summary' },
                order: { createdAt: 'DESC' },
            });
            expect(result).toEqual(rec);
        });
        it('returns null when no recommendation of that type exists', async () => {
            aiRepoMock.findOne.mockResolvedValue(null);
            const result = await service.getLatestRecommendation('proj-1', 'technical-summary');
            expect(result).toBeNull();
        });
        it('returns null for a non-existent project', async () => {
            aiRepoMock.findOne.mockResolvedValue(null);
            const result = await service.getLatestRecommendation('proj-does-not-exist', 'migration-summary');
            expect(result).toBeNull();
            expect(aiRepoMock.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ migrationProjectId: 'proj-does-not-exist' }) }));
        });
    });
    // -------------------------------------------------------------------------
    // createPlan
    // -------------------------------------------------------------------------
    describe('createPlan', () => {
        it('creates a plan with status forced to "pending"', async () => {
            const input = {
                migrationProjectId: 'proj-1',
                sourceServerId: 'server-42',
                targetType: 'hyperv',
            };
            const createdPlan = makeSavedPlan({ ...input });
            const savedPlan = makeSavedPlan({ ...input, id: 'plan-uuid-saved' });
            planRepoMock.create.mockReturnValue(createdPlan);
            planRepoMock.save.mockResolvedValue(savedPlan);
            const result = await service.createPlan(input);
            expect(planRepoMock.create).toHaveBeenCalledWith({ ...input, status: 'pending' });
            expect(planRepoMock.save).toHaveBeenCalledWith(createdPlan);
            expect(result).toEqual(savedPlan);
        });
        it('overrides any supplied status with "pending"', async () => {
            const input = {
                migrationProjectId: 'proj-1',
                sourceServerId: 'server-1',
                status: 'completed',
            };
            const createdPlan = makeSavedPlan({ status: 'pending' });
            planRepoMock.create.mockReturnValue(createdPlan);
            planRepoMock.save.mockResolvedValue(createdPlan);
            await service.createPlan(input);
            // status in create call must be "pending" regardless of input
            expect(planRepoMock.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending' }));
        });
        it('propagates repository save errors', async () => {
            planRepoMock.create.mockReturnValue(makeSavedPlan());
            planRepoMock.save.mockRejectedValue(new Error('Unique constraint violation'));
            await expect(service.createPlan({ migrationProjectId: 'proj-1', sourceServerId: 'server-1' })).rejects.toThrow('Unique constraint violation');
        });
        it('creates a plan with minimal required fields', async () => {
            const input = {
                migrationProjectId: 'proj-minimal',
                sourceServerId: 'server-min',
            };
            const created = makeSavedPlan(input);
            planRepoMock.create.mockReturnValue(created);
            planRepoMock.save.mockResolvedValue(created);
            const result = await service.createPlan(input);
            expect(result.migrationProjectId).toBe('proj-minimal');
            expect(result.status).toBe('pending');
        });
    });
    // -------------------------------------------------------------------------
    // getPlans
    // -------------------------------------------------------------------------
    describe('getPlans', () => {
        it('returns all plans for a project ordered by createdAt DESC', async () => {
            const plans = [
                makeSavedPlan({ id: 'plan-2', createdAt: new Date('2026-06-27T12:00:00Z') }),
                makeSavedPlan({ id: 'plan-1', createdAt: new Date('2026-06-26T12:00:00Z') }),
            ];
            planRepoMock.find.mockResolvedValue(plans);
            const result = await service.getPlans('proj-1');
            expect(planRepoMock.find).toHaveBeenCalledWith({
                where: { migrationProjectId: 'proj-1' },
                order: { createdAt: 'DESC' },
            });
            expect(result).toEqual(plans);
            expect(result[0].id).toBe('plan-2');
        });
        it('returns an empty array when the project has no plans', async () => {
            planRepoMock.find.mockResolvedValue([]);
            const result = await service.getPlans('proj-empty');
            expect(result).toEqual([]);
            expect(planRepoMock.find).toHaveBeenCalledWith({
                where: { migrationProjectId: 'proj-empty' },
                order: { createdAt: 'DESC' },
            });
        });
        it('scopes the query to the correct migrationProjectId', async () => {
            planRepoMock.find.mockResolvedValue([]);
            await service.getPlans('proj-scoped-id');
            expect(planRepoMock.find).toHaveBeenCalledWith(expect.objectContaining({
                where: expect.objectContaining({ migrationProjectId: 'proj-scoped-id' }),
            }));
        });
    });
});
