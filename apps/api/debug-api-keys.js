#!/usr/bin/env node
/**
 * Debug API key issues
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

console.log('\n🔍 API KEY DEBUG\n');

// Check what keys are loaded
const claudeKey = process.env.ANTHROPIC_API_KEY;
const openaiKey = process.env.OPENAI_API_KEY;
const groqKey = process.env.GROQ_API_KEY;

console.log('ANTHROPIC_API_KEY:');
console.log('  Exists:', !!claudeKey);
if (claudeKey) {
  console.log('  Length:', claudeKey.length);
  console.log('  Starts with:', claudeKey.substring(0, 20) + '...');
  console.log('  Ends with:', '...' + claudeKey.substring(claudeKey.length - 10));
  console.log('  Has whitespace:', claudeKey !== claudeKey.trim());
  console.log('  Full key (first 50 chars):', claudeKey.substring(0, 50));
}

console.log('\nOPENAI_API_KEY:');
console.log('  Exists:', !!openaiKey);
if (openaiKey) {
  console.log('  Length:', openaiKey.length);
  console.log('  Value:', openaiKey === 'your_openai_api_key' ? 'PLACEHOLDER - NOT REAL' : openaiKey.substring(0, 20) + '...');
}

console.log('\nGROQ_API_KEY:');
console.log('  Exists:', !!groqKey);
if (groqKey) {
  console.log('  Length:', groqKey.length);
  console.log('  Starts with:', groqKey.substring(0, 10) + '...');
}

// Try to initialize Anthropic
console.log('\n🤖 Testing Anthropic SDK...');
try {
  const Anthropic = require('@anthropic-ai/sdk');
  const client = new Anthropic({
    apiKey: claudeKey
  });
  console.log('  ✅ Anthropic client created');
  console.log('  Checking available API...');
  
  // Check which API is available
  const hasMessagesAPI = client.messages && typeof client.messages.create === 'function';
  const hasCompletionsAPI = client.completions && typeof client.completions.create === 'function';
  
  console.log('  Messages API:', hasMessagesAPI ? '✅ Available' : '❌ Not available');
  console.log('  Completions API:', hasCompletionsAPI ? '✅ Available' : '❌ Not available');
  
  if (!hasMessagesAPI && !hasCompletionsAPI) {
    console.log('  ❌ ERROR: Neither messages nor completions API available!');
    console.log('     → SDK may be corrupted or incompatible version');
  } else {
    console.log('  Testing simple request...');
    
    // Test with appropriate API
    let testPromise;
    if (hasMessagesAPI) {
      testPromise = client.messages.create({
        model: 'claude-3-5-sonnet-20241022',
        max_tokens: 10,
        messages: [{ role: 'user', content: 'Hi' }]
      });
    } else {
      testPromise = client.completions.create({
        model: 'claude-3-5-sonnet-20241022',
        max_tokens_to_sample: 10,
        prompt: 'Human: Hi\n\nAssistant:'
      });
    }
    
    testPromise.then(() => {
      console.log('  ✅ API KEY WORKS!');
    }).catch(err => {
      console.log('  ❌ API Error:', err.message);
      if (err.message.includes('invalid x-api-key')) {
        console.log('     → The API key is invalid or expired');
        console.log('     → Check your Anthropic console: https://console.anthropic.com/');
      }
    });
  }
  
} catch (err) {
  console.log('  ❌ SDK Error:', err.message);
}

console.log('\n');
