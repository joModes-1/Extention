// Test that AI Fix Engine properly validates line numbers
const { AIFixEngine } = require('../apps/api/dist/services/autostart');

async function testLineValidation() {
    console.log('🧪 Testing line number validation...\n');
    
    // Create AI Fix Engine instance
    const engine = new AIFixEngine({
        // No API key - using direct fixes
    });
    
    // Test 1: Empty file with issues for non-existent lines
    console.log('📝 Test 1: Empty file with issues for lines that don\'t exist');
    const emptyContent = '';  // Empty file
    const issuesForNonExistentLines = [
        {
            message: 'Missing semicolon',
            range: { startLine: 2, startCol: 1, endLine: 2, endCol: 10 },
            suggestedFix: 'let x = 5;'
        },
        {
            message: 'Use === instead of ==',
            range: { startLine: 7, startCol: 1, endLine: 7, endCol: 13 },
            suggestedFix: 'if (x === 5) {'
        },
        {
            message: 'Use const instead of var',
            range: { startLine: 18, startCol: 1, endLine: 18, endCol: 20 },
            suggestedFix: 'const name = "test";'
        }
    ];
    
    const result1 = await engine.applyAIFixes({
        file: 'test-empty.js',
        content: emptyContent,
        issues: issuesForNonExistentLines,
        language: 'javascript'
    });
    
    console.log('   Result:', result1.success ? '✅ Success' : '❌ Failed');
    console.log('   Issues fixed:', result1.issuesFixed || 0);
    console.log('   Expected: 0 (all lines are out of bounds)\n');
    
    // Test 2: File with 3 lines, issues for lines 1-5
    console.log('📝 Test 2: File with 3 lines, issues for lines 1-5');
    const threeLineContent = 'var x = 5\nvar y = 10\nconsole.log(x)';
    const mixedIssues = [
        {
            message: 'Use const instead of var (line 1)',
            range: { startLine: 1, startCol: 1, endLine: 1, endCol: 10 },
            suggestedFix: 'const x = 5'
        },
        {
            message: 'Use const instead of var (line 2)',
            range: { startLine: 2, startCol: 1, endLine: 2, endCol: 11 },
            suggestedFix: 'const y = 10'
        },
        {
            message: 'Missing semicolon (line 3)',
            range: { startLine: 3, startCol: 1, endLine: 3, endCol: 15 },
            suggestedFix: 'console.log(x);'
        },
        {
            message: 'Issue for line 4 (doesn\'t exist)',
            range: { startLine: 4, startCol: 1, endLine: 4, endCol: 10 },
            suggestedFix: 'some fix'
        },
        {
            message: 'Issue for line 5 (doesn\'t exist)',
            range: { startLine: 5, startCol: 1, endLine: 5, endCol: 10 },
            suggestedFix: 'another fix'
        }
    ];
    
    const result2 = await engine.applyAIFixes({
        file: 'test-mixed.js',
        content: threeLineContent,
        issues: mixedIssues,
        language: 'javascript'
    });
    
    console.log('   Result:', result2.success ? '✅ Success' : '❌ Failed');
    console.log('   Issues fixed:', result2.issuesFixed || 0);
    console.log('   Expected: 3 (only lines 1-3 exist)\n');
    
    if (result2.success && result2.fixedContent) {
        console.log('   Fixed content:');
        console.log('   --------------');
        result2.fixedContent.split('\n').forEach((line, i) => {
            console.log(`   ${i + 1}: ${line}`);
        });
        console.log('   --------------\n');
    }
    
    // Summary
    console.log('📊 Summary:');
    console.log('   Test 1 (empty file):', result1.issuesFixed === 0 ? '✅ PASS' : '❌ FAIL');
    console.log('   Test 2 (mixed issues):', result2.issuesFixed === 3 ? '✅ PASS' : '❌ FAIL');
    
    if (result1.issuesFixed === 0 && result2.issuesFixed === 3) {
        console.log('\n🎉 SUCCESS! Line validation is working correctly!');
        console.log('   The fix properly skips issues for lines that don\'t exist.');
    } else {
        console.log('\n❌ FAILURE! Line validation is not working as expected.');
    }
}

testLineValidation().catch(console.error);
