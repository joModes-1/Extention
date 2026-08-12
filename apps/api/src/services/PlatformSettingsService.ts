import { PlatformSettings, PLATFORM_SETTINGS_ID } from '../models/PlatformSettings';

export type PaymentProviderId = 'pesapal' | 'paddle';

export class PlatformSettingsService {
  /** Get (creating with defaults on first access) the payment-provider toggle state. */
  static async getPaymentProviders(): Promise<{ pesapal: boolean; paddle: boolean }> {
    const doc = await PlatformSettings.findOneAndUpdate(
      { _id: PLATFORM_SETTINGS_ID },
      { $setOnInsert: { _id: PLATFORM_SETTINGS_ID } },
      { new: true, upsert: true }
    );
    return { pesapal: !!doc.paymentProviders.pesapal, paddle: !!doc.paymentProviders.paddle };
  }

  /** List of provider ids currently enabled, in preference order (paddle first). */
  static async getEnabledProviders(): Promise<PaymentProviderId[]> {
    const p = await this.getPaymentProviders();
    const enabled: PaymentProviderId[] = [];
    if (p.paddle) enabled.push('paddle');
    if (p.pesapal) enabled.push('pesapal');
    return enabled;
  }

  /**
   * Update the toggle state (admin only — enforced by the route). At least one
   * provider must remain enabled, otherwise checkout would have nowhere to go.
   */
  static async setPaymentProviders(
    next: { pesapal: boolean; paddle: boolean },
    updatedBy: string
  ): Promise<{ pesapal: boolean; paddle: boolean }> {
    if (!next.pesapal && !next.paddle) {
      throw new Error('At least one payment provider must stay enabled.');
    }
    const doc = await PlatformSettings.findOneAndUpdate(
      { _id: PLATFORM_SETTINGS_ID },
      { $set: { paymentProviders: { pesapal: !!next.pesapal, paddle: !!next.paddle }, updatedBy } },
      { new: true, upsert: true }
    );
    return { pesapal: !!doc.paymentProviders.pesapal, paddle: !!doc.paymentProviders.paddle };
  }
}
