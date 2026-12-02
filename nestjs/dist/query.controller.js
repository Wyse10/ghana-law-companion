"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.QueryController = exports.QueryDto = exports.ChatMessageDto = void 0;
const common_1 = require("@nestjs/common");
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const query_service_1 = require("./query.service");
class ChatMessageDto {
    role;
    content;
    citations;
}
exports.ChatMessageDto = ChatMessageDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1),
    (0, class_validator_1.MaxLength)(32),
    __metadata("design:type", String)
], ChatMessageDto.prototype, "role", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1),
    (0, class_validator_1.MaxLength)(50_000),
    __metadata("design:type", String)
], ChatMessageDto.prototype, "content", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.IsString)({ each: true }),
    __metadata("design:type", Array)
], ChatMessageDto.prototype, "citations", void 0);
class QueryDto {
    query;
    chapter;
    session_id;
    messages;
}
exports.QueryDto = QueryDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1),
    (0, class_validator_1.MaxLength)(10_000),
    __metadata("design:type", String)
], QueryDto.prototype, "query", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(20),
    __metadata("design:type", Object)
], QueryDto.prototype, "chapter", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(128),
    __metadata("design:type", Object)
], QueryDto.prototype, "session_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => ChatMessageDto),
    __metadata("design:type", Object)
], QueryDto.prototype, "messages", void 0);
let QueryController = class QueryController {
    queryService;
    constructor(queryService) {
        this.queryService = queryService;
    }
    query(request, cookie) {
        return this.queryService.forward(request, cookie);
    }
    listConversations(cookie) {
        return this.queryService.listConversations(cookie);
    }
    getSession(sessionId, cookie) {
        return this.queryService.getSession(sessionId, cookie);
    }
    clearSession(sessionId, cookie) {
        return this.queryService.clearSession(sessionId, cookie);
    }
};
exports.QueryController = QueryController;
__decorate([
    (0, common_1.Post)("query"),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Headers)("cookie")),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [QueryDto, String]),
    __metadata("design:returntype", void 0)
], QueryController.prototype, "query", null);
__decorate([
    (0, common_1.Get)("conversations"),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    __param(0, (0, common_1.Headers)("cookie")),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], QueryController.prototype, "listConversations", null);
__decorate([
    (0, common_1.Get)("session/:sessionId"),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    __param(0, (0, common_1.Param)("sessionId")),
    __param(1, (0, common_1.Headers)("cookie")),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], QueryController.prototype, "getSession", null);
__decorate([
    (0, common_1.Delete)("session/:sessionId"),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    __param(0, (0, common_1.Param)("sessionId")),
    __param(1, (0, common_1.Headers)("cookie")),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], QueryController.prototype, "clearSession", null);
exports.QueryController = QueryController = __decorate([
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [query_service_1.QueryService])
], QueryController);
