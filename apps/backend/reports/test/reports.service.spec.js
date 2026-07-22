"use strict";
var __assign = (this && this.__assign) || function () {
    __assign = Object.assign || function(t) {
        for (var s, i = 1, n = arguments.length; i < n; i++) {
            s = arguments[i];
            for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p))
                t[p] = s[p];
        }
        return t;
    };
    return __assign.apply(this, arguments);
};
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __generator = (this && this.__generator) || function (thisArg, body) {
    var _ = { label: 0, sent: function() { if (t[0] & 1) throw t[1]; return t[1]; }, trys: [], ops: [] }, f, y, t, g = Object.create((typeof Iterator === "function" ? Iterator : Object).prototype);
    return g.next = verb(0), g["throw"] = verb(1), g["return"] = verb(2), typeof Symbol === "function" && (g[Symbol.iterator] = function() { return this; }), g;
    function verb(n) { return function (v) { return step([n, v]); }; }
    function step(op) {
        if (f) throw new TypeError("Generator is already executing.");
        while (g && (g = 0, op[0] && (_ = 0)), _) try {
            if (f = 1, y && (t = op[0] & 2 ? y["return"] : op[0] ? y["throw"] || ((t = y["return"]) && t.call(y), 0) : y.next) && !(t = t.call(y, op[1])).done) return t;
            if (y = 0, t) op = [op[0] & 2, t.value];
            switch (op[0]) {
                case 0: case 1: t = op; break;
                case 4: _.label++; return { value: op[1], done: false };
                case 5: _.label++; y = op[1]; op = [0]; continue;
                case 7: op = _.ops.pop(); _.trys.pop(); continue;
                default:
                    if (!(t = _.trys, t = t.length > 0 && t[t.length - 1]) && (op[0] === 6 || op[0] === 2)) { _ = 0; continue; }
                    if (op[0] === 3 && (!t || (op[1] > t[0] && op[1] < t[3]))) { _.label = op[1]; break; }
                    if (op[0] === 6 && _.label < t[1]) { _.label = t[1]; t = op; break; }
                    if (t && _.label < t[2]) { _.label = t[2]; _.ops.push(op); break; }
                    if (t[2]) _.ops.pop();
                    _.trys.pop(); continue;
            }
            op = body.call(thisArg, _);
        } catch (e) { op = [6, e]; y = 0; } finally { f = t = 0; }
        if (op[0] & 5) throw op[1]; return { value: op[0] ? op[1] : void 0, done: true };
    }
};
Object.defineProperty(exports, "__esModule", { value: true });
var testing_1 = require("@nestjs/testing");
var typeorm_1 = require("@nestjs/typeorm");
var common_1 = require("@nestjs/common");
var reports_service_1 = require("../src/reports/reports.service");
var report_entity_1 = require("../src/reports/entities/report.entity");
var mockReport = function () { return ({
    id: 'uuid-1',
    projectId: 'project-123',
    reportType: 'executive-summary',
    title: 'Test Report',
    content: '# Executive Summary\n\n...',
    exportUrl: null,
    format: 'markdown',
    metadata: {},
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
}); };
var createMockRepo = function () { return ({
    create: jest.fn(),
    save: jest.fn(),
    find: jest.fn(),
    findOneOrFail: jest.fn(),
    delete: jest.fn(),
}); };
describe('ReportsService', function () {
    var service;
    var repo;
    beforeEach(function () { return __awaiter(void 0, void 0, void 0, function () {
        var module;
        return __generator(this, function (_a) {
            switch (_a.label) {
                case 0: return [4 /*yield*/, testing_1.Test.createTestingModule({
                        providers: [
                            reports_service_1.ReportsService,
                            {
                                provide: (0, typeorm_1.getRepositoryToken)(report_entity_1.ReportEntity),
                                useValue: createMockRepo(),
                            },
                        ],
                    }).compile()];
                case 1:
                    module = _a.sent();
                    service = module.get(reports_service_1.ReportsService);
                    repo = module.get((0, typeorm_1.getRepositoryToken)(report_entity_1.ReportEntity));
                    return [2 /*return*/];
            }
        });
    }); });
    it('should be defined', function () {
        expect(service).toBeDefined();
    });
    describe('create()', function () {
        it('saves a report with provided content', function () { return __awaiter(void 0, void 0, void 0, function () {
            var dto, entity, result;
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0:
                        dto = {
                            projectId: 'project-123',
                            reportType: 'executive-summary',
                            title: 'My Report',
                            content: '# Custom content',
                            format: 'markdown',
                        };
                        entity = __assign(__assign({}, mockReport()), { content: dto.content });
                        repo.create.mockReturnValue(entity);
                        repo.save.mockResolvedValue(entity);
                        return [4 /*yield*/, service.create(dto)];
                    case 1:
                        result = _a.sent();
                        expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ content: '# Custom content' }));
                        expect(repo.save).toHaveBeenCalledWith(entity);
                        expect(result.content).toBe('# Custom content');
                        return [2 /*return*/];
                }
            });
        }); });
        it('generates stub content when content is omitted', function () { return __awaiter(void 0, void 0, void 0, function () {
            var dto, entity, createArg;
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0:
                        dto = {
                            projectId: 'project-123',
                            reportType: 'executive-summary',
                            title: 'Auto Report',
                        };
                        entity = mockReport();
                        repo.create.mockReturnValue(entity);
                        repo.save.mockResolvedValue(entity);
                        return [4 /*yield*/, service.create(dto)];
                    case 1:
                        _a.sent();
                        createArg = repo.create.mock.calls[0][0];
                        expect(createArg.content).toContain('Executive Summary');
                        return [2 /*return*/];
                }
            });
        }); });
        it('uses generic stub for unknown types', function () { return __awaiter(void 0, void 0, void 0, function () {
            var dto, entity, createArg;
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0:
                        dto = {
                            projectId: 'project-123',
                            reportType: 'wave-report',
                            title: 'Wave Report',
                        };
                        entity = __assign(__assign({}, mockReport()), { reportType: 'wave-report' });
                        repo.create.mockReturnValue(entity);
                        repo.save.mockResolvedValue(entity);
                        return [4 /*yield*/, service.create(dto)];
                    case 1:
                        _a.sent();
                        createArg = repo.create.mock.calls[0][0];
                        expect(createArg.content).toContain('wave-report');
                        return [2 /*return*/];
                }
            });
        }); });
        it('defaults format to markdown when omitted', function () { return __awaiter(void 0, void 0, void 0, function () {
            var dto, entity, createArg;
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0:
                        dto = {
                            projectId: 'project-123',
                            reportType: 'handoff',
                            title: 'Handoff',
                        };
                        entity = mockReport();
                        repo.create.mockReturnValue(entity);
                        repo.save.mockResolvedValue(entity);
                        return [4 /*yield*/, service.create(dto)];
                    case 1:
                        _a.sent();
                        createArg = repo.create.mock.calls[0][0];
                        expect(createArg.format).toBe('markdown');
                        return [2 /*return*/];
                }
            });
        }); });
    });
    describe('findAll()', function () {
        it('returns reports for a project', function () { return __awaiter(void 0, void 0, void 0, function () {
            var reports, result;
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0:
                        reports = [mockReport()];
                        repo.find.mockResolvedValue(reports);
                        return [4 /*yield*/, service.findAll('project-123')];
                    case 1:
                        result = _a.sent();
                        expect(repo.find).toHaveBeenCalledWith(expect.objectContaining({ where: { projectId: 'project-123' } }));
                        expect(result).toEqual(reports);
                        return [2 /*return*/];
                }
            });
        }); });
        it('filters by type when provided', function () { return __awaiter(void 0, void 0, void 0, function () {
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0:
                        repo.find.mockResolvedValue([]);
                        return [4 /*yield*/, service.findAll('project-123', 'risk-assessment')];
                    case 1:
                        _a.sent();
                        expect(repo.find).toHaveBeenCalledWith(expect.objectContaining({
                            where: { projectId: 'project-123', reportType: 'risk-assessment' },
                        }));
                        return [2 /*return*/];
                }
            });
        }); });
    });
    describe('findOne()', function () {
        it('returns a report by id', function () { return __awaiter(void 0, void 0, void 0, function () {
            var entity, result;
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0:
                        entity = mockReport();
                        repo.findOneOrFail.mockResolvedValue(entity);
                        return [4 /*yield*/, service.findOne('uuid-1')];
                    case 1:
                        result = _a.sent();
                        expect(result).toEqual(entity);
                        return [2 /*return*/];
                }
            });
        }); });
        it('throws NotFoundException when not found', function () { return __awaiter(void 0, void 0, void 0, function () {
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0:
                        repo.findOneOrFail.mockRejectedValue(new Error('Entity not found'));
                        return [4 /*yield*/, expect(service.findOne('bad-id')).rejects.toThrow(common_1.NotFoundException)];
                    case 1:
                        _a.sent();
                        return [2 /*return*/];
                }
            });
        }); });
    });
    describe('remove()', function () {
        it('deletes a report by id', function () { return __awaiter(void 0, void 0, void 0, function () {
            var entity;
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0:
                        entity = mockReport();
                        repo.findOneOrFail.mockResolvedValue(entity);
                        repo.delete.mockResolvedValue({ affected: 1 });
                        return [4 /*yield*/, service.remove('uuid-1')];
                    case 1:
                        _a.sent();
                        expect(repo.delete).toHaveBeenCalledWith('uuid-1');
                        return [2 /*return*/];
                }
            });
        }); });
        it('throws NotFoundException when report does not exist', function () { return __awaiter(void 0, void 0, void 0, function () {
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0:
                        repo.findOneOrFail.mockRejectedValue(new Error('not found'));
                        return [4 /*yield*/, expect(service.remove('ghost-id')).rejects.toThrow(common_1.NotFoundException)];
                    case 1:
                        _a.sent();
                        return [2 /*return*/];
                }
            });
        }); });
    });
    describe('getExport()', function () {
        it('returns export data', function () { return __awaiter(void 0, void 0, void 0, function () {
            var entity, result;
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0:
                        entity = __assign(__assign({}, mockReport()), { exportUrl: 'https://cdn.example.com/r/uuid-1.md' });
                        repo.findOneOrFail.mockResolvedValue(entity);
                        return [4 /*yield*/, service.getExport('uuid-1')];
                    case 1:
                        result = _a.sent();
                        expect(result).toEqual({
                            format: entity.format,
                            content: entity.content,
                            exportUrl: entity.exportUrl,
                            title: entity.title,
                        });
                        return [2 /*return*/];
                }
            });
        }); });
    });
});
//# sourceMappingURL=reports.service.spec.js.map