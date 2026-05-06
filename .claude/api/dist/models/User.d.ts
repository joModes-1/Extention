import { Document } from 'mongoose';
import { User as IUser } from '@ai-validator/shared/types';
interface UserDocument extends Document, Omit<IUser, 'id'> {
    name?: string;
    password: string;
    comparePassword(candidatePassword: string): Promise<boolean>;
}
export declare const User: import("mongoose").Model<UserDocument, {}, {}, {}, Document<unknown, {}, UserDocument, {}, {}> & UserDocument & Required<{
    _id: unknown;
}> & {
    __v: number;
}, any>;
export {};
//# sourceMappingURL=User.d.ts.map