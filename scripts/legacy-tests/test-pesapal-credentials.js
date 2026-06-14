// Test PesaPal credentials - no money charged
const https = require('https');
const http = require('http');

const SANDBOX_BASE = 'https://cybqa.pesapal.com/pesapalv3';
const PRODUCTION_BASE = 'https://pay.pesapal.com/v3';

// Use production since you have production credentials
const BASE_URL = PRODUCTION_BASE;

function pesapalFetch(path, opts) {
  return new Promise((resolve, reject) => {
    const url = new URL(BASE_URL + path);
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

async function testPesapalCredentials() {
  try {
    console.log('🔍 Testing PesaPal Production Credentials...');
    console.log('🔑 Consumer Key: xoIyGAXJwuWFVnublskSHWE49TLbzxJb');
    console.log('🔐 Consumer Secret: 32ODfKW4VWP4gkShFgmZ1+ttbP0=');
    
    // Test 1: Get Authentication Token
    console.log('\n📡 Step 1: Getting auth token...');
    const tokenResponse = await pesapalFetch('/api/Auth/RequestToken', {
      method: 'POST',
      body: { 
        consumer_key: 'xoIyGAXJwuWFVnublskSHWE49TLbzxJb',
        consumer_secret: '32ODfKW4VWP4gkShFgmZ1+ttbP0='
      }
    });

    console.log('Token Response:', JSON.stringify(tokenResponse, null, 2));

    if (!tokenResponse?.token) {
      console.error('❌ FAILED: Could not get auth token');
      console.log('Possible issues:');
      console.log('- Invalid consumer key/secret');
      console.log('- Network connectivity issues');
      console.log('- PesaPal API downtime');
      return;
    }

    console.log('✅ SUCCESS: Auth token received');
    console.log('🎫 Token:', tokenResponse.token.substring(0, 20) + '...');

    // Test 2: Register IPN (optional but good to test)
    console.log('\n📡 Step 2: Testing IPN registration...');
    try {
      const ipnResponse = await pesapalFetch('/api/URLSetup/RegisterIPN', {
        method: 'POST',
        token: tokenResponse.token,
        body: { 
          url: 'http://localhost:3000/api/v1/plan/ipn',
          ipn_notification_type: 'GET'
        }
      });

      console.log('IPN Response:', JSON.stringify(ipnResponse, null, 2));
      
      if (ipnResponse?.ipn_id) {
        console.log('✅ SUCCESS: IPN registered');
        console.log('🔔 IPN ID:', ipnResponse.ipn_id);
      } else {
        console.log('⚠️  WARNING: IPN registration failed, but credentials work');
      }
    } catch (ipnError) {
      console.log('⚠️  IPN test failed (may be endpoint issue):', ipnError.message);
    }

    console.log('\n🎉 CREDENTIALS TEST COMPLETE');
    console.log('✅ Your PesaPal credentials are working!');
    console.log('💡 Ready to process real payments');

  } catch (error) {
    console.error('❌ CREDENTIALS TEST FAILED:', error.message);
    console.log('\n🔧 Troubleshooting:');
    console.log('1. Check if consumer key/secret are correct');
    console.log('2. Verify network connectivity to pay.pesapal.com');
    console.log('3. Check if PesaPal production API is accessible');
    console.log('4. Ensure credentials are for production (not sandbox)');
  }
}

testPesapalCredentials();
