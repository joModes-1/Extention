import { Queue, Worker, QueueEvents } from 'bullmq';
export declare let validationQueue: Queue;
export declare let validationWorker: Worker;
export declare let queueEvents: QueueEvents;
export declare function initializeQueue(): Promise<void>;
export declare function closeQueue(): Promise<void>;
export declare function getQueueStatus(): Promise<{
    waiting: number;
    active: number;
    completed: number;
    failed: number;
}>;
//# sourceMappingURL=queue.d.ts.map