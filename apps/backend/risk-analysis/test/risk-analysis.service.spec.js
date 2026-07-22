"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// ProWinTech Migration Suite — risk-analysis service — unit tests
const testing_1 = require("@nestjs/testing");
const typeorm_1 = require("@nestjs/typeorm");
const config_1 = require("@nestjs/config");
const risk_analysis_service_1 = require("../src/risk-analysis/risk-analysis.service");
const risk_assessment_entity_1 = require("../src/risk-analysis/entities/risk-assessment.entity");
const mockRepo = {
    create: jest.fn((v) => v),
    save: jest.fn((v) => Promise.resolve({ ...v, id: 'risk-1', createdAt: new Date() })),
    find: jest.fn(() => Promise.resolve([])),
    findOne: jest.fn(() => Promise.resolve(null)),
};
const mockConfig = {
    get: jest.fn((key) => {
        if (key === 'PWT_MS_AI_PROVIDER')
            return 'claude';
        if (key === 'PWT_MS_AI_API_KEY')
            return 'test-key';
        return undefined;
    }),
};
describe('RiskAnalysisService', () => {
    let service;
    beforeEach(async () => {
        const module = await testing_1.Test.createTestingModule({
            providers: [
                risk_analysis_service_1.RiskAnalysisService,
                { provide: (0, typeorm_1.getRepositoryToken)(risk_assessment_entity_1.RiskAssessmentEntity), useValue: mockRepo },
                { provide: config_1.ConfigService, useValue: mockConfig },
            ],
        }).compile();
        service = module.get(risk_analysis_service_1.RiskAnalysisService);
        jest.clearAllMocks();
    });
    it('should be defined', () => {
        expect(service).toBeDefined();
    });
    describe('scoreToLevel — private method accessed via cast', () => {
        it('maps 0-39 to low', () => {
            const svc = service;
            expect(svc.scoreToLevel(0)).toBe('low');
            expect(svc.scoreToLevel(39)).toBe('low');
        });
        it('maps 40-59 to medium', () => {
            const svc = service;
            expect(svc.scoreToLevel(40)).toBe('medium');
            expect(svc.scoreToLevel(59)).toBe('medium');
        });
        it('maps 60-79 to high', () => {
            const svc = service;
            expect(svc.scoreToLevel(60)).toBe('high');
            expect(svc.scoreToLevel(79)).toBe('high');
        });
        it('maps 80+ to critical', () => {
            const svc = service;
            expect(svc.scoreToLevel(80)).toBe('critical');
            expect(svc.scoreToLevel(100)).toBe('critical');
        });
    });
    describe('extractScoreFromMarkdown — private method', () => {
        it('extracts explicit score from markdown', () => {
            const svc = service;
            const md = '## Risk Assessment\nOverall Risk Score: 72\nSome details...';
            expect(svc.extractScoreFromMarkdown(md)).toBe(72);
        });
        it('falls back to keyword matching when no explicit score', () => {
            const svc = service;
            expect(svc.extractScoreFromMarkdown('This migration has CRITICAL risks')).toBe(85);
            expect(svc.extractScoreFromMarkdown('This migration has HIGH complexity')).toBe(70);
            expect(svc.extractScoreFromMarkdown('MEDIUM risk profile overall')).toBe(50);
            expect(svc.extractScoreFromMarkdown('Low impact migration')).toBe(25);
        });
        it('caps score at 100', () => {
            const svc = service;
            const md = 'Risk Score: 999\n';
            expect(svc.extractScoreFromMarkdown(md)).toBe(100);
        });
    });
    describe('getLatest', () => {
        it('returns null when no assessment found', async () => {
            mockRepo.findOne.mockResolvedValueOnce(null);
            const result = await service.getLatest('proj-1');
            expect(result).toBeNull();
        });
        it('returns latest assessment', async () => {
            const assessment = { id: 'risk-1', migrationProjectId: 'proj-1', overallScore: 65 };
            mockRepo.findOne.mockResolvedValueOnce(assessment);
            const result = await service.getLatest('proj-1');
            expect(result).toBe(assessment);
        });
    });
});
