const axios = require('axios');
const fs = require('fs').promises;
const path = require('path');

async function testAutoFixReal() {
  console.log('🔧 TESTING AUTO-FIX FUNCTIONALITY');
  console.log('=' .repeat(60));
  
  try {
    // Create a test file with real fixable issues
    const testFile = path.join(__dirname, 'auto-fix-test.js');
    const buggyCode = `// Test file with fixable issues
function testFunction() {
  let x = 5
  console.log(y) // undefined variable
  if (x = 10) { // assignment in condition
    console.log("double quotes")
    return true
  }
  let unusedVar = "never used"
  return false;;  // extra semicolon
}

// More issues
const obj = {
  name: "test",
  value: 42,
  name: "duplicate"  // duplicate key
}

testFunction()
`;

    console.log('📝 Step 1: Creating test file with fixable issues...');
    await fs.writeFile(testFile, buggyCode);
    console.log('   ✅ Created:', testFile);
    
    console.log('\n🔍 Step 2: Running validation to see issues...');
    const validateResponse = await axios.post('http://localhost:3000/api/v1/validate/sync', {
      content: buggyCode,
      fileName: 'auto-fix-test.js',
      language: 'javascript',
      autoFix: true, // Enable auto-fix
      preferences: { 
        privacyMode: 'local-only',
        maxIssues: 20 
      }
    }, {
      headers: { 
        'X-API-Key': 'test-api-key', 
        'Content-Type': 'application/json' 
      }
    });

    const result = validateResponse.data.data || validateResponse.data;
    console.log('   Issues found:', result.issues?.length || 0);
    console.log('   Fixable issues:', result.issues?.filter(i => i.suggestedFix)?.length || 0);
    
    if (result.issues && result.issues.length > 0) {
      console.log('\n🐛 ISSUES DETECTED:');
      result.issues.forEach((issue, i) => {
        const hasfix = issue.suggestedFix ? '🔧 FIXABLE' : '❌ Manual';
        console.log(`   ${i+1}. [${issue.severity}] ${issue.message} - ${hasfix}`);
        console.log(`      Rule: ${issue.ruleId} | Line: ${issue.range?.startLine}`);
      });
    }

    console.log('\n⚙️ Step 3: Enabling auto-fix mode...');
    const enableResponse = await axios.post('http://localhost:3000/api/v1/auto-fix/enable', {
      watchPaths: [__dirname]
    }, {
      headers: { 
        'X-API-Key': 'test-api-key', 
        'Content-Type': 'application/json' 
      }
    });

    if (enableResponse.data.success) {
      console.log('   ✅ Auto-fix mode enabled');
    } else {
      console.log('   ❌ Failed to enable auto-fix mode');
      return;
    }

    console.log('\n🔄 Step 4: Checking auto-fix status...');
    const statusResponse = await axios.get('http://localhost:3000/api/v1/auto-fix/status', {
      headers: { 'X-API-Key': 'test-api-key' }
    });

    console.log('   Auto mode:', statusResponse.data.autoMode);
    console.log('   Queue pending:', statusResponse.data.queueStatus?.pending || 0);

    console.log('\n⏳ Step 5: Waiting for auto-fix to process (5 seconds)...');
    await new Promise(resolve => setTimeout(resolve, 5000));

    console.log('\n📋 Step 6: Checking fix history...');
    const historyResponse = await axios.get('http://localhost:3000/api/v1/auto-fix/history', {
      params: { file: testFile },
      headers: { 'X-API-Key': 'test-api-key' }
    });

    if (historyResponse.data.history && historyResponse.data.history.length > 0) {
      console.log('   ✅ Fixes applied:', historyResponse.data.history.length);
      historyResponse.data.history.forEach((fix, i) => {
        console.log(`   ${i+1}. Fixed: ${fix.issue?.message || 'Unknown issue'}`);
        console.log(`      Confidence: ${fix.confidence}`);
        console.log(`      Applied: ${fix.applied ? 'Yes' : 'No'}`);
      });
    } else {
      console.log('   ⚠️ No fixes recorded yet');
    }

    console.log('\n📖 Step 7: Reading file to see if changes were applied...');
    try {
      const fixedContent = await fs.readFile(testFile, 'utf8');
      console.log('   File content after auto-fix:');
      console.log('   ' + '-'.repeat(40));
      console.log(fixedContent.split('\n').map((line, i) => `   ${i+1:2}: ${line}`).join('\n'));
      console.log('   ' + '-'.repeat(40));

      // Compare with original
      const changes = fixedContent !== buggyCode;
      if (changes) {
        console.log('   ✅ File was modified by auto-fix!');
      } else {
        console.log('   ⚠️ File unchanged - auto-fix may not have run');
      }
    } catch (err) {
      console.log('   ❌ Could not read fixed file:', err.message);
    }

    console.log('\n🔄 Step 8: Re-validating fixed file...');
    const fixedContent = await fs.readFile(testFile, 'utf8');
    const revalidateResponse = await axios.post('http://localhost:3000/api/v1/validate/sync', {
      content: fixedContent,
      fileName: 'auto-fix-test.js',
      language: 'javascript',
      preferences: { 
        privacyMode: 'local-only',
        maxIssues: 20 
      }
    }, {
      headers: { 
        'X-API-Key': 'test-api-key', 
        'Content-Type': 'application/json' 
      }
    });

    const revalidateResult = revalidateResponse.data.data || revalidateResponse.data;
    const remainingIssues = revalidateResult.issues?.length || 0;
    const originalIssues = result.issues?.length || 0;

    console.log('   Issues before fix:', originalIssues);
    console.log('   Issues after fix:', remainingIssues);
    console.log('   Issues resolved:', Math.max(0, originalIssues - remainingIssues));

    if (remainingIssues < originalIssues) {
      console.log('   ✅ Auto-fix successfully reduced issues!');
    } else if (remainingIssues === 0) {
      console.log('   🎉 All issues fixed automatically!');
    } else {
      console.log('   ⚠️ No improvement detected');
    }

    console.log('\n🧹 Step 9: Disabling auto-fix and cleanup...');
    await axios.post('http://localhost:3000/api/v1/auto-fix/disable', {}, {
      headers: { 'X-API-Key': 'test-api-key' }
    });

    // Clean up test file
    await fs.unlink(testFile);
    console.log('   ✅ Cleanup complete');

    console.log('\n' + '='.repeat(60));
    console.log('🎯 AUTO-FIX TEST COMPLETE');
    console.log('This demonstrates the core value proposition:');
    console.log('AI-generated code → Auto-validation → Auto-fix → Production-ready!');

  } catch (error) {
    console.error('❌ Auto-fix test failed:', error.response?.data || error.message);
    
    // Cleanup on error
    try {
      await fs.unlink(path.join(__dirname, 'auto-fix-test.js'));
    } catch {}
  }
}

testAutoFixReal();
