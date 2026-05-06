import mongoose, { Document } from 'mongoose';
export interface IDeviceFingerprint extends Document {
    userId: string;
    deviceId: string;
    ipAddress: string;
    userAgent: string;
    createdAt: Date;
    lastSeen: Date;
    isBlocked: boolean;
    blockReason?: string;
}
export declare const DeviceFingerprint: mongoose.Model<IDeviceFingerprint, {}, {}, {}, mongoose.Document<unknown, {}, IDeviceFingerprint, {}, {}> & IDeviceFingerprint & Required<{
    _id: unknown;
}> & {
    __v: number;
}, any>;
//# sourceMappingURL=DeviceFingerprint.d.ts.map