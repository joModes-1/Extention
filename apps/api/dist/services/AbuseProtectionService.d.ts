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
export declare class AbuseProtectionService {
    private static readonly MAX_DEVICES_PER_USER;
    private static readonly BLOCK_MULTIPLE_FREE_ACCOUNTS;
    /**
     * Generate device fingerprint hash
     * CRITICAL FIX #28: Include userId to prevent cross-user contamination
     * Without userId, same device blocks all users sharing IP/agent/extId
     */
    static generateFingerprint(data: FingerprintData): string;
    /**
     * Check for abuse patterns
     * MAJOR FIX #20: Add try-catch for all DB operations to prevent crashes
     */
    static checkAbuse(data: FingerprintData): Promise<AbuseCheckResult>;
    /**
     * Register a new device fingerprint
     * MAJOR FIX #20: Add error handling for DB operations
     */
    static registerDevice(data: FingerprintData): Promise<void>;
    /**
     * CRITICAL FIX #29/30/33: Atomic check-and-register to prevent TOCTOU race
     * Checks device limit AND registers in one atomic flow
     * Returns true if device was registered (either new or existing), false if limit exceeded
     */
    static checkAndRegisterDevice(data: FingerprintData): Promise<{
        allowed: boolean;
        reason?: string;
    }>;
    /**
     * Block a device
     * MAJOR FIX #20: Add error handling for DB operations
     */
    static blockDevice(deviceId: string, reason: string): Promise<void>;
    /**
     * Get user's devices
     * MAJOR FIX #20: Add error handling for DB operations
     */
    static getUserDevices(userId: string): Promise<(import("mongoose").Document<unknown, {}, import("../models/DeviceFingerprint").IDeviceFingerprint, {}, {}> & import("../models/DeviceFingerprint").IDeviceFingerprint & Required<{
        _id: unknown;
    }> & {
        __v: number;
    })[]>;
    /**
     * Remove device for user
     * MAJOR FIX #20: Add error handling for DB operations
     */
    static removeDevice(userId: string, deviceId: string): Promise<void>;
}
//# sourceMappingURL=AbuseProtectionService.d.ts.map