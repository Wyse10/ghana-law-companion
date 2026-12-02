import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from "@nestjs/common";
import { Type } from "class-transformer";
import {
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from "class-validator";
import { QueryMessage, QueryRequest, QueryService } from "./query.service";

export class ChatMessageDto implements QueryMessage {
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  role!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50_000)
  content!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  citations?: string[];
}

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

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChatMessageDto)
  messages?: ChatMessageDto[] | null;
}

@Controller()
export class QueryController {
  constructor(private readonly queryService: QueryService) {}

  @Post("query")
  @HttpCode(HttpStatus.OK)
  query(@Body() request: QueryDto, @Headers("cookie") cookie?: string) {
    return this.queryService.forward(request, cookie);
  }

  @Get("conversations")
  @HttpCode(HttpStatus.OK)
  listConversations(@Headers("cookie") cookie?: string) {
    return this.queryService.listConversations(cookie);
  }

  @Get("session/:sessionId")
  @HttpCode(HttpStatus.OK)
  getSession(
    @Param("sessionId") sessionId: string,
    @Headers("cookie") cookie?: string,
  ) {
    return this.queryService.getSession(sessionId, cookie);
  }

  @Delete("session/:sessionId")
  @HttpCode(HttpStatus.OK)
  clearSession(
    @Param("sessionId") sessionId: string,
    @Headers("cookie") cookie?: string,
  ) {
    return this.queryService.clearSession(sessionId, cookie);
  }
}
