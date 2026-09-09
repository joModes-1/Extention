import { DeviceFingerprint } from '../models/DeviceFingerprint';
import { DeviceCount } from '../models/DeviceCount';
import crypto from 'crypto';

export interface FingerprintData {
  userId: string;
  ipAddress: string;
  userAgent: string;
  extensionId?: string;
}

export interface AbuseCheckResult {
  allowed: boolean;
  reason?: string;
  deviceId?: string;
}

export class AbuseProtectionService {
  private static readonly MAX_DEVICES_PER_USER = 5;
  private static readonly BLOCK_MULTIPLE_FREE_ACCOUNTS = true;

  /**
   * Generate device fingerprint hash
   * CRITICAL FIX #28: Include userId to prevent cross-user contamination
   * Without userId, same device blocks all users sharing IP/agent/extId
   */
  static generateFingerprint(data: FingerprintData): string {
    // Combine multiple factors for fingerprint INCLUDING userId
    // CRITICAL: userId prevents two different users from generating same deviceId
    const fingerprintString = `${data.userId}:${data.ipAddress}:${data.userAgent}:${data.extensionId || 'unknown'}`;
    return crypto.createHash('sha256').update(fingerprintString).digest('hex').substring(0, 32);
  }

  /**
   * Check for abuse patterns
   * MAJOR FIX #20: Add try-catch for all DB operations to prevent crashes
   */
  static async checkAbuse(data: FingerprintData): Promise<AbuseCheckResult> {
    const deviceId = this.generateFingerprint(data);

    try {
      // Check if this device is already blocked
      const existingDevice = await DeviceFingerprint.findOne({
        deviceId,
        isBlocked: true
      });

      if (existingDevice) {
        return {
          allowed: false,
          reason: 'Device blocked: ' + existingDevice.blockReason,
          deviceId
        };
      }

      // Check if this IP has multiple accounts (potential abuse)
      if (this.BLOCK_MULTIPLE_FREE_ACCOUNTS) {
        const ipAccounts = await DeviceFingerprint.distinct('userId', {
          ipAddress: data.ipAddress,
          createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } // Last 24h
        });

        if (ipAccounts.length > 3 && !ipAccounts.includes(data.userId)) {
          // More than 3 different accounts from same IP in 24h
          return {
            allowed: false,
            reason: 'Multiple accounts detected from this IP. Please contact support.',
            deviceId
          };
        }
      }

      // Check device limit per user
      const userDevices = await DeviceFingerprint.countDocuments({
        userId: data.userId
      });

      if (userDevices >= this.MAX_DEVICES_PER_USER) {
        return {
          allowed: false,
          reason: `Maximum devices (${this.MAX_DEVICES_PER_USER}) reached. Logout from other devices.`,
          deviceId
        };
      }

      return { allowed: true, deviceId };
    } catch (error) {
      console.error('Database error in checkAbuse:', error);
      // Graceful degradation: allow request on DB error to prevent blocking legitimate users
      return { allowed: true, deviceId };
    }
  }

  /**
   * Register a new device fingerprint
   * MAJOR FIX #20: Add error handling for DB operations
   */
  static async registerDevice(data: FingerprintData): Promise<void> {
    const deviceId = this.generateFingerprint(data);

    try {
      await DeviceFingerprint.findOneAndUpdate(
        { userId: data.userId, deviceId },
        {
          userId: data.userId,
          deviceId,
          ipAddress: data.ipAddress,
          userAgent: data.userAgent,
          lastSeen: new Date()
        },
        { upsert: true, new: true }
      );
    } catch (error) {
      console.error('Database error in registerDevice:', error);
      throw new Error('Failed to register device');
    }
  }

  /**
   * Make sure a DeviceCount document exists for this user before we try to gate on it.
   * Seeded from the REAL current DeviceFingerprint count (not 0) so existing users who
   * already had devices registered before this counter existed aren't suddenly granted
   * a free extra slot. Uses a pure-equality upsert (no range condition in the filter),
   * which MongoDB can upsert safely; if two requests race to create it for the first
   * time, one wins and the other's E11000 just means the document is already there.
   */
  private static async ensureDeviceCounter(userId: string): Promise<void> {
    const exists = await DeviceCount.exists({ userId });
    if (exists) return;

    const currentCount = await DeviceFingerprint.countDocuments({ userId });
    try {
      await DeviceCount.updateOne(
        { userId },
        { $setOnInsert: { userId, count: currentCount } },
        { upsert: true }
      );
    } catch (error: any) {
      if (error?.code !== 11000) throw error;
      // Lost the race to create it — someone else's insert already succeeded, which is fine.
    }
  }

  /**
   * Atomic check-and-register to prevent TOCTOU race.
   *
   * The previous version of this method (see TASK-019 / R-04 / SEC-P1-03) replaced the
   * separate checkAbuse()+registerDevice() calls with this single method, but the method's
   * own body still did findOne() -> countDocuments() -> create() as three independent
   * operations. Two concurrent requests for two DIFFERENT new devices on the same user
   * could each read "4 of 5 used", both pass the check, and both create — landing the user
   * on 6+ devices. Fixing the call site alone never closed that window.
   *
   * This version closes it with a transaction-free atomic counter: reserve a slot with a
   * single findOneAndUpdate({ count: { $lt: MAX } }, { $inc: { count: 1 } }) — one
   * document-level operation MongoDB executes atomically without needing a multi-document
   * transaction — and only create the DeviceFingerprint after the reservation succeeds. If
   * anything after that point fails (including discovering, via a duplicate-key error, that
   * another request already created this exact device), the reservation is given back so the
   * counter never drifts out of sync with what's actually in the database.
   */
  static async checkAndRegisterDevice(data: FingerprintData): Promise<{ allowed: boolean; reason?: string }> {
    const deviceId = this.generateFingerprint(data);

    // Existing device: no slot to reserve, just bump lastSeen.
    const existingDevice = await DeviceFingerprint.findOne({
      userId: data.userId,
      deviceId
    });

    if (existingDevice) {
      await DeviceFingerprint.findOneAndUpdate(
        { userId: data.userId, deviceId },
        { lastSeen: new Date() }
      );
      return { allowed: true };
    }

    // New device: atomically claim one of the MAX_DEVICES_PER_USER slots BEFORE creating
    // anything. This single update is the fix — the $lt check and the $inc happen as one
    // server-side operation, so two concurrent "new device" requests cannot both observe
    // room for a slot and both take it.
    await this.ensureDeviceCounter(data.userId);
    const reserved = await DeviceCount.findOneAndUpdate(
      { userId: data.userId, count: { $lt: this.MAX_DEVICES_PER_USER } },
      { $inc: { count: 1 } },
      { new: true }
    );

    if (!reserved) {
      return {
        allowed: false,
        reason: `Maximum devices (${this.MAX_DEVICES_PER_USER}) reached. Logout from other devices.`
      };
    }

    try {
      await DeviceFingerprint.create({
        userId: data.userId,
        deviceId,
        ipAddress: data.ipAddress,
        userAgent: data.userAgent,
        lastSeen: new Date()
      });
    } catch (error: any) {
      // Give the slot back — either this failed outright, or (E11000) another request
      // registered this exact same device in the tiny window between our findOne() above
      // and this create(), in which case it isn't actually a new device and shouldn't
      // have consumed a slot.
      await DeviceCount.updateOne(
        { userId: data.userId, count: { $gt: 0 } },
        { $inc: { count: -1 } }
      ).catch(() => { /* best-effort compensation; do not mask the original error */ });

      if (error?.code === 11000) {
        return { allowed: true };
      }
      throw error;
    }

    return { allowed: true };
  }

  /**
   * Block a device
   * MAJOR FIX #20: Add error handling for DB operations
   */
  static async blockDevice(deviceId: string, reason: string): Promise<void> {
    try {
      await DeviceFingerprint.updateMany(
        { deviceId },
        { isBlocked: true, blockReason: reason }
      );
    } catch (error) {
      console.error('Database error in blockDevice:', error);
      throw new Error('Failed to block device');
    }
  }

  /**
   * Get user's devices
   * MAJOR FIX #20: Add error handling for DB operations
   */
  static async getUserDevices(userId: string) {
    try {
      return await DeviceFingerprint.find({ userId }).sort({ lastSeen: -1 });
    } catch (error) {
      console.error('Database error in getUserDevices:', error);
      return []; // Return empty array on error
    }
  }

  /**
   * Remove device for user
   * MAJOR FIX #20: Add error handling for DB operations
   *
   * Also decrements the DeviceCount slot counter used by checkAndRegisterDevice(), so
   * removing a device actually frees up a slot instead of the cap only ever ratcheting
   * upward. Only decrements when a document was actually deleted, and never below 0.
   */
  static async removeDevice(userId: string, deviceId: string): Promise<void> {
    try {
      const result = await DeviceFingerprint.deleteOne({ userId, deviceId });
      if (result.deletedCount > 0) {
        await DeviceCount.updateOne(
          { userId, count: { $gt: 0 } },
          { $inc: { count: -1 } }
        );
      }
    } catch (error) {
      console.error('Database error in removeDevice:', error);
      throw new Error('Failed to remove device');
    }
  }
}
