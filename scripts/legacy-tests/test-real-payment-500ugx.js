// REAL PAYMENT TEST - 500 UGX to +256706965418
// This will charge ACTUAL money via Airtel Uganda

const https = require('https');
const http = require('http');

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

    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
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

async function testRealPayment500UGX() {
  try {
    console.log('🚨 REAL PAYMENT TEST - 500 UGX 🚨');
    console.log('💰 Amount: 500 UGX');
    console.log('📱 Phone: +256706965418 (Airtel Uganda)');
    console.log('⏰ Starting in 5 seconds... Press Ctrl+C to CANCEL');
    
    // Safety countdown
    for (let i = 5; i > 0; i--) {
      console.log(`⏳ ${i}...`);
      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    console.log('🚀 Starting real payment process...');

    // Step 1: Get token
    console.log('📡 Step 1: Getting auth token...');
    const tokenResponse = await pesapalFetch('/api/Auth/RequestToken', {
      method: 'POST',
      body: { 
        consumer_key: 'xoIyGAXJwuWFVnublskSHWE49TLbzxJb',
        consumer_secret: '32ODfKW4VWP4gkShFgmZ1+ttbP0='
      }
    });

    if (!tokenResponse?.token) {
      throw new Error('Failed to get auth token');
    }

    console.log('✅ Auth token received');

    // Step 2: Register IPN
    console.log('📡 Step 2: Registering IPN...');
    const ipnResponse = await pesapalFetch('/api/URLSetup/RegisterIPN', {
      method: 'POST',
      token: tokenResponse.token,
      body: { 
        url: 'http://localhost:3000/api/v1/plan/ipn',
        ipn_notification_type: 'GET'
      }
    });

    if (!ipnResponse?.ipn_id) {
      throw new Error('Failed to register IPN');
    }

    console.log('✅ IPN registered:', ipnResponse.ipn_id);

    // Step 3: Submit payment order
    console.log('📡 Step 3: Submitting 500 UGX payment order...');
    const orderData = {
      id: 'PAY-500UGX-' + Date.now(),
      currency: 'UGX',
      amount: 500,
      description: 'Mobile Money Payment Test - 500 UGX',
      callback_url: 'http://localhost:3001/payment-callback',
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

    console.log('Order Response:', JSON.stringify(orderResponse, null, 2));

    if (!orderResponse?.order_tracking_id) {
      throw new Error('Failed to submit order');
    }

    console.log('✅ PAYMENT ORDER CREATED!');
    console.log('🔗 Order Tracking ID:', orderResponse.order_tracking_id);
    console.log('📱 500 UGX will be charged to +256706965418');
    console.log('🌐 Payment URL:', orderResponse.redirect_url);

    // Step 4: Check initial status
    console.log('📡 Step 4: Checking payment status...');
    const statusResponse = await pesapalFetch(
      `/api/Transactions/GetTransactionStatus?orderTrackingId=${orderResponse.order_tracking_id}`,
      { method: 'GET', token: tokenResponse.token }
    );

    console.log('💳 Payment Status:', statusResponse.payment_status_description);
    console.log('📊 Full Status:', JSON.stringify(statusResponse, null, 2));

    console.log('\n🎉 PAYMENT TEST COMPLETED');
    console.log('✅ Order successfully created in PesaPal system');
    console.log('💰 The 500 UGX charge will be processed to +256706965418');
    console.log('📞 Check the phone for mobile money prompt');

  } catch (error) {
    console.error('❌ PAYMENT TEST FAILED:', error.message);
    console.log('🔧 Possible issues:');
    console.log('- Network connectivity');
    console.log('- PesaPal API issues');
    console.log('- Invalid phone number format');
    console.log('- Insufficient funds on phone');
  }
}

testRealPayment500UGX();
