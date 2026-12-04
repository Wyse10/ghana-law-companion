import { QueryRequest, QueryService } from "./query.service";
import { AuthenticatedRequest } from "./auth/auth.guard";
import { AuthService, ConversationMessage } from "./auth/auth.service";
export declare class QueryDto implements QueryRequest {
    query: string;
    chapter?: string | null;
    session_id?: string | null;
}
export declare class QueryController {
    private readonly queryService;
    private readonly authService;
    constructor(queryService: QueryService, authService: AuthService);
    query(request: QueryDto, authenticatedRequest: AuthenticatedRequest): Promise<{
        session_id: string;
        summary: string;
        history: ConversationMessage[];
        answer: {
            answer: string;
            citations: string[];
        };
    }>;
    listSessions(authenticatedRequest: AuthenticatedRequest): Promise<import("./auth/auth.service").UserConversation[]>;
    getSession(sessionId: string, authenticatedRequest: AuthenticatedRequest): Promise<{
        session_id: string;
        title: string;
        summary: string;
        messages: ConversationMessage[];
        context_history: ConversationMessage[];
    }>;
    clearSession(sessionId: string, authenticatedRequest: AuthenticatedRequest): Promise<{
        message: string;
    }>;
}
