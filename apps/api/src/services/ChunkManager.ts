import { logger } from '../config/logger';
import { randomUUID } from 'crypto';

export interface ValidationChunk {
  chunkId: string;
  sliceIds: string[];
  slices: any[];
  index: number;
  totalChunks: number;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  result?: any;
  error?: string;
  startedAt?: number;
  completedAt?: number;
  modelUsed?: string;
}

export interface ChunkProgress {
  totalChunks: number;
  completedChunks: number;
  pendingChunks: number;
  processingChunks: number;
  failedChunks: number;
  totalSlices: number;
  processedSlices: number;
  percentComplete: number;
  estimatedTimeRemaining?: number;
  currentChunk?: ValidationChunk;
}

export class ChunkManager {
  private chunks: ValidationChunk[] = [];
  private activeChunks = new Set<string>();
  private maxConcurrentChunks: number;
  private functionsPerChunk: number;
  private progressCallbacks: Array<(progress: ChunkProgress) => void> = [];
  private completeCallbacks: Array<(chunks: ValidationChunk[]) => void> = [];
  private isProcessing = false;
  private startTime: number = 0;

  constructor(
    maxConcurrentChunks: number = 3,
    functionsPerChunk: number = 15
  ) {
    this.maxConcurrentChunks = maxConcurrentChunks;
    this.functionsPerChunk = functionsPerChunk;
  }

  /**
   * Breaks slices into chunks based on function count
   */
  createChunks(slices: any[]): ValidationChunk[] {
    this.startTime = Date.now();
    
    // Group slices by function if possible
    const groupedSlices = this.groupSlicesByFunction(slices);
    
    const chunks: ValidationChunk[] = [];
    let currentChunkSlices: any[] = [];
    let currentFunctionCount = 0;
    let chunkIndex = 0;

    for (const slice of groupedSlices) {
      const fnCount = this.countFunctionsInSlice(slice);
      
      // If adding this slice would exceed limit, create new chunk
      if (currentFunctionCount + fnCount > this.functionsPerChunk && currentChunkSlices.length > 0) {
        chunks.push({
          chunkId: `chunk_${chunkIndex}_${randomUUID()}`,
          sliceIds: currentChunkSlices.map(s => s.sliceId || s.id || `slice_${Math.random()}`),
          slices: currentChunkSlices,
          index: chunkIndex,
          totalChunks: 0, // Will update later
          status: 'pending'
        });
        
        chunkIndex++;
        currentChunkSlices = [];
        currentFunctionCount = 0;
      }
      
      currentChunkSlices.push(slice);
      currentFunctionCount += fnCount;
    }

    // Add remaining slices
    if (currentChunkSlices.length > 0) {
      chunks.push({
        chunkId: `chunk_${chunkIndex}_${Date.now()}`,
        sliceIds: currentChunkSlices.map(s => s.sliceId || s.id || `slice_${Math.random()}`),
        slices: currentChunkSlices,
        index: chunkIndex,
        totalChunks: 0,
        status: 'pending'
      });
    }

    // Update total chunk count
    chunks.forEach(chunk => chunk.totalChunks = chunks.length);
    
    this.chunks = chunks;
    
    logger.info(`Created ${chunks.length} chunks for ${slices.length} slices`, {
      functionsPerChunk: this.functionsPerChunk,
      totalFunctions: slices.length
    });

    return chunks;
  }

  /**
   * Groups slices by their enclosing function to keep related slices together
   */
  private groupSlicesByFunction(slices: any[]): any[] {
    const functionMap = new Map<string, any[]>();
    const ungrouped: any[] = [];

    for (const slice of slices) {
      const fnName = slice.context?.enclosingFunction?.name;
      if (fnName) {
        if (!functionMap.has(fnName)) {
          functionMap.set(fnName, []);
        }
        functionMap.get(fnName)!.push(slice);
      } else {
        ungrouped.push(slice);
      }
    }

    // Flatten: grouped by function first, then ungrouped
    const grouped: any[] = [];
    for (const [, fnSlices] of functionMap) {
      grouped.push(...fnSlices);
    }
    grouped.push(...ungrouped);

    return grouped;
  }

