// Test USD Credit Card Payment
const https = require('https');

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

async function testUsdCreditCard() {
  try {
    console.log('💳 USD Credit Card Test');
    console.log('💰 Amount: $10.00 USD');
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

    // Create USD order (default for your system)
    const orderData = {
      id: 'USD-CREDIT-CARD-' + Date.now(),
      currency: 'USD',  // USD for credit cards
      amount: 10.00,
      description: 'AI Validator Pro Plan - USD Credit Card',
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
      throw new Error('Failed to create order');
    }

    console.log('✅ USD Order Created!');
    console.log('🔗 Order ID:', orderResponse.order_tracking_id);
    console.log('💵 Amount: $10.00 USD');
    console.log('');
    console.log('🌐 Payment URL:');
    console.log(orderResponse.redirect_url);
    console.log('');
    console.log('📋 Instructions:');
    console.log('1. Open URL in browser');
    console.log('2. Select "Credit/Debit Card"');
    console.log('3. Enter card details');
    console.log('4. Complete 3D Secure/OTP verification');
    console.log('5. Payment completes');

  } catch (error) {
    console.error('❌ Error:', error.message);
  }
}

testUsdCreditCard();
