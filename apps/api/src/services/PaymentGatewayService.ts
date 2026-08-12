import { PesaPalService } from './PesaPalService';
import { PaddleService } from './PaddleService';
import { PlatformSettingsService, PaymentProviderId } from './PlatformSettingsService';

export interface CheckoutOptions {
  reference: string;
  amount: number;
  currency: string;
  description: string;
  email: string;
  firstName: string;
  lastName?: string;
  phone?: string;
  card?: any;
  redirectUrl: string;
  paddleRedirectUrl?: string; // Paddle needs a clean URL (no query string) — see PaddleService.checkout
  customData?: Record<string, string>;
  // A real Paddle catalog price id. If it has a billing cycle, paying it
  // creates an actual recurring subscription. Ignored for PesaPal (no concept
  // of a catalog price) and ignored if the resolved provider isn't Paddle.
  paddlePriceId?: string;
}

/**
 * Picks a payment provider and drives it through one shared interface, so route
 * code (plan upgrades, wallet top-ups) doesn't need per-provider branching.
 * PesaPal and Paddle can each be independently enabled by an admin
 * (PlatformSettingsService); this resolves which one a given checkout uses.
 */
export class PaymentGatewayService {
  /**
   * Decide which provider to use for a new checkout.
   * - `requested` wins if it's actually enabled.
   * - Otherwise: if exactly one provider is enabled, use it.
   * - If both are enabled and none requested, Paddle wins (the product default).
   */
  static async resolveProvider(requested?: string): Promise<PaymentProviderId> {
    const enabled = await PlatformSettingsService.getEnabledProviders();
    if (enabled.length === 0) {
      throw new Error('No payment provider is currently enabled. Contact support.');
    }
    if (requested) {
      if (enabled.includes(requested as PaymentProviderId)) {
        return requested as PaymentProviderId;
      }
      // Silently substituting is wrong here: the providers are not interchangeable
      // (only PesaPal does M-Pesa/mobile money), so someone who explicitly picked
      // one would be dropped into a checkout that can't take their payment method.
      const known: PaymentProviderId[] = ['paddle', 'pesapal'];
      if (known.includes(requested as PaymentProviderId)) {
        throw new Error(`The ${requested} payment method is not currently available.`);
      }
    }
    return enabled[0]; // getEnabledProviders() already orders paddle before pesapal
  }

  static async startCheckout(
    provider: PaymentProviderId,
    opts: CheckoutOptions
  ): Promise<{ orderTrackingId: string; paymentUrl: string }> {
    if (provider === 'paddle') {
      return PaddleService.checkout({
        reference: opts.reference,
        amount: opts.amount,
        currency: opts.currency,
        description: opts.description,
        email: opts.email,
        firstName: opts.firstName,
        lastName: opts.lastName,
        redirectUrl: opts.paddleRedirectUrl || opts.redirectUrl,
        customData: opts.customData,
        priceId: opts.paddlePriceId
      });
    }

    const result = await PesaPalService.checkout({
      reference: opts.reference,
      amount: opts.amount,
      currency: opts.currency,
      description: opts.description,
      email: opts.email,
      firstName: opts.firstName,
      lastName: opts.lastName,
      phone: opts.phone,
      card: opts.card,
      redirectUrl: opts.redirectUrl
    });
    return {
      orderTrackingId: result.orderTrackingId,
      paymentUrl: `https://pay.pesapal.com/iframe/PesapalIframe3/Index?OrderTrackingId=${result.orderTrackingId}`
    };
  }

  /** Normalized status: 'COMPLETED' | 'PENDING' | 'FAILED', plus the raw provider status string. */
  static async getStatus(
    provider: PaymentProviderId,
    orderTrackingId: string
  ): Promise<{ status: 'COMPLETED' | 'PENDING' | 'FAILED'; rawStatus: string }> {
    if (provider === 'paddle') {
      const { status } = await PaddleService.getTransaction(orderTrackingId);
      return { status: PaddleService.normalizeStatus(status), rawStatus: status };
    }
    const token = await PesaPalService.getToken();
    const rawStatus = await PesaPalService.getTransactionStatus(token, orderTrackingId);
    const upper = (rawStatus || '').toUpperCase();
    const status = upper === 'COMPLETED' ? 'COMPLETED' : (upper === 'FAILED' || upper === 'INVALID' || upper === 'REVERSED') ? 'FAILED' : 'PENDING';
    return { status, rawStatus };
  }
}
