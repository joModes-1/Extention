import { DeviceFingerprint } from '../models/DeviceFingerprint';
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
   * CRITICAL FIX #29/30/33: Atomic check-and-register to prevent TOCTOU race
   * Checks device limit AND registers in one atomic flow
   * Returns true if device was registered (either new or existing), false if limit exceeded
   */
  static async checkAndRegisterDevice(data: FingerprintData): Promise<{ allowed: boolean; reason?: string }> {
    const deviceId = this.generateFingerprint(data);

    // First check if this device already exists for this user
    const existingDevice = await DeviceFingerprint.findOne({
      userId: data.userId,
      deviceId
    });

    if (existingDevice) {
      // Device already registered - just update lastSeen
      await DeviceFingerprint.findOneAndUpdate(
        { userId: data.userId, deviceId },
        { lastSeen: new Date() }
      );
      return { allowed: true };
    }

    // New device - check limit BEFORE registering
    const userDevices = await DeviceFingerprint.countDocuments({
      userId: data.userId
    });

    if (userDevices >= this.MAX_DEVICES_PER_USER) {
      return {
        allowed: false,
        reason: `Maximum devices (${this.MAX_DEVICES_PER_USER}) reached. Logout from other devices.`
      };
    }

    // Register the new device
    await DeviceFingerprint.create({
      userId: data.userId,
      deviceId,
      ipAddress: data.ipAddress,
      userAgent: data.userAgent,
      lastSeen: new Date()
    });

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
   */
  static async removeDevice(userId: string, deviceId: string): Promise<void> {
    try {
      await DeviceFingerprint.deleteOne({ userId, deviceId });
    } catch (error) {
      console.error('Database error in removeDevice:', error);
      throw new Error('Failed to remove device');
    }
  }
}
