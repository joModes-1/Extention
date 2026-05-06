import { Response } from 'express';
export interface StreamChunk {
    type: 'token' | 'status' | 'error' | 'complete';
    data: string;
    metadata?: {
        creditsUsed?: number;
        processingTime?: number;
    };
}
/**
 * Streaming Response Service
 * Returns AI response in chunks for better perceived speed
 */
export declare class StreamingService {
    /**
     * Setup SSE (Server-Sent Events) stream
     */
    static setupStream(res: Response): void;
    /**
     * Send a chunk through the stream
     * CRITICAL FIX #78: Handle client disconnects gracefully
     */
    static sendChunk(res: Response, chunk: StreamChunk): boolean;
    /**
     * Send initial "thinking" status
     */
    static sendThinkingStatus(res: Response): void;
    /**
     * Send token/response chunk
     */
    static sendToken(res: Response, token: string): boolean;
    /**
     * Send error
     * CRITICAL FIX #79: Handle errors gracefully on potentially closed connections
     */
    static sendError(res: Response, error: string): void;
    /**
     * Send completion with metadata
     * CRITICAL FIX #79: Handle errors gracefully on potentially closed connections
     */
    static sendComplete(res: Response, result: any, metadata?: StreamChunk['metadata']): void;
    /**
     * Stream AI response with simulated chunks
     * In production, this would stream actual AI API responses
     * MAJOR FIX #37/#38: Fix memory leak and race condition with proper cleanup
     */
    static streamAIResponse(res: Response, response: string, metadata?: StreamChunk['metadata'], chunkDelay?: number): Promise<void>;
    /**
     * Split text into chunks for streaming
     */
    private static splitIntoChunks;
    /**
     * Delay helper
     */
    private static delay;
}
//# sourceMappingURL=StreamingService.d.ts.map