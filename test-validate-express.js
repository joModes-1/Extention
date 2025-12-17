const fs = require('fs').promises;
const axios = require('axios');

async function testBrokenExpressCode() {
  const API_URL = 'http://localhost:3000/api/v1';
  
  console.log('\n🧪 Testing AI Validator with broken Express code\n');
  console.log('=' .repeat(50));
  
  try {
    // Read the broken Express code
    const content = await fs.readFile('./test-express-broken.js', 'utf-8');
    console.log('📄 Loaded test file (broken Express app)\n');
    
    // Send to validation API with AI enabled
    console.log('📤 Sending to validation API with AI enabled...\n');
    const response = await axios.post(`${API_URL}/validate/sync`, {
      content: content,
      fileName: 'test-express.js',
      language: 'javascript',
      preferences: {
        privacyMode: 'third-party-allowed', // Enable AI validators
        maxIssues: 100
      }
    });
    
    const result = response.data;
    console.log(`✅ Validation completed\n`);
    
    // Debug: check what we got
    if (!result.issues) {
      console.log('⚠️ No issues array in response. Got:', JSON.stringify(result, null, 2));
      return;
    }
    
    console.log(`📊 Found ${result.issues.length} issues\n`);
    
    // Count issues with fixes
    const fixableIssues = result.issues.filter(issue => issue.suggestedFix);
    console.log(`🔧 ${fixableIssues.length} issues have suggested fixes\n`);
    
    // Show first 5 issues
    console.log('📋 First 5 issues found:');
    console.log('-' .repeat(50));
    
    for (let i = 0; i < Math.min(5, result.issues.length); i++) {
      const issue = result.issues[i];
      console.log(`\n${i + 1}. ${issue.message}`);
      console.log(`   Severity: ${issue.severity}`);
      console.log(`   Line: ${issue.range?.startLine || 'N/A'}`);
      
      if (issue.suggestedFix) {
        const fix = issue.suggestedFix.replacement;
        // Show only first 100 chars of fix to see if it's targeted or a rewrite
        const fixPreview = fix.length > 100 ? fix.substring(0, 100) + '...' : fix;
        console.log(`   Fix: ${fixPreview}`);
        
        // Check if this looks like a full rewrite
        const fixLines = fix.split('\n').length;
        if (fixLines > 10) {
          console.log(`   ⚠️ WARNING: Fix has ${fixLines} lines - might be a rewrite!`);
        } else {
          console.log(`✅ Fix is targeted (${fixLines} lines)`);
        }
      }
    }
    
    // Now test applying fixes
    console.log('\n' + '=' .repeat(50));
    console.log('\n🚀 Testing Auto-Fix application...\n');
    
    // Save test file temporarily
    const testPath = './test-express-temp.js';
    await fs.writeFile(testPath, content);
    console.log(`📝 Created temporary file: ${testPath}\n`);
    
    // Send fixable issues to auto-fix endpoint
    const fixableData = {
      file: testPath,
      issues: fixableIssues
    };
    
    console.log(`📤 Sending ${fixableIssues.length} fixes to AutoFixEngine...\n`);
    
    try {
      const fixResponse = await axios.post(`${API_URL}/apply-fix`, fixableData);
      console.log('✅ Auto-fix request completed');
      
      // Wait a bit for file to be updated
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      // Read the fixed file
      const fixedContent = await fs.readFile(testPath, 'utf-8');
      
      // Compare sizes
      const originalLines = content.split('\n').length;
      const fixedLines = fixedContent.split('\n').length;
      
      console.log(`\n📊 File comparison:`);
      console.log(`   Original: ${originalLines} lines`);
      console.log(`   Fixed: ${fixedLines} lines`);
      
      const percentChange = Math.abs((fixedLines - originalLines) / originalLines * 100);
      
      if (percentChange > 50) {
        console.log(`\n❌ FILE WAS REWRITTEN! (${percentChange.toFixed(0)}% change)`);
        console.log('The AI validator is still doing full rewrites!');
      } else if (fixedLines === originalLines || Math.abs(fixedLines - originalLines) < 10) {
        console.log(`\n✅ TARGETED FIXES APPLIED! (${percentChange.toFixed(0)}% change)`);
        console.log('The fixes are properly targeted, not full rewrites!');
      } else {
        console.log(`\n⚠️ Moderate changes (${percentChange.toFixed(0)}% change)`);
      }
      
      // Clean up
      await fs.unlink(testPath);
      console.log('\n🧹 Cleaned up temporary file');
      
    } catch (fixError) {
      console.error('\n❌ Auto-fix failed:', fixError.message);
    }
    
  } catch (error) {
    console.error('\n❌ Test failed:', error.message);
    if (error.response) {
      console.error('Response:', error.response.data);
    }
  }
  
  console.log('\n' + '=' .repeat(50));
  console.log('\n✨ Test completed!\n');
}

// Run the test
testBrokenExpressCode().catch(console.error);
