"use strict";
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
var cloud_migration_service_1 = require("../src/cloud-migration/cloud-migration.service");
var cloud_migration_entity_1 = require("../src/cloud-migration/entities/cloud-migration.entity");
describe('CloudMigrationService', function () {
    var service;
    var repository;
    var mockEntity = {
        id: 'test-uuid-1234',
        projectId: 'proj-abc',
        status: 'planned',
        cloudProvider: 'aws',
        migrationStrategy: 'lift-and-shift',
        resourceGroups: [],
        estimatedMonthlyCost: 500,
        notes: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        startedAt: null,
        completedAt: null,
    };
    beforeEach(function () { return __awaiter(void 0, void 0, void 0, function () {
        var mockRepository, module;
        return __generator(this, function (_a) {
            switch (_a.label) {
                case 0:
                    mockRepository = {
                        create: jest.fn().mockReturnValue(mockEntity),
                        save: jest.fn().mockResolvedValue(mockEntity),
                        find: jest.fn().mockResolvedValue([mockEntity]),
                        findOne: jest.fn().mockResolvedValue(mockEntity),
                    };
                    return [4 /*yield*/, testing_1.Test.createTestingModule({
                            providers: [
                                cloud_migration_service_1.CloudMigrationService,
                                {
                                    provide: (0, typeorm_1.getRepositoryToken)(cloud_migration_entity_1.CloudMigrationEntity),
                                    useValue: mockRepository,
                                },
                            ],
                        }).compile()];
                case 1:
                    module = _a.sent();
                    service = module.get(cloud_migration_service_1.CloudMigrationService);
                    repository = module.get((0, typeorm_1.getRepositoryToken)(cloud_migration_entity_1.CloudMigrationEntity));
                    return [2 /*return*/];
            }
        });
    }); });
    it('should be defined', function () {
        expect(service).toBeDefined();
    });
    describe('create()', function () {
        it('should call repository.save() and return the saved entity', function () { return __awaiter(void 0, void 0, void 0, function () {
            var dto, result;
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0:
                        dto = {
                            projectId: 'proj-abc',
                            cloudProvider: 'aws',
                            migrationStrategy: 'lift-and-shift',
                            resourceGroups: [],
                            estimatedMonthlyCost: 500,
                        };
                        return [4 /*yield*/, service.create(dto)];
                    case 1:
                        result = _a.sent();
                        expect(repository.create).toHaveBeenCalledWith(dto);
                        expect(repository.save).toHaveBeenCalledWith(mockEntity);
                        expect(result).toEqual(mockEntity);
                        return [2 /*return*/];
                }
            });
        }); });
    });
    describe('findAll()', function () {
        it('should return an array of migration plans for a project', function () { return __awaiter(void 0, void 0, void 0, function () {
            var result;
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0: return [4 /*yield*/, service.findAll('proj-abc')];
                    case 1:
                        result = _a.sent();
                        expect(repository.find).toHaveBeenCalledWith({
                            where: { projectId: 'proj-abc' },
                            order: { createdAt: 'DESC' },
                        });
                        expect(result).toEqual([mockEntity]);
                        return [2 /*return*/];
                }
            });
        }); });
    });
    describe('findOne()', function () {
        it('should return a migration plan by id', function () { return __awaiter(void 0, void 0, void 0, function () {
            var result;
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0: return [4 /*yield*/, service.findOne('test-uuid-1234')];
                    case 1:
                        result = _a.sent();
                        expect(repository.findOne).toHaveBeenCalledWith({
                            where: { id: 'test-uuid-1234' },
                        });
                        expect(result).toEqual(mockEntity);
                        return [2 /*return*/];
                }
            });
        }); });
        it('should throw NotFoundException when plan does not exist', function () { return __awaiter(void 0, void 0, void 0, function () {
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0:
                        repository.findOne.mockResolvedValueOnce(null);
                        return [4 /*yield*/, expect(service.findOne('nonexistent-id')).rejects.toThrow('Migration plan nonexistent-id not found')];
                    case 1:
                        _a.sent();
                        return [2 /*return*/];
                }
            });
        }); });
    });
    describe('getCostEstimate()', function () {
        it('should return a cost estimate breakdown for a migration plan', function () { return __awaiter(void 0, void 0, void 0, function () {
            var result;
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0: return [4 /*yield*/, service.getCostEstimate('test-uuid-1234')];
                    case 1:
                        result = _a.sent();
                        expect(result.provider).toBe('aws');
                        expect(result.strategy).toBe('lift-and-shift');
                        expect(result.estimatedMonthlyCost).toBe(500);
                        expect(result.breakdown).toHaveLength(3);
                        expect(result.breakdown[0]).toEqual({ service: 'Compute', monthlyCost: 300 });
                        expect(result.breakdown[1]).toEqual({ service: 'Storage', monthlyCost: 125 });
                        expect(result.breakdown[2]).toEqual({ service: 'Networking', monthlyCost: 75 });
                        expect(result.currency).toBe('USD');
                        return [2 /*return*/];
                }
            });
        }); });
    });
});
//# sourceMappingURL=cloud-migration.service.spec.js.map