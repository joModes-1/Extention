const axios = require('axios');
const fs = require('fs').promises;
const path = require('path');

const API_URL = 'http://localhost:3000/api/v1';
const API_KEY = 'test-api-key';

async function diagnoseAutoFix() {
  const issues = [];
  let step = 0;
  
  try {
    step = 1;
    try {
      const health = await axios.get('http://localhost:3000/health', { timeout: 3000 });
    } catch (error) {
      issues.push('❌ API Server is not running or not accessible');
    }
    
    step = 2;
    try {
      const authTest = await axios.get(`${API_URL}/health`, {
        headers: { 'X-API-Key': API_KEY },
        timeout: 3000
      });
    } catch (error) {
      if (error.response?.status === 401) {
        issues.push('❌ API Key authentication failed');
      }
    }
    
    step = 3;
    try {
      const testValidation = await axios.post(`${API_URL}/validate/sync`, {
        content: 'console.log("test");',
        fileName: 'test.js',
        language: 'javascript'
      }, {
        headers: { 'X-API-Key': API_KEY },
        timeout: 10000
      });
      
      const result = testValidation.data.data || testValidation.data;
      if (result.issues?.length > 0) {
        const fixableIssues = result.issues.filter(i => i.suggestedFix);
        if (fixableIssues.length === 0) {
          issues.push('⚠️ Validators found issues but none have suggested fixes');
        }
      }
    } catch (error) {
      issues.push('❌ Validation system not working');
    }
    
    step = 4;
    try {
      const status = await axios.get(`${API_URL}/auto-fix/status`, {
        headers: { 'X-API-Key': API_KEY }
      });
      
      if (status.data.queueStatus?.mode !== 'auto') {
        issues.push('⚠️ AutoFixEngine is not in auto mode');
      }
    } catch (error) {
      issues.push('❌ AutoFixEngine not accessible');
    }
    
    step = 5;
    const testFile = path.join(process.cwd(), 'test-write-permissions.tmp');
    try {
      await fs.writeFile(testFile, 'test content', 'utf-8');
      await fs.readFile(testFile, 'utf-8');
      await fs.unlink(testFile);
    } catch (error) {
      issues.push('❌ File write permissions denied');
    }
    
    step = 6;
    const testCode = 'console.log("test"); let x = 10; if (x === "10") { console.log("bad"); }';
    const testFilePath = path.join(process.cwd(), 'test-autofix-flow.js');
    
    try {
      await fs.writeFile(testFilePath, testCode, 'utf-8');
      
      const validation = await axios.post(`${API_URL}/validate/sync`, {
        content: testCode,
        fileName: testFilePath,
        language: 'javascript'
      }, { headers: { 'X-API-Key': API_KEY } });
      
      const validationIssues = validation.data.data?.issues || validation.data.issues || [];
      const fixableIssues = validationIssues.filter(i => i.suggestedFix);
      
      if (fixableIssues.length > 0) {
        const fixResult = await axios.post(`${API_URL}/apply-fix`, {
          filePath: testFilePath,
          issues: fixableIssues,
          mode: 'sequential',
          source: 'test'
        }, { headers: { 'X-API-Key': API_KEY } });
        
        if (!fixResult.data.success) {
          issues.push('❌ Auto-fix failed: ' + (fixResult.data.error || 'Unknown error'));
        } else {
          const modifiedContent = await fs.readFile(testFilePath, 'utf-8');
          if (modifiedContent === testCode) {
            issues.push('⚠️ Auto-fix claimed success but file was not modified');
          }
        }
      } else {
        issues.push('⚠️ No fixable issues found in test code');
      }
      
      await fs.unlink(testFilePath).catch(() => {});
      
    } catch (error) {
      issues.push('❌ Complete auto-fix flow failed');
      await fs.unlink(testFilePath).catch(() => {});
    }
    
  } catch (error) {
    issues.push(`💥 Diagnosis failed at step ${step}: ${error.message}`);
  }
  
  const summary = '='.repeat(50) + '\n📋 DIAGNOSIS SUMMARY\n' + '='.repeat(50);
  
  if (issues.length === 0) {
    return '🎉 AUTO-FIX SYSTEM IS WORKING!';
  } else {
    let result = `❌ Found ${issues.length} issues:\n`;
    issues.forEach((issue, i) => {
      result += `${i + 1}. ${issue}\n`;
    });
    
    result += '\n🔧 RECOMMENDED ACTIONS:\n';
    if (issues.some(i => i.includes('Server'))) {
      result += '1. Start the API server: cd apps/api && npm run dev\n';
    }
    if (issues.some(i => i.includes('auto mode'))) {
      result += '2. Enable auto-fix: POST /api/v1/auto-fix/enable\n';
    }
    if (issues.some(i => i.includes('suggested fixes'))) {
      result += '3. Check validator configuration and confidence scores\n';
    }
    if (issues.some(i => i.includes('permissions'))) {
      result += '4. Check file/folder permissions\n';
    }
    return summary + result;
  }
}

diagnoseAutoFix().then(result => {
  console.log(result);
}).catch(error => {
  console.error(error);
});