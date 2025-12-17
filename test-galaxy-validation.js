const axios = require('axios');
const fs = require('fs').promises;

async function testGalaxyViewer() {
  const API_URL = 'http://localhost:3000/api/v1';
  
  console.log('\n🧪 Testing AI Validator with GalaxyViewer component\n');
  console.log('=' .repeat(50));
  
  try {
    // Read the broken React component
    const content = await fs.readFile('./test-galaxy-viewer.js', 'utf-8');
    console.log('📄 Loaded GalaxyViewer component\n');
    
    // Send to validation API with targeted fix mode
    console.log('📤 Sending to validation API with TARGETED FIX MODE...\n');
    const response = await axios.post(`${API_URL}/validate/sync`, {
      content: content,
      fileName: 'GalaxyViewer.jsx',
      language: 'javascriptreact',  // Use proper React language ID
      preferences: {
        privacyMode: 'local-only',
        maxIssues: 100,
        fixMode: 'targeted',  // Request targeted fixes only
        noRewrite: true,      // Prevent full rewrites
        validatorsFilter: ['eslint', 'typescript']  // Use specific validators
      }
    });
    
    const result = response.data;
    console.log(`✅ Validation completed\n`);
    
    // Debug what we got back
    console.log('Response structure:', Object.keys(result || {}));
    
    // Check if we have the expected structure
    if (!result) {
      console.error('❌ No result received from API');
      return;
    }
    
    if (!result.data && !result.issues) {
      console.error('❌ Result missing data/issues. Got:', JSON.stringify(result, null, 2).substring(0, 500));
      return;
    }
    
    // Handle nested data structure
    const issues = result.issues || result.data?.issues || [];
    console.log(`📊 Found ${issues.length} issues\n`);
    
    // Count fixable issues
    const fixableIssues = issues.filter(i => i.suggestedFix);
    console.log(`🔧 ${fixableIssues.length} issues have fixes\n`);
    
    // Show all issues
    console.log('📋 Issues found:');
    console.log('-' .repeat(50));
    
    issues.forEach((issue, i) => {
      console.log(`\n${i + 1}. ${issue.message}`);
      console.log(`   Severity: ${issue.severity}`);
      console.log(`   Line: ${issue.range?.startLine || issue.line || 'N/A'}`);
      if (issue.message.includes('useState') || 
          issue.message.includes('useEffect') || 
          issue.message.includes('planet') ||
          issue.message.includes('setPlanet') ||
          issue.message.includes('Mars') ||
          issue.message.includes('Jupiter') ||
          issue.message.includes('GalaxyViewer') ||
          issue.message.includes('return') ||
          issue.message.includes('unreachable') ||
          issue.message.includes('closing tag')) {
        hasGalaxyIssues = true;
      }
      
      if (issue.suggestedFix) {
        console.log(`   Fix Available: ✅`);
        console.log(`   Fix Description: ${issue.suggestedFix.description}`);
        
        // Check if fix contains App.jsx template code
        const fix = issue.suggestedFix.replacement || '';
        if (fix.includes('const App = () =>') || 
            fix.includes('users.map') || 
            fix.includes('App.propTypes')) {
          console.log('\n   ⚠️ WARNING: Fix contains App.jsx template code!');
        }
      }
    });
    
    // Final verdict
    console.log('\n' + '='.repeat(60));
    console.log('\n🎯 VALIDATION RESULT:');
    
    if (!result.issues || result.issues.length === 0) {
      console.log('   ❌ FAIL: No issues detected - validator might be broken');
    } else if (hasGalaxyIssues) {
      console.log('   ✅ SUCCESS: Validator correctly identified GalaxyViewer issues!');
      console.log('   The validator is working properly and analyzing the actual input.');
    } else {
      console.log('   ⚠️ WARNING: Issues found but they don\'t match GalaxyViewer problems');
      console.log('   The validator might be using cached or template responses.');
    }
    
    // Check for App.jsx template in response
    const responseStr = JSON.stringify(result);
    if (responseStr.includes('const App = () =>') || 
        responseStr.includes('users.map') || 
        responseStr.includes('App.propTypes')) {
      console.log('\n   🚨 CRITICAL: Response contains App.jsx template code!');
      console.log('   The validator is returning cached/template responses instead of actual validation.');
    }
    
  } catch (error) {
    console.error('❌ Validation failed:', error.response?.data || error.message);
    
    if (error.code === 'ECONNREFUSED') {
      console.log('\n💡 Make sure the API server is running:');
      console.log('   cd apps/api');
      console.log('   npm run dev');
    }
  }
}

// Run the test
testGalaxyViewer().catch(console.error);
