import { Document } from 'mongoose';
export type ModelProviderType = 'openai' | 'anthropic' | 'google' | 'azure' | 'openrouter' | 'custom';
export interface ModelProviderDocument extends Document {
    userId: string;
    provider: ModelProviderType;
    name: string;
    apiKey: string;
    defaultModel?: string;
    baseUrl?: string;
    createdAt: Date;
    updatedAt: Date;
}
export declare const ModelProvider: import("mongoose").Model<ModelProviderDocument, {}, {}, {}, Document<unknown, {}, ModelProviderDocument, {}, {}> & ModelProviderDocument & Required<{
    _id: unknown;
}> & {
    __v: number;
}, any>;
//# sourceMappingURL=ModelProvider.d.ts.map