import { Schema, model, Document } from 'mongoose';

/**
 * Platform-wide admin-configurable settings. Singleton document (fixed _id).
 * Currently holds which payment providers are active — PesaPal and/or Paddle
 * can each be independently enabled; checkout picks between them (see
 * PaymentGatewayService). At least one provider must stay enabled at all times
 * or nobody could pay — enforced in PlatformSettingsService, not here.
 */
export interface IPlatformSettings extends Document {
  _id: string;
  paymentProviders: {
    pesapal: boolean;
    paddle: boolean;
  };
  updatedAt: Date;
  updatedBy?: string;
}

const SINGLETON_ID = 'platform-settings';

const platformSettingsSchema = new Schema<IPlatformSettings>(
  {
    _id: { type: String, default: SINGLETON_ID },
    paymentProviders: {
      // Defaults per product decision: Paddle is the default active provider,
      // PesaPal ships disabled until an admin turns it on. Both can be on at once.
      pesapal: { type: Boolean, default: false },
      paddle: { type: Boolean, default: true }
    },
    updatedBy: { type: String, ref: 'User' }
  },
  { timestamps: { createdAt: false, updatedAt: true } }
);

export const PlatformSettings = model<IPlatformSettings>('PlatformSettings', platformSettingsSchema);
export const PLATFORM_SETTINGS_ID = SINGLETON_ID;
