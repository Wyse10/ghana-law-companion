import { QueryMessage, QueryRequest, QueryService } from "./query.service";
export declare class ChatMessageDto implements QueryMessage {
    role: string;
    content: string;
    citations?: string[];
}
export declare class QueryDto implements QueryRequest {
    query: string;
    chapter?: string | null;
    session_id?: string | null;
    messages?: ChatMessageDto[] | null;
}
export declare class QueryController {
    private readonly queryService;
    constructor(queryService: QueryService);
    query(request: QueryDto, cookie?: string): Promise<unknown>;
    listConversations(cookie?: string): Promise<unknown>;
    getSession(sessionId: string, cookie?: string): Promise<unknown>;
    clearSession(sessionId: string, cookie?: string): Promise<unknown>;
}
