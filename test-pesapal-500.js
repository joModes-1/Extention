// Quick PesaPal 500 test
const { PesaPalService } = require('./apps/api/src/services/PesaPalService');

async function testPesapal500() {
  try {
    console.log('Testing PesaPal with 500 amount...');
    
    const result = await PesaPalService.checkout({
      reference: 'TEST-500-' + Date.now(),
      amount: 500,
      currency: 'KES', // or your currency
      description: 'Test payment 500',
      email: 'test@example.com',
      firstName: 'Test',
      lastName: 'User',
      phone: '+254712345678',
      redirectUrl: 'http://localhost:3001/payment-callback'
    });
    
    console.log('✅ Order created:', result.orderTrackingId);
    console.log('🔗 Use this tracking ID for testing');
    
    // Check status
    const token = await PesaPalService.getToken();
    const status = await PesaPalService.getTransactionStatus(token, result.orderTrackingId);
    console.log('📊 Status:', status);
    
  } catch (error) {
    console.error('❌ Test failed:', error.message);
  }
}

testPesapal500();
