"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PesaPalService = void 0;
const https_1 = __importDefault(require("https"));
const http_1 = __importDefault(require("http"));
const dns_1 = __importDefault(require("dns"));
// Force Node.js to use Google's DNS — fixes resolution failures on some Windows setups
dns_1.default.setDefaultResultOrder('ipv4first');
const SANDBOX_BASE = 'https://cybqa.pesapal.com/pesapalv3';
const PRODUCTION_BASE = 'https://pay.pesapal.com/v3';
function getBase() {
    return process.env.PESAPAL_ENV === 'production' ? PRODUCTION_BASE : SANDBOX_BASE;
}
function pesapalFetch(path, opts) {
    return new Promise((resolve, reject) => {
        const base = getBase();
        const url = new URL(base + path);
        const body = opts.body ? JSON.stringify(opts.body) : undefined;
        const headers = {
            'Content-Type': 'application/json',
            'Accept': 'application/json'
        };
        if (opts.token)
            headers['Authorization'] = `Bearer ${opts.token}`;
        if (body)
            headers['Content-Length'] = Buffer.byteLength(body).toString();
        const lib = url.protocol === 'https:' ? https_1.default : http_1.default;
        const req = lib.request({
            hostname: url.hostname,
            port: url.port || (url.protocol === 'https:' ? 443 : 80),
            path: url.pathname + url.search,
            method: opts.method,
            headers
        }, (res) => {
            let data = '';
            res.on('data', (chunk) => (data += chunk));
            res.on('end', () => {
                try {
                    resolve(JSON.parse(data));
                }
                catch {
                    resolve(data);
                }
            });
        });
        req.on('error', reject);
        if (body)
            req.write(body);
        req.end();
    });
}
let tokenCache = null;
let ipnCache = null;
class PesaPalService {
    static async getToken() {
        if (tokenCache && Date.now() < tokenCache.expiresAt) {
            return tokenCache.token;
        }
        const key = process.env.PESAPAL_CONSUMER_KEY;
        const secret = process.env.PESAPAL_CONSUMER_SECRET;
        if (!key || !secret)
            throw new Error('PesaPal credentials not configured');
        const resp = await pesapalFetch('/api/Auth/RequestToken', {
            method: 'POST',
            body: { consumer_key: key, consumer_secret: secret }
        });
        if (!resp?.token) {
            throw new Error(`PesaPal token request failed: ${JSON.stringify(resp)}`);
        }
        // Tokens expire in 5 minutes per PesaPal docs; cache for 4 minutes
        tokenCache = { token: resp.token, expiresAt: Date.now() + 4 * 60 * 1000 };
        return resp.token;
    }
    static async getIpnId(token) {
        if (ipnCache)
            return ipnCache.ipnId;
        const ipnUrl = process.env.PESAPAL_IPN_URL;
        if (!ipnUrl)
            throw new Error('PESAPAL_IPN_URL not configured');
        const resp = await pesapalFetch('/api/URLSetup/RegisterIPN', {
            method: 'POST',
            token,
            body: { url: ipnUrl, ipn_notification_type: 'GET' }
        });
        if (!resp?.ipn_id) {
            throw new Error(`PesaPal IPN registration failed: ${JSON.stringify(resp)}`);
        }
        ipnCache = { ipnId: resp.ipn_id };
        return resp.ipn_id;
    }
    static async submitOrder(opts) {
        const body = {
            id: opts.reference,
            currency: opts.currency,
            amount: opts.amount,
            description: opts.description,
            callback_url: opts.redirectUrl,
            notification_id: opts.ipnId,
            billing_address: {
                email_address: opts.email,
                first_name: opts.firstName,
                last_name: opts.lastName || '',
                phone_number: opts.phone || ''
            }
        };
        if (opts.card) {
            body.card = {
                number: opts.card.number,
                cvv: opts.card.cvv,
                expiry_month: opts.card.expiry_month,
                expiry_year: opts.card.expiry_year,
                name: opts.card.name
            };
        }
        const resp = await pesapalFetch('/api/Transactions/SubmitOrderRequest', {
            method: 'POST',
            token: opts.token,
            body
        });
        if (!resp?.order_tracking_id) {
            throw new Error(`PesaPal submit order failed: ${JSON.stringify(resp)}`);
        }
        return {
            orderTrackingId: resp.order_tracking_id,
            redirectUrl: resp.redirect_url
        };
    }
    static async getTransactionStatus(token, orderTrackingId) {
        const resp = await pesapalFetch(`/api/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(orderTrackingId)}`, { method: 'GET', token });
        return resp?.payment_status_description ?? 'INVALID';
    }
    /**
     * High-level helper: token + IPN + submit order in one call.
     */
    static async checkout(opts) {
        const token = await PesaPalService.getToken();
        const ipnId = await PesaPalService.getIpnId(token);
        const result = await PesaPalService.submitOrder({ token, ipnId, ...opts });
        return { orderTrackingId: result.orderTrackingId };
    }
}
exports.PesaPalService = PesaPalService;
//# sourceMappingURL=PesaPalService.js.map