import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from "class-validator";
import { QueryRequest, QueryService } from "./query.service";
import {
  AuthenticatedRequest,
  SessionGuard,
} from "./auth/auth.guard";
import { AuthService } from "./auth/auth.service";

export class QueryDto implements QueryRequest {
  @IsString()
  @MinLength(1)
  @MaxLength(10_000)
  query!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  chapter?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  session_id?: string | null;
}

@Controller()
@UseGuards(SessionGuard)
export class QueryController {
  constructor(
    private readonly queryService: QueryService,
    private readonly authService: AuthService,
  ) {}

  @Post("query")
  @HttpCode(HttpStatus.OK)
  async query(
    @Body() request: QueryDto,
    @Req() authenticatedRequest: AuthenticatedRequest,
  ) {
    await this.authService.assertConversationOwner(
      authenticatedRequest.user.id,
      request.session_id,
    );
    const result = await this.queryService.forward(request);
    if (
      result &&
      typeof result === "object" &&
      "session_id" in result &&
      typeof result.session_id === "string"
    ) {
      await this.authService.claimConversation(
        authenticatedRequest.user.id,
        result.session_id,
      );
    }
    return result;
  }

  @Delete("session/:sessionId")
  @HttpCode(HttpStatus.OK)
  async clearSession(
    @Param("sessionId") sessionId: string,
    @Req() authenticatedRequest: AuthenticatedRequest,
  ) {
    await this.authService.assertConversationOwner(
      authenticatedRequest.user.id,
      sessionId,
    );
    return this.queryService.clearSession(sessionId);
  }
}