  /**
   * Counts functions in a slice (usually 1 per function-based slice)
   */
  private countFunctionsInSlice(slice: any): number {
    // If slice is centered on a function, count as 1
    if (slice.context?.enclosingFunction) {
      return 1;
    }
    // Otherwise estimate based on nodes
    const nodes = slice.graph?.nodes || [];
    const fnNodes = nodes.filter((n: any) => n.kind === 'function');
    return Math.max(1, fnNodes.length);
  }

  /**
   * Gets next pending chunk for processing
   */
  getNextPendingChunk(): ValidationChunk | null {
    const pendingChunk = this.chunks.find(
      chunk => chunk.status === 'pending' && !this.activeChunks.has(chunk.chunkId)
    );
    
    if (pendingChunk && this.activeChunks.size < this.maxConcurrentChunks) {
      this.activeChunks.add(pendingChunk.chunkId);
      pendingChunk.status = 'processing';
      pendingChunk.startedAt = Date.now();
      return pendingChunk;
    }
    
    return null;
  }

  /**
   * Marks a chunk as completed with results
   */
  completeChunk(chunkId: string, result: any, modelUsed: string): void {
    const chunk = this.chunks.find(c => c.chunkId === chunkId);
    if (chunk) {
      chunk.status = 'completed';
      chunk.result = result;
      chunk.completedAt = Date.now();
      chunk.modelUsed = modelUsed;
      this.activeChunks.delete(chunkId);
      
      this.notifyProgress();
      
      logger.info(`Chunk ${chunkId} completed`, {
        index: chunk.index,
        duration: chunk.completedAt - (chunk.startedAt || 0),
        model: modelUsed
      });
    }
  }

  /**
   * Marks a chunk as failed
   */
  failChunk(chunkId: string, error: string): void {
    const chunk = this.chunks.find(c => c.chunkId === chunkId);
    if (chunk) {
      chunk.status = 'failed';
      chunk.error = error;
      chunk.completedAt = Date.now();
      this.activeChunks.delete(chunkId);
      
      this.notifyProgress();
      
      logger.warn(`Chunk ${chunkId} failed`, {
        index: chunk.index,
        error
      });
    }
  }

  /**
   * Gets current progress status
   */
  getProgress(): ChunkProgress {
    const total = this.chunks.length;
    const completed = this.chunks.filter(c => c.status === 'completed').length;
    const pending = this.chunks.filter(c => c.status === 'pending').length;
    const processing = this.chunks.filter(c => c.status === 'processing').length;
    const failed = this.chunks.filter(c => c.status === 'failed').length;
    
    const totalSlices = this.chunks.reduce((sum, c) => sum + c.slices.length, 0);
    const processedSlices = this.chunks
      .filter(c => c.status === 'completed' || c.status === 'failed')
      .reduce((sum, c) => sum + c.slices.length, 0);

    const percentComplete = total > 0 ? Math.round((completed / total) * 100) : 0;

    let estimatedTimeRemaining: number | undefined;
    if (processing > 0 && completed > 0) {
      const elapsed = Date.now() - this.startTime;
      const avgTimePerChunk = elapsed / completed;
      const remainingChunks = pending + processing;
      estimatedTimeRemaining = Math.round(avgTimePerChunk * remainingChunks);
    }

    return {
      totalChunks: total,
      completedChunks: completed,
      pendingChunks: pending,
      processingChunks: processing,
      failedChunks: failed,
      totalSlices,
      processedSlices,
      percentComplete,
      estimatedTimeRemaining,
      currentChunk: this.chunks.find(c => c.status === 'processing')
    };
  }

  /**
   * Subscribe to progress updates
   */
  onProgress(callback: (progress: ChunkProgress) => void): () => void {
    this.progressCallbacks.push(callback);
    return () => {
      const index = this.progressCallbacks.indexOf(callback);
      if (index > -1) {
        this.progressCallbacks.splice(index, 1);
      }
    };
  }

