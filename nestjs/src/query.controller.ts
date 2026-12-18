import {
  BadGatewayException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  IsIn,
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
import {
  AuthService,
  ConversationMessage,
} from "./auth/auth.service";

export class QueryDto implements QueryRequest {
  @IsString()
  @MinLength(1)
  @MaxLength(10_000)
  query!: string;

  @IsOptional()
  @IsIn(["constitution", "statute"])
  document_type?: "constitution" | "statute" | null;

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
    const conversation = request.session_id
      ? await this.authService.getConversation(
          authenticatedRequest.user.id,
          request.session_id,
        )
      : undefined;
    const messages = conversation?.context_history.length
      ? conversation.context_history
      : conversation?.messages.slice(-20);
    const result = await this.queryService.forward({
      ...request,
      messages,
      summary: conversation?.summary,
    });
    if (!isQueryResponse(result)) {
      throw new BadGatewayException("The query service returned an invalid response.");
    }
    await this.authService.saveConversation(
      authenticatedRequest.user.id,
      result.session_id,
      request.query,
      result.answer.answer,
      result.answer.citations,
      result.history,
      result.summary,
    );
    return result;
  }

  @Get("sessions")
  listSessions(@Req() authenticatedRequest: AuthenticatedRequest) {
    return this.authService.listConversations(authenticatedRequest.user.id);
  }

  @Get("sessions/:sessionId")
  getSession(
    @Param("sessionId") sessionId: string,
    @Req() authenticatedRequest: AuthenticatedRequest,
  ) {
    return this.authService.getConversation(
      authenticatedRequest.user.id,
      sessionId,
    );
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
    await this.queryService.clearSession(sessionId);
    await this.authService.deleteConversation(
      authenticatedRequest.user.id,
      sessionId,
    );
    return { message: "Conversation deleted." };
  }
}

function isQueryResponse(
  value: unknown,
): value is {
  session_id: string;
  summary: string;
  history: ConversationMessage[];
  answer: { answer: string; citations: string[] };
} {
  if (!value || typeof value !== "object") return false;
  const response = value as Record<string, unknown>;
  if (
    typeof response.session_id !== "string" ||
    typeof response.summary !== "string" ||
    !Array.isArray(response.history) ||
    !response.history.every(isConversationMessage) ||
    !response.answer ||
    typeof response.answer !== "object"
  ) {
    return false;
  }
  const answer = response.answer as Record<string, unknown>;
  return (
    typeof answer.answer === "string" &&
    Array.isArray(answer.citations) &&
    answer.citations.every((citation) => typeof citation === "string")
  );
}

function isConversationMessage(value: unknown): value is ConversationMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as Record<string, unknown>;
  return (
    (message.role === "user" || message.role === "assistant") &&
    typeof message.content === "string" &&
    Array.isArray(message.citations) &&
    message.citations.every((citation) => typeof citation === "string") &&
    typeof message.timestamp === "number"
  );
}
