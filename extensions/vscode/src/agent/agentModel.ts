/**
 * Which endpoint, key and model Villa's agent uses. Free of `vscode` so it is unit-tested.
 *
 * Order (first hit wins):
 *   key:   BYOK key (/byok, stored encrypted)  →  env VILLA_AGENT_API_KEY
 *   url:   aiValidator.agentBaseUrl  →  env VILLA_AGENT_BASE_URL  →  the BYOK provider's URL
 *   model: scanModel / chatModel (when set)  →  aiValidator.model  →  env VILLA_AGENT_MODEL
 */
import type { AgentModel } from './villaAgent';

/** OpenAI-compatible /chat/completions base URLs for the providers /byok offers. */
export const PROVIDER_BASE_URLS: Record<string, string> = {
    openrouter: 'https://openrouter.ai/api/v1',
    openai: 'https://api.openai.com/v1',
    anthropic: 'https://api.anthropic.com/v1',
    deepseek: 'https://api.deepseek.com/v1',
    groq: 'https://api.groq.com/openai/v1',
    together: 'https://api.together.xyz/v1',
    mistral: 'https://api.mistral.ai/v1',
    xai: 'https://api.x.ai/v1',
    gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
    google: 'https://generativelanguage.googleapis.com/v1beta/openai',
    tokenharbor: 'https://tokenharbor.ai/v1',
    dahl: 'https://inference.dahl.global/v1',
    nvidia: 'https://integrate.api.nvidia.com/v1',
};

/** A sensible model when nothing is configured, per provider. */
const PROVIDER_DEFAULT_MODEL: Record<string, string> = {
    openrouter: 'deepseek/deepseek-chat-v3.1',
    openai: 'gpt-4.1-mini',
    anthropic: 'claude-sonnet-5-5',
    deepseek: 'deepseek-chat',
};

export interface ModelInputs {
    kind: 'scan' | 'chat';
    byokKey: string;
    provider: string;
    agentBaseUrl: string;
    scanModel: string;
    /** Only pass a chatModel the user set explicitly — the shipped default is an OpenRouter id. */
    chatModel: string;
    model: string;
    env: Record<string, string | undefined>;
}

export function resolveAgentModel(i: ModelInputs): AgentModel | { error: string } {
    const env = i.env;
    const provider = (i.provider || '').trim().toLowerCase();
    let apiKey = (i.byokKey || '').trim();
    let source: 'byok' | 'env' | '' = apiKey ? 'byok' : '';
    if (!apiKey && env.VILLA_AGENT_API_KEY) { apiKey = env.VILLA_AGENT_API_KEY.trim(); source = 'env'; }
    if (!apiKey) {
        return { error: 'No AI key set. Run /byok to add your provider key (OpenRouter, OpenAI, DeepSeek…), then retry.' };
    }

    let baseUrl = (i.agentBaseUrl || '').trim() || (env.VILLA_AGENT_BASE_URL || '').trim();
    if (!baseUrl) {
        if (provider && PROVIDER_BASE_URLS[provider]) baseUrl = PROVIDER_BASE_URLS[provider];
        else if (/^sk-or-/.test(apiKey)) baseUrl = PROVIDER_BASE_URLS.openrouter;
        else if (/^sk-ant-/.test(apiKey)) baseUrl = PROVIDER_BASE_URLS.anthropic;
        else baseUrl = PROVIDER_BASE_URLS.openrouter;
    }

    const isOpenRouter = /openrouter\.ai/i.test(baseUrl);
    const preferred = i.kind === 'scan' ? (i.scanModel || '').trim() : (i.chatModel || '').trim();
    const providerKey = Object.keys(PROVIDER_BASE_URLS).find((k) => PROVIDER_BASE_URLS[k] === baseUrl) || provider;
    const model =
        preferred ||
        (i.model || '').trim() ||
        (env.VILLA_AGENT_MODEL || '').trim() ||
        PROVIDER_DEFAULT_MODEL[providerKey] ||
        (isOpenRouter ? PROVIDER_DEFAULT_MODEL.openrouter : '');
    if (!model) {
        return { error: `No model set for ${baseUrl}. Set aiValidator.${i.kind === 'scan' ? 'scanModel' : 'model'} in Settings.` };
    }
    return { baseUrl, apiKey, model };
}

/** The server's masked form of a key ("...9c10", "****") — useless for calling a provider. */
export function isMaskedKey(key: string | undefined | null): boolean {
    const k = String(key ?? '').trim();
    return !!k && (/^\.{3}/.test(k) || /\*{3}/.test(k) || /[•…]/.test(k) || k.length < 12);
}
