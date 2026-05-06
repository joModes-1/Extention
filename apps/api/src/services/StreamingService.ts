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
export class StreamingService {
  /**
   * Setup SSE (Server-Sent Events) stream
   */
  static setupStream(res: Response): void {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // Disable nginx buffering
  }

  /**
   * Send a chunk through the stream
   * CRITICAL FIX #78: Handle client disconnects gracefully
   */
  static sendChunk(res: Response, chunk: StreamChunk): boolean {
    const data = `data: ${JSON.stringify(chunk)}\n\n`;
    try {
      return res.write(data);
    } catch (err) {
      // Client disconnected - return false to signal backpressure/error
      return false;
    }
  }

  /**
   * Send initial "thinking" status
   */
  static sendThinkingStatus(res: Response): void {
    this.sendChunk(res, {
      type: 'status',
      data: 'Analyzing code...'
    });
  }

  /**
   * Send token/response chunk
   */
  static sendToken(res: Response, token: string): boolean {
    return this.sendChunk(res, {
      type: 'token',
      data: token
    });
  }

  /**
   * Send error
   * CRITICAL FIX #79: Handle errors gracefully on potentially closed connections
   */
  static sendError(res: Response, error: string): void {
    try {
      this.sendChunk(res, {
        type: 'error',
        data: error
      });
      res.end();
    } catch (err) {
      // Connection already closed, ignore
    }
  }

  /**
   * Send completion with metadata
   * CRITICAL FIX #79: Handle errors gracefully on potentially closed connections
   */
  static sendComplete(
    res: Response,
    result: any,
    metadata?: StreamChunk['metadata']
  ): void {
    try {
      this.sendChunk(res, {
        type: 'complete',
        data: JSON.stringify(result),
        metadata
      });
      res.end();
    } catch (err) {
      // Connection already closed, ignore
    }
  }

  /**
   * Stream AI response with simulated chunks
   * In production, this would stream actual AI API responses
   * MAJOR FIX #37/#38: Fix memory leak and race condition with proper cleanup
   */
  static async streamAIResponse(
    res: Response,
    response: string,
    metadata?: StreamChunk['metadata'],
    chunkDelay: number = 50 // ms between chunks
  ): Promise<void> {
    // MAJOR FIX #37: Use AbortController for proper cleanup
    const abortController = new AbortController();
    let isConnected = true;
    
    const onClose = () => {
      isConnected = false;
      abortController.abort();
    };
    
    // Register close listener
    res.on('close', onClose);

    this.setupStream(res);
    this.sendThinkingStatus(res);

    try {
      // Simulate streaming by breaking response into chunks
      const chunks = this.splitIntoChunks(response, 10); // 10 chars per chunk

      for (const chunk of chunks) {
        // MAJOR FIX #38: Check both flag and AbortController signal
        if (!isConnected || abortController.signal.aborted) break;
        
        const success = this.sendToken(res, chunk);
        if (!success) break; // Backpressure or error, stop streaming
        
        await this.delay(chunkDelay);
      }

      if (isConnected && !abortController.signal.aborted) {
        this.sendComplete(res, { fullResponse: response }, metadata);
      }
    } finally {
      // MAJOR FIX #37: Always remove listener to prevent memory leak
      res.removeListener('close', onClose);
    }
  }

  /**
   * Split text into chunks for streaming
   */
  private static splitIntoChunks(text: string, chunkSize: number): string[] {
    const chunks: string[] = [];
    for (let i = 0; i < text.length; i += chunkSize) {
      chunks.push(text.slice(i, i + chunkSize));
    }
    return chunks;
  }

  /**
   * Delay helper
   */
  private static delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}
