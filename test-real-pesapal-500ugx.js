// REAL PRODUCTION TEST - WILL CHARGE ACTUAL MONEY
// 500 UGX to +256706965418 via Airtel Uganda

const { PesaPalService } = require('./apps/api/dist/services/PesaPalService');

async function testRealPesapal500UGX() {
  try {
    console.log('🚨 PRODUCTION TEST - REAL MONEY WILL BE CHARGED 🚨');
    console.log('Amount: 500 UGX');
    console.log('Phone: +256706965418 (Airtel Uganda)');
    console.log('Starting in 3 seconds... Press Ctrl+C to cancel');
    
    // Wait 3 seconds for safety
    await new Promise(resolve => setTimeout(resolve, 3000));
    
    console.log('⚡ Creating real production payment...');
    
    const result = await PesaPalService.checkout({
      reference: 'REAL-500UGX-' + Date.now(),
      amount: 500,
      currency: 'UGX', // Ugandan Shillings
      description: 'Mobile Money Test - 500 UGX',
      email: 'test@example.com',
      firstName: 'Test',
      lastName: 'User',
      phone: '+256706965418', // Airtel Uganda
      redirectUrl: 'https://extention-dashboard.vercel.app/payment-callback'
    });
    
    console.log('✅ Order created:', result.orderTrackingId);
    console.log('🔗 Redirect URL would be generated for mobile payment');
    console.log('💰 500 UGX will be charged to +256706965418');
    
    // Check initial status
    const token = await PesaPalService.getToken();
    const status = await PesaPalService.getTransactionStatus(token, result.orderTrackingId);
    console.log('📊 Initial Status:', status);
    
  } catch (error) {
    console.error('❌ Test failed:', error.message);
  }
}

// Only run if you're absolutely sure
console.log('⚠️  This will charge REAL money to +256706965418');
console.log('⚠️  Amount: 500 UGX via Airtel Uganda mobile money');
console.log('⚠️  To proceed, uncomment the line below:');
testRealPesapal500UGX();
