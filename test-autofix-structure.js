const axios = require('axios');
const fs = require('fs');
const path = require('path');

async function testAutoFixStructure() {
    console.log('🧪 Testing AutoFixEngine structure preservation...\n');
    
    const testFile = path.join(__dirname, 'packages', 'validators', 'test-fixed.js');
    const originalContent = fs.readFileSync(testFile, 'utf-8');
    
    console.log('📄 Original file content:');
    console.log('---');
    console.log(originalContent);
    console.log('---\n');
    
    try {
        // Step 1: Validate the file to get issues
        console.log('🔍 Step 1: Validating file to get issues...');
        const validateResponse = await axios.post('http://localhost:3001/api/v1/validate/sync', {
            content: originalContent,
            fileName: testFile,
            language: 'javascript',
            userId: 'test-user',
            userPlan: 'pro'
        });
        
        const issues = validateResponse.data.issues || [];
        console.log(`   Found ${issues.length} issues`);
        
        if (issues.length === 0) {
            console.log('✅ No issues found - test complete');
            return;
        }
        
        // Step 2: Apply fixes
        console.log('\n🔧 Step 2: Applying fixes...');
        const fixResponse = await axios.post('http://localhost:3001/api/v1/apply-fix', {
            filePath: testFile,
            issues: issues,
            mode: 'sequential',
            source: 'test-script'
        });
        
        if (fixResponse.data.success) {
            console.log(`   ✅ Applied ${fixResponse.data.data.fixesApplied} fixes`);
        } else {
            console.log(`   ❌ Fix failed: ${fixResponse.data.error}`);
            return;
        }
        
        // Step 3: Check the result
        console.log('\n📄 Step 3: Checking fixed file content...');
        const fixedContent = fs.readFileSync(testFile, 'utf-8');
        
        console.log('---');
        console.log(fixedContent);
        console.log('---\n');
        
        // Verify structure is preserved
        const originalLines = originalContent.split('\n').length;
        const fixedLines = fixedContent.split('\n').length;
        
        console.log(`📊 Structure Analysis:`);
        console.log(`   Original lines: ${originalLines}`);
        console.log(`   Fixed lines: ${fixedLines}`);
        
        if (fixedLines === 1 && originalLines > 10) {
            console.log('❌ STRUCTURE COLLAPSED - Fix failed!');
        } else if (fixedLines > 5) {
            console.log('✅ STRUCTURE PRESERVED - Fix successful!');
        } else {
            console.log('⚠️ STRUCTURE PARTIALLY PRESERVED - Needs review');
        }
        
        // Restore original content for next test
        fs.writeFileSync(testFile, originalContent);
        console.log('\n🔄 Restored original content for next test');
        
    } catch (error) {
        console.error('❌ Test failed:', error.message);
        if (error.response) {
            console.error('   Response:', error.response.data);
        }
    }
}

// Run the test
testAutoFixStructure().catch(console.error);
