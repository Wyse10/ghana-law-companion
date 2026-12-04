export interface QueryRequest {
    query: string;
    chapter?: string | null;
    session_id?: string | null;
    summary?: string | null;
    messages?: {
        role: "user" | "assistant";
        content: string;
        citations: string[];
        timestamp: number;
    }[];
}
export declare class QueryService {
    private get fastApiUrl();
    private get apiKey();
    forward(request: QueryRequest): Promise<unknown>;
    clearSession(sessionId: string): Promise<unknown>;
}
