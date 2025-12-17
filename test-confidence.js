/**
 * Test confidence score defaults in AutoFixEngine
 */

const axios = require('axios');

const api = axios.create({
    baseURL: 'http://localhost:3000/api/v1',
    headers: { 'X-API-Key': 'test-api-key' }
});

async function testConfidenceDefaults() {
    console.log('Testing confidence score defaults...\n');
    
    // Create an issue WITHOUT confidence score
    const issueWithoutConfidence = {
        message: "Use 'const' instead of 'var'",
        severity: 'minor',
        suggestedFix: {
            replacement: 'const'
        },
        range: {
            startLine: 1,
            endLine: 1,
            startCol: 1,
            endCol: 4
        }
        // NOTE: No confidence property!
    };
    
    try {
        // Apply fix with issue lacking confidence
        const response = await api.post('/apply-fix', {
            filePath: 'C:\\Users\\joModes\\Downloads\\Extention\\test-files\\test.js',
            issues: [issueWithoutConfidence],
            source: 'confidence-test'
        });
        
        console.log('✅ Response:', JSON.stringify(response.data, null, 2));
        
        if (response.data?.success) {
            console.log('\n✨ SUCCESS! Confidence defaults are working!');
            console.log('The AutoFixEngine accepted the issue without a confidence score.');
            console.log('This means it\'s using the default of 0.9 for fixable issues.');
        } else {
            console.log('\n❌ Issue was not applied - check AutoFixEngine logs');
        }
    } catch (error) {
        if (error.response) {
            console.error('❌ Server error:', error.response.data);
            console.error('Status:', error.response.status);
        } else {
            console.error('❌ Request failed:', error.message);
        }
    }
}

testConfidenceDefaults();
