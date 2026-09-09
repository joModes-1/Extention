import mongoose, { Schema, Document } from 'mongoose';

/**
 * Per-user device counter used to make the MAX_DEVICES_PER_USER check in
 * AbuseProtectionService.checkAndRegisterDevice() genuinely atomic.
 *
 * This is a separate tiny collection (rather than a field on User or a count
 * derived from DeviceFingerprint at read time) specifically so the cap check
 * can be a single `findOneAndUpdate({ count: { $lt: MAX } }, { $inc: { count: 1 } })`
 * — one atomic document-level operation the server can run without a
 * multi-document transaction. See TASK-019 / the checkAndRegisterDevice TOCTOU fix.
 */
export interface IDeviceCount extends Document {
  userId: string;
  count: number;
}

const DeviceCountSchema: Schema = new Schema({
  userId: { type: String, required: true, unique: true, index: true, ref: 'User' },
  count: { type: Number, required: true, default: 0 }
});

export const DeviceCount = mongoose.model<IDeviceCount>('DeviceCount', DeviceCountSchema);
