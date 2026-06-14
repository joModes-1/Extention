// Test Minimal USD Transaction - $0.50 (or minimum allowed)
const https = require('https');
const { exec } = require('child_process');

const PRODUCTION_BASE = 'https://pay.pesapal.com/v3';

function pesapalFetch(path, opts) {
  return new Promise((resolve, reject) => {
    const url = new URL(PRODUCTION_BASE + path);
    const body = opts.body ? JSON.stringify(opts.body) : undefined;

    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    };
    if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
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
            resolve(JSON.parse(data));
          } catch {
            resolve(data);
          }
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function testMinimalUsd() {
  try {
    console.log('💳 Minimal USD Transaction Test');
    console.log('💰 Amount: $0.50 USD');
    console.log('🏦 Method: Credit/Debit Card');
    console.log('');

    // Get token
    const tokenResponse = await pesapalFetch('/api/Auth/RequestToken', {
      method: 'POST',
      body: { 
        consumer_key: 'xoIyGAXJwuWFVnublskSHWE49TLbzxJb',
        consumer_secret: '32ODfKW4VWP4gkShFgmZ1+ttbP0='
      }
    });

    if (!tokenResponse?.token) {
      throw new Error('Auth failed');
    }

    // Register IPN
    const ipnResponse = await pesapalFetch('/api/URLSetup/RegisterIPN', {
      method: 'POST',
      token: tokenResponse.token,
      body: { 
        url: 'https://extention-4ky7.onrender.com/api/v1/plan/ipn',
        ipn_notification_type: 'GET'
      }
    });

    if (!ipnResponse?.ipn_id) {
      throw new Error('IPN registration failed');
    }

    // Create minimal USD order ($0.50)
    const orderData = {
      id: 'MINIMAL-USD-' + Date.now(),
      currency: 'USD',
      amount: 0.50,
      description: 'Minimal Test Payment - $0.50',
      callback_url: 'https://extention-dashboard.vercel.app/payment-callback',
      notification_id: ipnResponse.ipn_id,
      billing_address: {
        email_address: 'test@example.com',
        first_name: 'Test',
        last_name: 'User',
        phone_number: '256706965418'
      }
    };

    const orderResponse = await pesapalFetch('/api/Transactions/SubmitOrderRequest', {
      method: 'POST',
      token: tokenResponse.token,
      body: orderData
    });

    if (!orderResponse?.order_tracking_id) {
      console.log('Order Response:', orderResponse);
      throw new Error('Failed to create order: ' + (orderResponse.error?.message || 'Unknown error'));
    }

    console.log('✅ Minimal USD Order Created!');
    console.log('🔗 Order ID:', orderResponse.order_tracking_id);
    console.log('💵 Amount: $0.50 USD');
    console.log('');
    console.log('🌐 Payment URL:');
    console.log(orderResponse.redirect_url);
    console.log('');
    console.log('📋 Instructions:');
    console.log('1. Open URL in browser');
    console.log('2. Select Credit/Debit Card');
    console.log('3. Enter card details');
    console.log('4. Complete payment');
    console.log('');
    console.log('⚠️  If $0.50 fails, PesaPal minimum is likely $1.00 or higher');

    // Try to open browser
    try {
      const platform = process.platform;
      const cmd = platform === 'win32' ? `start "" "${orderResponse.redirect_url}"` :
                  platform === 'darwin' ? `open "${orderResponse.redirect_url}"` :
                  `xdg-open "${orderResponse.redirect_url}"`;
      
      exec(cmd, (error) => {
        if (error) {
          console.log('⚠️  Could not auto-open browser. Please copy the URL manually.');
        } else {
          console.log('🚀 Browser opened automatically');
        }
      });
    } catch (e) {
      console.log('⚠️  Could not auto-open browser. Please copy the URL manually.');
    }

  } catch (error) {
    console.error('❌ Error:', error.message);
    console.log('');
    console.log('🔧 PesaPal minimum transaction is likely higher than $0.50');
    console.log('💡 Try $1.00 as the minimum allowed amount');
  }
}

testMinimalUsd();
