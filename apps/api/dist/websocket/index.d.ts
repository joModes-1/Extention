import { Server as SocketServer } from 'socket.io';
export declare function setupSocketHandlers(io: SocketServer): void;
export declare function emitToUser(io: SocketServer, userId: string, event: string, data: any): void;
export declare function emitToJob(io: SocketServer, jobId: string, event: string, data: any): void;
//# sourceMappingURL=index.d.ts.map