  /**
   * Subscribe to completion
   */
  onComplete(callback: (chunks: ValidationChunk[]) => void): () => void {
    this.completeCallbacks.push(callback);
    return () => {
      const index = this.completeCallbacks.indexOf(callback);
      if (index > -1) {
        this.completeCallbacks.splice(index, 1);
      }
    };
  }

  /**
   * Notify all progress listeners
   */
  private notifyProgress(): void {
    const progress = this.getProgress();
    for (const callback of this.progressCallbacks) {
      try {
        callback(progress);
      } catch (err) {
        logger.error('Error in progress callback:', err);
      }
    }

    // Check if all chunks are done
    if (progress.totalChunks > 0 && progress.pendingChunks === 0 && progress.processingChunks === 0) {
      this.notifyComplete();
    }
  }

  /**
   * Notify completion listeners
   */
  private notifyComplete(): void {
    for (const callback of this.completeCallbacks) {
      try {
        callback(this.chunks);
      } catch (err) {
        logger.error('Error in complete callback:', err);
      }
    }
  }

  /**
   * Gets aggregated results from all completed chunks
   */
  getAggregatedResults(): any[] {
    const results: any[] = [];
    
    for (const chunk of this.chunks) {
      if (chunk.status === 'completed' && chunk.result) {
        if (Array.isArray(chunk.result.issues)) {
          // Add chunk metadata to each issue
          const issuesWithMetadata = chunk.result.issues.map((issue: any) => ({
            ...issue,
            _chunkId: chunk.chunkId,
            _modelUsed: chunk.modelUsed,
            _chunkIndex: chunk.index
          }));
          results.push(...issuesWithMetadata);
        } else if (chunk.result.issues) {
          results.push({
            ...chunk.result.issues,
            _chunkId: chunk.chunkId,
            _modelUsed: chunk.modelUsed,
            _chunkIndex: chunk.index
          });
        }
      }
    }

    return results;
  }

  /**
   * Checks if all chunks are processed
   */
  isComplete(): boolean {
    const progress = this.getProgress();
    return progress.totalChunks > 0 && 
           progress.pendingChunks === 0 && 
           progress.processingChunks === 0;
  }

  /**
   * Gets failed chunks for retry
   */
  getFailedChunks(): ValidationChunk[] {
    return this.chunks.filter(c => c.status === 'failed');
  }

  /**
   * Resets a failed chunk to pending for retry
   */
  retryChunk(chunkId: string): void {
    const chunk = this.chunks.find(c => c.chunkId === chunkId);
    if (chunk && chunk.status === 'failed') {
      chunk.status = 'pending';
      chunk.error = undefined;
      chunk.result = undefined;
      chunk.startedAt = undefined;
      chunk.completedAt = undefined;
      chunk.modelUsed = undefined;
    }
  }

  /**
   * Gets statistics about chunk processing
   */
  getStatistics(): {
    totalChunks: number;
    completedChunks: number;
    failedChunks: number;
    averageChunkTime: number;
    modelsUsed: string[];
  } {
    const completed = this.chunks.filter(c => c.status === 'completed');
    const failed = this.chunks.filter(c => c.status === 'failed');
    
    const totalTime = completed.reduce((sum, c) => {
      const duration = (c.completedAt || 0) - (c.startedAt || 0);
      return sum + duration;
    }, 0);
    
    const avgTime = completed.length > 0 ? totalTime / completed.length : 0;
    
    const models = new Set<string>();
    for (const chunk of completed) {
      if (chunk.modelUsed) {
        models.add(chunk.modelUsed);
      }
    }

    return {
      totalChunks: this.chunks.length,
      completedChunks: completed.length,
      failedChunks: failed.length,
      averageChunkTime: Math.round(avgTime),
      modelsUsed: Array.from(models)
    };
  }
}

export default ChunkManager;
