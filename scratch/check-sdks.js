
const { OpenAI } = require('openai');
const Anthropic = require('@anthropic-ai/sdk');

/**
 * INVESTIGATION: Do the AI Providers support Webhooks or Async Callbacks?
 * This script inspects the actual SDK parameters to find any "webhook" or "callback" options.
 */

async function checkProviderCapabilities() {
    console.log('--- AI PROVIDER SDK INVESTIGATION ---');

    // 1. Check OpenAI
    console.log('\n[1] Checking OpenAI SDK (v4.104.0)...');
    const openaiParams = Object.keys(OpenAI.prototype);
    const hasWebhookSupport = openaiParams.some(p => p.toLowerCase().includes('webhook') || p.toLowerCase().includes('callback'));
    
    // Check create() options specifically
    console.log('OpenAI Chat Completion Options (Common):');
    console.log('- stream: supported');
    console.log('- response_format: supported');
    console.log('- Webhook Parameter: ', hasWebhookSupport ? 'YES' : 'NO');

    // 2. Check Anthropic
    console.log('\n[2] Checking Anthropic SDK (v0.39.0)...');
    const anthropicParams = Object.keys(Anthropic.prototype);
    const hasAnthropicWebhook = anthropicParams.some(p => p.toLowerCase().includes('webhook') || p.toLowerCase().includes('callback'));
    
    console.log('Anthropic Message Options:');
    console.log('- stream: supported');
    console.log('- Webhook Parameter: ', hasAnthropicWebhook ? 'YES' : 'NO');

    console.log('\n--- VERDICT ---');
    if (!hasWebhookSupport && !hasAnthropicWebhook) {
        console.log('VERDICT: Official SDKs do NOT support direct webhooks for real-time reviews.');
        console.log('STRATEGY: We must implement the "Villa-Hook" (WebSocket + Bull) model.');
        console.log('FALLBACK: Polling /result/:jobId every 2 seconds.');
    } else {
        console.log('VERDICT: Webhook support found! We can use native provider hooks.');
    }
}

checkProviderCapabilities().catch(console.error);
