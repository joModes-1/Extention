export interface Config {
    env: 'development' | 'staging' | 'production';
    port: number;
    api: {
        baseUrl: string;
        version: string;
        corsOrigins: string[];
    };
    auth: {
        jwtSecret: string;
        jwtExpiry: string;
        refreshExpiry: string;
    };
    database: {
        mongoUri: string;
        dbName: string;
    };
    redis?: {
        host: string;
        port: number;
        password?: string;
        db?: number;
    };
    queue: {
        concurrency: number;
        maxJobs: number;
        retryAttempts: number;
    };
    ai: {
        openai?: {
            apiKey: string;
            model: string;
            maxTokens: number;
            temperature: number;
        };
        anthropic?: {
            apiKey: string;
            model: string;
        };
        gemini?: {
            apiKey: string;
            model: string;
        };
        groq?: {
            apiKey: string;
            model: string;
            maxTokens: number;
            temperature: number;
        };
    };
    rateLimits: {
        free: {
            rpm: number;
            burst: number;
        };
        pro: {
            rpm: number;
            burst: number;
        };
        team: {
            rpm: number;
            burst: number;
        };
        enterprise: {
            rpm: number;
            burst: number;
        };
    };
    cache: {
        ttl: {
            default: number;
            security: number;
            ai: number;
        };
    };
    features: {
        aiValidation: boolean;
        batchValidation: boolean;
        realtimeUpdates: boolean;
        selfHosting: boolean;
    };
}
//# sourceMappingURL=config.d.ts.map