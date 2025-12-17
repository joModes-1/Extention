const axios = require('axios');

async function enableAutoFix() {
  try {
    console.log('🔧 Enabling auto-fix mode...');
    
    const response = await axios.post('http://localhost:3000/api/v1/auto-fix/enable', {
      watchPaths: [process.cwd()]
    }, {
      headers: {
        'X-API-Key': 'test-api-key',
        'Content-Type': 'application/json'
      }
    });
    
    console.log('✅ Auto-fix mode enabled:', response.data);
    
    // Check status
    const status = await axios.get('http://localhost:3000/api/v1/auto-fix/status', {
      headers: { 'X-API-Key': 'test-api-key' }
    });
    
    console.log('📊 Current status:');
    console.log('   Mode:', status.data.queueStatus?.mode);
    console.log('   Auto mode:', status.data.autoMode);
    console.log('   Queue:', status.data.queueStatus?.pending, 'pending');
    
  } catch (error) {
    console.error('❌ Failed to enable auto-fix:', error.message);
    if (error.response?.data) {
      console.error('   Response:', error.response.data);
    }
  }
}

enableAutoFix();
