#!/usr/bin/env node
/**
 * Minimal AI validation test - direct API call
 */

const fs = require('fs');
const path = require('path');

// Load environment
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const { OpenAI } = require('openai');

// Create client (uses Groq via OPENAI_BASE_URL)
const client = new OpenAI({
  apiKey: process.env.GROQ_API_KEY || process.env.OPENAI_API_KEY,
  baseURL: process.env.OPENAI_BASE_URL || 'https://api.groq.com/openai/v1'
});

// Simple prompt - no complex instructions
const SIMPLE_PROMPT = `Analyze this TypeScript code for bugs. Be specific and quote exact problematic code.

CODE:
\`\`\`typescript
{CODE}
\`\`\`

Report ONLY real bugs that cause crashes or wrong behavior.
Format: JSON array with {line, code, issue, severity}`;

// Strict prompt - demands evidence
const STRICT_PROMPT = `You are analyzing TypeScript code. Follow these rules EXACTLY:

1. Quote the EXACT problematic code (minimum 2 lines)
2. Explain WHY it's wrong with specific failure scenario
3. NO generic statements like "could lead to" or "potential issues"
4. If unsure, return empty array
5. Check line numbers carefully

CODE TO ANALYZE:
\`\`\`typescript
{CODE}
\`\`\`

Return ONLY JSON:
{
  "issues": [
    {
      "line": number,
      "code": "exact code quoted",
      "issue": "specific explanation",
      "severity": "critical|major|minor"
    }
  ]
}`;

async function validateFile(filePath, useStrict = false) {
  console.log('\n' + '='.repeat(80));
  console.log(`🔍 Minimal AI Validation: ${path.basename(filePath)}`);
  console.log(`📝 Prompt type: ${useStrict ? 'STRICT' : 'SIMPLE'}`);
  console.log('='.repeat(80));

  const content = fs.readFileSync(filePath, 'utf-8');
  console.log(`📄 File size: ${content.length} chars`);

  const prompt = (useStrict ? STRICT_PROMPT : SIMPLE_PROMPT).replace('{CODE}', content);

  const startTime = Date.now();
  
  try {
    const completion = await client.chat.completions.create({
      model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
      messages: [
        { role: 'system', content: 'You are a code reviewer. Be precise and factual.' },
        { role: 'user', content: prompt }
      ],
      temperature: 0.1,
      max_tokens: 2000,
      response_format: { type: 'json_object' }
    });

    const duration = Date.now() - startTime;
    const tokensUsed = completion.usage?.total_tokens || 0;
    const response = completion.choices[0]?.message?.content;

    console.log(`\n⏱️  Duration: ${duration}ms`);
    console.log(`🪙 Tokens: ${tokensUsed}`);
    console.log(`\n🤖 AI Response:`);
    console.log(response);

    // Parse and validate
    const parsed = JSON.parse(response);
    const issues = parsed.issues || [];
    
    console.log(`\n📊 Found ${issues.length} issues`);
    
    // Verify each issue against actual code
    console.log('\n🔍 Verification:');
    issues.forEach((issue, idx) => {
      const lineNum = issue.line || issue.startLine;
      const lines = content.split('\n');
      const actualLine = lines[lineNum - 1]?.trim();
      const claimedCode = issue.code || issue.problemCode;
      
      console.log(`\n${idx + 1}. Line ${lineNum} [${issue.severity}]`);
      console.log(`   Claimed: ${claimedCode?.substring(0, 60)}...`);
      console.log(`   Actual:  ${actualLine?.substring(0, 60)}...`);
      
      // Check if code matches
      const match = actualLine && claimedCode && actualLine.includes(claimedCode.substring(0, 20));
      console.log(`   ✅ Line exists: ${actualLine ? 'YES' : 'NO'}`);
      console.log(`   ✅ Code match: ${match ? 'YES' : 'NO'}`);
    });

  } catch (error) {
    console.error('❌ Error:', error.message);
    if (error.response?.data) {
      console.error('API Error:', error.response.data);
    }
  }
}

// Run test
const testFile = process.argv[2] || '../../packages/shared/src/utils/diff.ts';
const useStrict = process.argv.includes('--strict');

validateFile(testFile, useStrict).catch(console.error);
