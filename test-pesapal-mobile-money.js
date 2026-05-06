// Mobile Money Test - Fixed for Airtel Uganda
const https = require('https');
const http = require('http');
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

async function testMobileMoney() {
  try {
    console.log('📱 Mobile Money Test - 500 UGX');
    console.log('💰 Amount: 500 UGX');
    console.log('📞 Phone: 256706965418 (Airtel Uganda - NO + sign)');
    console.log('');
    console.log('🔧 Fixes applied:');
    console.log('  ✅ Phone: 256706965418 (without +)');
    console.log('  ✅ Callback: Using production dashboard URL');
    console.log('  ✅ Will open payment URL in browser');
    console.log('');
    
    // Step 1: Get token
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

    // Step 2: Register IPN with production URL
    const ipnResponse = await pesapalFetch('/api/URLSetup/RegisterIPN', {
      method: 'POST',
      token: tokenResponse.token,
      body: { 
        url: 'https://extention-4ky7.onrender.com/api/v1/plan/ipn',
        ipn_notification_type: 'GET'
      }
    });

    if (!ipnResponse?.ipn_id) {
      throw new Error('Failed to register IPN');
    }
    console.log('✅ IPN registered');

    // Step 3: Submit order with FIXED phone number (no +)
    const orderData = {
      id: 'MOBILE-500UGX-' + Date.now(),
      currency: 'UGX',
      amount: 500,
      description: 'Airtel Mobile Money Test',
      callback_url: 'https://extention-dashboard.vercel.app/payment-callback',
      notification_id: ipnResponse.ipn_id,
      billing_address: {
        email_address: 'test@example.com',
        first_name: 'Test',
        last_name: 'User',
        phone_number: '256706965418'  // NO + sign
      }
    };

    const orderResponse = await pesapalFetch('/api/Transactions/SubmitOrderRequest', {
      method: 'POST',
      token: tokenResponse.token,
      body: orderData
    });

    if (!orderResponse?.order_tracking_id) {
      throw new Error('Failed to submit order: ' + JSON.stringify(orderResponse));
    }

    console.log('✅ Order created:', orderResponse.order_tracking_id);
    console.log('');
    console.log('🌐 PAYMENT URL:');
    console.log(orderResponse.redirect_url);
    console.log('');
    console.log('📋 INSTRUCTIONS:');
    console.log('1. Open the URL above in your browser');
    console.log('2. Select Airtel Mobile Money');
    console.log('3. Enter phone: 256706965418');
    console.log('4. You will receive an SMS/prompt on your phone');
    console.log('5. Enter PIN to confirm payment');
    console.log('');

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

    // Check status
    await new Promise(resolve => setTimeout(resolve, 2000));
    const statusResponse = await pesapalFetch(
      `/api/Transactions/GetTransactionStatus?orderTrackingId=${orderResponse.order_tracking_id}`,
      { method: 'GET', token: tokenResponse.token }
    );

    console.log('📊 Current Status:', statusResponse.payment_status_description || 'PENDING');
    
    if (statusResponse.error?.message) {
      console.log('⚠️  Note:', statusResponse.error.message);
    }

  } catch (error) {
    console.error('❌ Error:', error.message);
  }
}

testMobileMoney();
