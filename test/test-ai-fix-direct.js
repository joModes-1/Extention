// Test script to verify AI Fix Engine works with direct fixes (no API key)
const { AIFixEngine } = require('../apps/api/dist/services/autostart');
const fs = require('fs').promises;
const path = require('path');

async function testDirectFixes() {
    console.log('🧪 Testing AI Fix Engine with direct fixes (no API key)...\n');
    
    // Create test file
    const testFile = path.join(__dirname, 'test-file.js');
    const testContent = `var x = 10;
if (x == 10) {
    console.log("test")
}`;
    
    await fs.writeFile(testFile, testContent, 'utf-8');
    console.log('📝 Created test file with issues');
    
    // Create AI Fix Engine instance (no API key)
    const engine = new AIFixEngine({
        // No apiKey provided - should work with direct fixes
    });
    
    // Create issues with suggestedFix (like validators provide)
    const issues = [
        {
            message: 'Use const instead of var',
            range: { startLine: 1, startCol: 1, endLine: 1, endCol: 11 },
            suggestedFix: 'const x = 10;'
        },
        {
            message: 'Use === instead of ==',
            range: { startLine: 2, startCol: 1, endLine: 2, endCol: 13 },
            suggestedFix: 'if (x === 10) {'
        },
        {
            message: 'Missing semicolon',
            range: { startLine: 3, startCol: 1, endLine: 3, endCol: 24 },
            suggestedFix: '    console.log("test");'
        }
    ];
    
    console.log('🔧 Issues to fix:', issues.length);
    issues.forEach((issue, i) => {
        console.log(`   ${i + 1}. ${issue.message}`);
    });
    
    // Apply fixes
    console.log('\n🤖 Applying fixes...');
    const result = await engine.applyAIFixes({
        file: testFile,
        content: testContent,
        issues: issues,
        language: 'javascript'
    });
    
    console.log('\n📊 Result:');
    console.log('   Success:', result.success);
    console.log('   Issues fixed:', result.issuesFixed || 0);
    console.log('   Error:', result.error || 'None');
    
    if (result.success) {
        const fixedContent = await fs.readFile(testFile, 'utf-8');
        console.log('\n✅ Fixed content:');
        console.log('-------------------');
        console.log(fixedContent);
        console.log('-------------------');
        
        // Verify fixes were applied
        const hasConst = fixedContent.includes('const x = 10');
        const hasTripleEquals = fixedContent.includes('x === 10');
        const hasSemicolon = fixedContent.includes('console.log("test");');
        
        console.log('\n🔍 Verification:');
        console.log('   const instead of var:', hasConst ? '✅' : '❌');
        console.log('   === instead of ==:', hasTripleEquals ? '✅' : '❌');
        console.log('   semicolon added:', hasSemicolon ? '✅' : '❌');
        
        if (hasConst && hasTripleEquals && hasSemicolon) {
            console.log('\n🎉 SUCCESS! All fixes applied without API key!');
        } else {
            console.log('\n⚠️ Some fixes were not applied correctly');
        }
    } else {
        console.log('\n❌ FAILED! Fix was blocked:', result.error);
        console.log('This is the bug - fixes with suggestedFix should work without API key!');
    }
    
    // Cleanup
    await fs.unlink(testFile).catch(() => {});
}

testDirectFixes().catch(console.error);
