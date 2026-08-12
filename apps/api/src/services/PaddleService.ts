import https from 'https';
import crypto from 'crypto';
import { logger } from '../config/logger';

/**
 * Paddle Billing (v2 / "paddle-billing") integration.
 *
 * Uses a single long-lived API key (Bearer auth) — no OAuth token dance like
 * PesaPal. Checkout uses fully inline (non-catalog) price + product data on
 * the transaction, so nothing needs to be pre-created in the Paddle dashboard
 * beyond the API key and webhook secret.
 *
 * Docs: https://developer.paddle.com/api-reference/overview
 */

const SANDBOX_BASE = 'https://sandbox-api.paddle.com';
const PRODUCTION_BASE = 'https://api.paddle.com';

function getBase(): string {
  return process.env.PADDLE_ENV === 'production' ? PRODUCTION_BASE : SANDBOX_BASE;
}

function paddleFetch(path: string, opts: { method: string; body?: object }): Promise<any> {
  return new Promise((resolve, reject) => {
    const apiKey = process.env.PADDLE_API_KEY;
    if (!apiKey) return reject(new Error('PADDLE_API_KEY not configured'));

    const base = getBase();
    const url = new URL(base + path);
    const body = opts.body ? JSON.stringify(opts.body) : undefined;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${apiKey}`
    };
    if (body) headers['Content-Length'] = Buffer.byteLength(body).toString();

    const req = https.request(
      {
        hostname: url.hostname,
        port: 443,
        path: url.pathname + url.search,
        method: opts.method,
        headers
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode, body: data });
          }
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

interface PriceCacheEntry { amount: number; currency: string; recurring: boolean; fetchedAt: number; }
const priceCache = new Map<string, PriceCacheEntry>();
const PRICE_CACHE_TTL_MS = 5 * 60 * 1000;

export class PaddleService {
  /**
   * Fetch a catalog price's CURRENT amount from Paddle — never hardcode a price
   * that's meant to track the catalog. Cached briefly so displaying it on every
   * page load doesn't hammer the Paddle API; a change in the Paddle dashboard
   * shows up here within PRICE_CACHE_TTL_MS.
   */
  static async getPrice(priceId: string): Promise<{ amountUsd: number; currency: string; recurring: boolean }> {
    const cached = priceCache.get(priceId);
    if (cached && Date.now() - cached.fetchedAt < PRICE_CACHE_TTL_MS) {
      return { amountUsd: cached.amount, currency: cached.currency, recurring: cached.recurring };
    }
    const resp = await paddleFetch(`/prices/${encodeURIComponent(priceId)}`, { method: 'GET' });
    const price = resp?.body?.data;
    if (!price?.unit_price) throw new Error(`Paddle price lookup failed: ${JSON.stringify(resp?.body)}`);
    const amount = Number(price.unit_price.amount) / 100;
    const currency = price.unit_price.currency_code;
    const recurring = !!price.billing_cycle;
    priceCache.set(priceId, { amount, currency, recurring, fetchedAt: Date.now() });
    return { amountUsd: amount, currency, recurring };
  }

  /** Find an existing Paddle customer by email, or create one. */
  static async getOrCreateCustomer(email: string, name?: string): Promise<string> {
    const search = await paddleFetch(`/customers?email=${encodeURIComponent(email)}`, { method: 'GET' });
    const existing = search?.body?.data?.[0]?.id;
    if (existing) return existing;

    const created = await paddleFetch('/customers', {
      method: 'POST',
      body: { email, name: name || undefined }
    });
    const id = created?.body?.data?.id;
    if (!id) throw new Error(`Paddle customer creation failed: ${JSON.stringify(created?.body)}`);
    return id;
  }

  /**
   * Create a transaction. Two modes:
   *  - `priceId` given → catalog mode: references your real Paddle Price. If
   *    that price has a billing_cycle, PAYING THIS TRANSACTION CREATES A REAL
   *    RECURRING SUBSCRIPTION that auto-renews on its own from then on.
   *  - `priceId` omitted → inline mode: builds an ad-hoc, one-time, non-catalog
   *    price from `amount`/`description` — no pre-created Paddle objects
   *    needed, and never recurring. Used for the variable-amount wallet top-up.
   */
  static async createTransaction(opts: {
    customerId: string;
    priceId?: string;
    amount?: number; // USD — required only in inline mode
    currency?: string; // USD — required only in inline mode
    description?: string;
    productName?: string;
    customData?: Record<string, string>;
    checkoutUrl?: string; // your own approved-domain URL; Paddle appends ?_ptxn=<id>
  }): Promise<{ transactionId: string; paymentUrl: string }> {
    const item = opts.priceId
      ? { quantity: 1, price_id: opts.priceId }
      : {
          quantity: 1,
          price: {
            description: opts.description,
            unit_price: { amount: Math.round((opts.amount || 0) * 100).toString(), currency_code: opts.currency },
            // Non-catalog prices nest the product INSIDE `price` — a sibling
            // `product` key on the item is rejected (fails both oneOf branches).
            product: { name: opts.productName, tax_category: 'saas' }
          }
        };

    const body: Record<string, any> = {
      items: [item],
      customer_id: opts.customerId,
      collection_mode: 'automatic',
      custom_data: opts.customData || {}
    };
    if (!opts.priceId) body.currency_code = opts.currency; // inline mode only; catalog prices carry their own currency
    if (opts.checkoutUrl) body.checkout = { url: opts.checkoutUrl };

    let resp = await paddleFetch('/transactions', { method: 'POST', body });

    // Paddle refuses `checkout.url` unless that domain is approved in the Paddle
    // dashboard (Checkout settings → default payment link / approved domains).
    // On localhost, or before a domain is approved, that is never true — which
    // would otherwise make EVERY checkout fail. Retry once without it so Paddle
    // falls back to the account's own default payment link. The payment still
    // completes and still fulfills (webhook + /verify); the user just isn't
    // auto-redirected back to our callback page.
    if (resp?.body?.error?.code === 'transaction_checkout_url_domain_is_not_approved' && body.checkout) {
      logger.warn('Paddle rejected checkout.url domain — retrying with Paddle default payment link', {
        rejectedUrl: opts.checkoutUrl
      });
      delete body.checkout;
      resp = await paddleFetch('/transactions', { method: 'POST', body });
    }

    const txn = resp?.body?.data;
    if (!txn?.id || !txn?.checkout?.url) {
      logger.error('Paddle transaction creation failed', { status: resp?.status, body: resp?.body });
      throw new Error(`Paddle transaction creation failed: ${JSON.stringify(resp?.body?.error || resp?.body)}`);
    }
    return { transactionId: txn.id, paymentUrl: txn.checkout.url };
  }

  /**
   * Fetch a transaction's current status, custom_data, and — if paying it
   * created/renewed one — the Paddle subscription id. That id is what
   * subscription.* webhook events key on, so it's how we map a later
   * cancellation/renewal-failure back to this purchase.
   */
  static async getTransaction(transactionId: string): Promise<{ status: string; customData: Record<string, string>; subscriptionId: string | null; customerId: string | null }> {
    const resp = await paddleFetch(`/transactions/${encodeURIComponent(transactionId)}`, { method: 'GET' });
    const txn = resp?.body?.data;
    if (!txn) throw new Error(`Paddle transaction lookup failed: ${JSON.stringify(resp?.body)}`);
    return {
      status: String(txn.status || ''),
      customData: txn.custom_data || {},
      subscriptionId: txn.subscription_id || null,
      customerId: txn.customer_id || null
    };
  }

  /**
   * High-level helper mirroring PesaPalService.checkout's shape, so callers can
   * use either provider through the same interface (see PaymentGatewayService).
   * Pass `priceId` to charge a real catalog price (recurring if it has a
   * billing cycle); omit it for an inline one-time charge.
   */
  static async checkout(opts: {
    reference: string;
    amount: number;
    currency: string;
    description: string;
    email: string;
    firstName: string;
    lastName?: string;
    redirectUrl: string;
    customData?: Record<string, string>;
    priceId?: string;
  }): Promise<{ orderTrackingId: string; paymentUrl: string }> {
    const customerId = await PaddleService.getOrCreateCustomer(opts.email, `${opts.firstName} ${opts.lastName || ''}`.trim());
    const { transactionId, paymentUrl } = await PaddleService.createTransaction({
      customerId,
      priceId: opts.priceId,
      amount: opts.amount,
      currency: opts.currency,
      description: opts.description,
      productName: opts.description,
      customData: { reference: opts.reference, ...(opts.customData || {}) },
      // Paddle only appends ?_ptxn=<id> to a domain you've approved in the Paddle
      // dashboard (Checkout settings → Approved domains). Pass a clean URL with no
      // existing query string — Paddle does simple concatenation.
      checkoutUrl: opts.redirectUrl
    });
    return { orderTrackingId: transactionId, paymentUrl };
  }

  /**
   * Cancel a Paddle subscription. Without this, "downgrade to Free" only changes
   * our own database while Paddle keeps billing the customer every month.
   *
   * Defaults to `next_billing_period` so the customer keeps the plan they already
   * paid for until the period they've paid for actually ends.
   */
  static async cancelSubscription(
    subscriptionId: string,
    effectiveFrom: 'next_billing_period' | 'immediately' = 'next_billing_period'
  ): Promise<{ status: string; scheduledChange: unknown }> {
    const resp = await paddleFetch(`/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {
      method: 'POST',
      body: { effective_from: effectiveFrom }
    });
    const sub = resp?.body?.data;
    if (!sub?.id) {
      logger.error('Paddle subscription cancel failed', { status: resp?.status, body: resp?.body, subscriptionId });
      throw new Error(`Paddle subscription cancel failed: ${JSON.stringify(resp?.body?.error || resp?.body)}`);
    }
    return { status: String(sub.status || ''), scheduledChange: sub.scheduled_change ?? null };
  }

  /**
   * Verify a Paddle webhook's `Paddle-Signature` header against the RAW request
   * body. Header format: "ts=<unix_seconds>;h1=<hex_hmac_sha256>".
   * Rejects signatures older than 5 minutes to reduce replay risk.
   */
  static verifyWebhookSignature(rawBody: Buffer | string, signatureHeader: string | undefined, secret: string): boolean {
    if (!signatureHeader || !secret) return false;
    const parts = Object.fromEntries(
      signatureHeader.split(';').map((kv) => {
        const [k, v] = kv.split('=');
        return [k?.trim(), v?.trim()];
      })
    );
    const ts = parts.ts;
    const h1 = parts.h1;
    if (!ts || !h1) return false;

    // Reject stale signatures (replay protection).
    const ageSeconds = Math.abs(Date.now() / 1000 - Number(ts));
    if (!Number.isFinite(ageSeconds) || ageSeconds > 300) return false;

    const body = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
    const signedPayload = `${ts}:${body}`;
    const computed = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');

    const a = Buffer.from(computed, 'hex');
    const b = Buffer.from(h1, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  /** Normalize a Paddle transaction status to the same vocabulary PesaPal uses. */
  static normalizeStatus(paddleStatus: string): 'COMPLETED' | 'PENDING' | 'FAILED' {
    const s = (paddleStatus || '').toLowerCase();
    if (s === 'completed' || s === 'paid') return 'COMPLETED';
    if (s === 'canceled' || s === 'past_due') return 'FAILED';
    return 'PENDING';
  }
}
