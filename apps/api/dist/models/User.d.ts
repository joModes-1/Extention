import { Document } from 'mongoose';
import { User as IUser } from '@ai-validator/shared/types';
interface ApiKeyHash {
    hash: string;
    createdAt: Date;
    lastUsedAt: Date | null;
    revokedAt?: Date;
    expiresAt?: Date;
    name?: string;
}
interface UserDocument extends Document, Omit<IUser, 'id'> {
    name?: string;
    password: string;
    status: 'active' | 'disabled' | 'deleted';
    apiKeyHashes: ApiKeyHash[];
    emailVerified: boolean;
    emailVerificationCode: string | null;
    emailVerificationExpiry: Date | null;
    registeredMachineId: string | null;
    comparePassword(candidatePassword: string): Promise<boolean>;
}
export declare const User: import("mongoose").Model<UserDocument, {}, {}, {}, Document<unknown, {}, UserDocument, {}, {}> & UserDocument & Required<{
    _id: unknown;
}> & {
    __v: number;
}, any>;
export {};
//# sourceMappingURL=User.d.ts.map