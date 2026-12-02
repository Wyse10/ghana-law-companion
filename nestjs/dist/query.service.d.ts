export interface QueryMessage {
    role: string;
    content: string;
    citations?: string[];
}
export interface QueryRequest {
    query: string;
    chapter?: string | null;
    session_id?: string | null;
    messages?: QueryMessage[] | null;
}
export declare class QueryService {
    private get fastApiUrl();
    private get apiKey();
    forward(request: QueryRequest, cookie?: string): Promise<unknown>;
    listConversations(cookie?: string): Promise<unknown>;
    getSession(sessionId: string, cookie?: string): Promise<unknown>;
    clearSession(sessionId: string, cookie?: string): Promise<unknown>;
}
