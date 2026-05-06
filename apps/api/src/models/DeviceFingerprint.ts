import mongoose, { Schema, Document } from 'mongoose';

export interface IDeviceFingerprint extends Document {
  userId: string;
  deviceId: string;  // Hashed fingerprint
  ipAddress: string;
  userAgent: string;
  createdAt: Date;
  lastSeen: Date;
  isBlocked: boolean;
  blockReason?: string;
}

const DeviceFingerprintSchema: Schema = new Schema({
  userId: { type: String, required: true, index: true },
  deviceId: { type: String, required: true, index: true },
  ipAddress: { type: String, required: true },
  userAgent: { type: String },
  isBlocked: { type: Boolean, default: false },
  blockReason: { type: String }
}, {
  timestamps: { createdAt: true, updatedAt: false }
});

// Compound index for unique device per user
DeviceFingerprintSchema.index({ userId: 1, deviceId: 1 }, { unique: true });
DeviceFingerprintSchema.index({ ipAddress: 1, createdAt: -1 });

export const DeviceFingerprint = mongoose.model<IDeviceFingerprint>('DeviceFingerprint', DeviceFingerprintSchema);
