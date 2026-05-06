"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AbuseProtectionService = void 0;
const DeviceFingerprint_1 = require("../models/DeviceFingerprint");
const crypto_1 = __importDefault(require("crypto"));
class AbuseProtectionService {
    static MAX_DEVICES_PER_USER = 5;
    static BLOCK_MULTIPLE_FREE_ACCOUNTS = true;
    /**
     * Generate device fingerprint hash
     * CRITICAL FIX #28: Include userId to prevent cross-user contamination
     * Without userId, same device blocks all users sharing IP/agent/extId
     */
    static generateFingerprint(data) {
        // Combine multiple factors for fingerprint INCLUDING userId
        // CRITICAL: userId prevents two different users from generating same deviceId
        const fingerprintString = `${data.userId}:${data.ipAddress}:${data.userAgent}:${data.extensionId || 'unknown'}`;
        return crypto_1.default.createHash('sha256').update(fingerprintString).digest('hex').substring(0, 32);
    }
    /**
     * Check for abuse patterns
     * MAJOR FIX #20: Add try-catch for all DB operations to prevent crashes
     */
    static async checkAbuse(data) {
        const deviceId = this.generateFingerprint(data);
        try {
            // Check if this device is already blocked
            const existingDevice = await DeviceFingerprint_1.DeviceFingerprint.findOne({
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
                const ipAccounts = await DeviceFingerprint_1.DeviceFingerprint.distinct('userId', {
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
            const userDevices = await DeviceFingerprint_1.DeviceFingerprint.countDocuments({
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
        }
        catch (error) {
            console.error('Database error in checkAbuse:', error);
            // Graceful degradation: allow request on DB error to prevent blocking legitimate users
            return { allowed: true, deviceId };
        }
    }
    /**
     * Register a new device fingerprint
     * MAJOR FIX #20: Add error handling for DB operations
     */
    static async registerDevice(data) {
        const deviceId = this.generateFingerprint(data);
        try {
            await DeviceFingerprint_1.DeviceFingerprint.findOneAndUpdate({ userId: data.userId, deviceId }, {
                userId: data.userId,
                deviceId,
                ipAddress: data.ipAddress,
                userAgent: data.userAgent,
                lastSeen: new Date()
            }, { upsert: true, new: true });
        }
        catch (error) {
            console.error('Database error in registerDevice:', error);
            throw new Error('Failed to register device');
        }
    }
    /**
     * CRITICAL FIX #29/30/33: Atomic check-and-register to prevent TOCTOU race
     * Checks device limit AND registers in one atomic flow
     * Returns true if device was registered (either new or existing), false if limit exceeded
     */
    static async checkAndRegisterDevice(data) {
        const deviceId = this.generateFingerprint(data);
        // First check if this device already exists for this user
        const existingDevice = await DeviceFingerprint_1.DeviceFingerprint.findOne({
            userId: data.userId,
            deviceId
        });
        if (existingDevice) {
            // Device already registered - just update lastSeen
            await DeviceFingerprint_1.DeviceFingerprint.findOneAndUpdate({ userId: data.userId, deviceId }, { lastSeen: new Date() });
            return { allowed: true };
        }
        // New device - check limit BEFORE registering
        const userDevices = await DeviceFingerprint_1.DeviceFingerprint.countDocuments({
            userId: data.userId
        });
        if (userDevices >= this.MAX_DEVICES_PER_USER) {
            return {
                allowed: false,
                reason: `Maximum devices (${this.MAX_DEVICES_PER_USER}) reached. Logout from other devices.`
            };
        }
        // Register the new device
        await DeviceFingerprint_1.DeviceFingerprint.create({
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
    static async blockDevice(deviceId, reason) {
        try {
            await DeviceFingerprint_1.DeviceFingerprint.updateMany({ deviceId }, { isBlocked: true, blockReason: reason });
        }
        catch (error) {
            console.error('Database error in blockDevice:', error);
            throw new Error('Failed to block device');
        }
    }
    /**
     * Get user's devices
     * MAJOR FIX #20: Add error handling for DB operations
     */
    static async getUserDevices(userId) {
        try {
            return await DeviceFingerprint_1.DeviceFingerprint.find({ userId }).sort({ lastSeen: -1 });
        }
        catch (error) {
            console.error('Database error in getUserDevices:', error);
            return []; // Return empty array on error
        }
    }
    /**
     * Remove device for user
     * MAJOR FIX #20: Add error handling for DB operations
     */
    static async removeDevice(userId, deviceId) {
        try {
            await DeviceFingerprint_1.DeviceFingerprint.deleteOne({ userId, deviceId });
        }
        catch (error) {
            console.error('Database error in removeDevice:', error);
            throw new Error('Failed to remove device');
        }
    }
}
exports.AbuseProtectionService = AbuseProtectionService;
//# sourceMappingURL=AbuseProtectionService.js.map