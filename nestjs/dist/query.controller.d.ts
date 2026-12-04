import { QueryRequest, QueryService } from "./query.service";
import { AuthenticatedRequest } from "./auth/auth.guard";
import { AuthService } from "./auth/auth.service";
export declare class QueryDto implements QueryRequest {
    query: string;
    chapter?: string | null;
    session_id?: string | null;
}
export declare class QueryController {
    private readonly queryService;
    private readonly authService;
    constructor(queryService: QueryService, authService: AuthService);
    query(request: QueryDto, authenticatedRequest: AuthenticatedRequest): Promise<unknown>;
    clearSession(sessionId: string, authenticatedRequest: AuthenticatedRequest): Promise<unknown>;
}
