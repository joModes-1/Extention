import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireAdmin, AuthRequest } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { AppError } from '../middleware/errorHandler';
import { ModelProvider } from '../models/ModelProvider';
import { encrypt, maskKey } from '../utils/encryption';

const router: ReturnType<typeof Router> = Router();

const ProviderSchema = z.object({
  provider: z.enum(['openai', 'anthropic', 'google', 'azure', 'openrouter', 'custom']),
  name: z.string().min(1).max(80),
  apiKey: z.string().min(1),
  defaultModel: z.string().min(1).optional(),
  baseUrl: z.string().url().optional().or(z.literal(''))
});

const ListModelsSchema = z.object({
  provider: z.enum(['openai', 'anthropic', 'google', 'azure', 'openrouter', 'custom']),
  apiKey: z.string().min(1),
  baseUrl: z.string().url().optional().or(z.literal(''))
});

const TestSchema = z.object({
  provider: z.enum(['openai', 'anthropic', 'google', 'azure', 'openrouter', 'custom']),
  apiKey: z.string().min(1),
  model: z.string().min(1),
  baseUrl: z.string().url().optional().or(z.literal(''))
});

function mapProviderError(provider: string, status: number, body?: string) {
  console.error(`[mapProviderError] Provider: ${provider}, Status: ${status}, Body:`, body);
  
  if (status === 401 || status === 403) {
    // Check for specific provider error messages
    if (body?.includes('invalid') || body?.includes('Invalid') || body?.includes('authentication')) {
      return { code: 'INVALID_API_KEY', message: `Invalid ${provider} API key. Please check your key.` };
    }
    return { code: 'INVALID_API_KEY', message: 'Invalid API key' };
  }
  if (status === 404) return { code: 'MODEL_NOT_SUPPORTED', message: 'Model not found. Try another model.' };
  if (status === 400) {
    if (body?.includes('model') || body?.includes('Model')) {
      return { code: 'MODEL_NOT_SUPPORTED', message: 'Model not supported by this provider/key. Choose another model.' };
    }
    return { code: 'INVALID_REQUEST', message: `Bad request: ${body || 'Invalid parameters'}` };
  }
  return { code: 'PROVIDER_ERROR', message: `Provider request failed (${status}): ${body || 'Unknown error'}` };
}

// A-20: all outbound provider calls had no timeout — a slow provider held the Node worker.
const PROVIDER_TIMEOUT_MS = 15_000;

async function listModelsBestEffort(input: { provider: string; apiKey: string; baseUrl?: string }) {
  const provider = input.provider;

  // Best-effort implementations; may fail depending on account/permissions.
  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/models', {
      headers: { Authorization: `Bearer ${input.apiKey}` },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
    });
    if (!res.ok) throw { status: res.status };
    const json: any = await res.json();
    const ids = Array.isArray(json?.data) ? json.data.map((m: any) => m.id).filter(Boolean) : [];
    return ids;
  }

  // Anthropic: fetch models from API
  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/models', {
      headers: {
        'x-api-key': input.apiKey,
        'anthropic-version': '2023-06-01'
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
    });
    if (!res.ok) {
      const body = await res.text();
      console.error('[listModelsBestEffort] Anthropic error:', res.status, body);
      throw { status: res.status, body };
    }
    const json: any = await res.json();
    const ids = Array.isArray(json?.data) ? json.data.map((m: any) => m.id).filter(Boolean) : [];
    return ids;
  }

  // OpenRouter: fetch models from API (OpenAI-compatible)
  if (provider === 'openrouter') {
    const baseUrl = input.baseUrl?.trim() || 'https://openrouter.ai/api/v1';
    const res = await fetch(`${baseUrl}/models`, {
      headers: {
        'Authorization': `Bearer ${input.apiKey}`,
        'HTTP-Referer': 'https://dashboard.local',
        'X-Title': 'AI Validation Dashboard'
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
    });
    if (!res.ok) {
      const body = await res.text();
      console.error('[listModelsBestEffort] OpenRouter error:', res.status, body);
      throw { status: res.status, body };
    }
    const json: any = await res.json();
    // OpenRouter returns { data: [{ id, name, ... }] }
    const ids = Array.isArray(json?.data) ? json.data.map((m: any) => m.id).filter(Boolean) : [];
    return ids;
  }

  // Any OpenAI-compatible endpoint (TokenHarbor, DeepSeek, Groq, a local server...): GET {baseUrl}/models.
  if (provider === 'custom') {
    const baseUrl = (input.baseUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl) throw { status: 400, body: 'Base URL is required for an OpenAI-compatible provider.' };
    const res = await fetch(`${baseUrl}/models`, {
      headers: { 'Authorization': `Bearer ${input.apiKey}` },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
    });
    if (!res.ok) {
      const body = await res.text();
      console.error('[listModelsBestEffort] custom provider error:', res.status, body.slice(0, 300));
      throw { status: res.status, body };
    }
    const json: any = await res.json();
    const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : Array.isArray(json) ? json : [];
    return list.map((m: any) => (typeof m === 'string' ? m : m?.id || m?.name)).filter(Boolean);
  }

  return [];
}

async function testModelBestEffort(input: { provider: string; apiKey: string; model: string; baseUrl?: string }) {
  const provider = input.provider;

  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: input.model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1
      }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
    });
    if (!res.ok) {
      const errorBody = await res.text();
      console.error('[testModelBestEffort] OpenAI error:', res.status, errorBody);
      throw { status: res.status, body: errorBody };
    }
    return true;
  }

  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': input.apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: input.model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1
      }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
    });
    if (!res.ok) {
      const errorBody = await res.text();
      console.error('[testModelBestEffort] Anthropic error:', res.status, errorBody);
      throw { status: res.status, body: errorBody };
    }
    return true;
  }

  // OpenRouter: OpenAI-compatible API format
  if (provider === 'openrouter') {
    const baseUrl = input.baseUrl?.trim() || 'https://openrouter.ai/api/v1';
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${input.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://dashboard.local',
        'X-Title': 'AI Validation Dashboard'
      },
      body: JSON.stringify({
        model: input.model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1
      }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
    });
    if (!res.ok) {
      const errorBody = await res.text();
      console.error('[testModelBestEffort] OpenRouter error:', res.status, errorBody);
      throw { status: res.status, body: errorBody };
    }
    return true;
  }

  // OpenAI-compatible endpoint: a 1-token chat completion.
  if (provider === 'custom') {
    const baseUrl = (input.baseUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl) throw { status: 400, body: 'Base URL is required for an OpenAI-compatible provider.' };
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${input.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: input.model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1 }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
    });
    if (!res.ok) {
      const errorBody = await res.text();
      console.error('[testModelBestEffort] custom provider error:', res.status, errorBody.slice(0, 300));
      throw { status: res.status, body: errorBody };
    }
    return true;
  }

  // Unknown providers: can't reliably test without a standardized interface.
  throw { status: 400 };
}

router.post('/models', authenticate, validateRequest(ListModelsSchema), async (req: AuthRequest, res, next) => {
  try {
    const { provider, apiKey, baseUrl } = req.body;
    const models = await listModelsBestEffort({ provider, apiKey, baseUrl: baseUrl || undefined });
    res.json({ success: true, data: { models } });
  } catch (error: any) {
    const status = typeof error?.status === 'number' ? error.status : 500;
    const body = error?.body;
    res.status(200).json({
      success: true,
      data: { models: [] },
      warning: mapProviderError(req.body.provider, status, body)
    });
  }
});

router.post('/test', authenticate, validateRequest(TestSchema), async (req: AuthRequest, res, next) => {
  try {
    const { provider, apiKey, model, baseUrl } = req.body;
    await testModelBestEffort({ provider, apiKey, model, baseUrl: baseUrl || undefined });
    res.json({ success: true });
  } catch (error: any) {
    const status = typeof error?.status === 'number' ? error.status : 500;
    const body = error?.body;
    const mapped = mapProviderError(req.body.provider, status, body);
    res.status(400).json({ success: false, error: mapped, debug: { status, body } });
  }
});

// Debug endpoint — admin-only in production (S-22 / SEC-P1-06).
// Any authenticated user could previously use this as an API key oracle.
router.post('/test-debug', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const { apiKey, model } = req.body;
    const testRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1
      })
    });
    const body = await testRes.text();
    res.json({
      success: testRes.ok,
      status: testRes.status,
      headers: Object.fromEntries(testRes.headers.entries()),
      body: body
    });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e.message });
  }
});

router.get('/', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const userId = req.user!.id;
    const items = await ModelProvider.find({ userId }).sort({ updatedAt: -1 });
    // Never return plaintext API keys to the browser (S-07 / A-04 / SEC-P0-07).
    // Mask the stored value — show only last 4 chars regardless of encryption state.
    const masked = items.map(item => ({
      ...item.toObject(),
      apiKey: maskKey(item.apiKey)
    }));
    res.json({ success: true, data: masked });
  } catch (error) {
    next(error);
  }
});

router.post('/', authenticate, validateRequest(ProviderSchema), async (req: AuthRequest, res, next) => {
  try {
    const userId = req.user!.id;

    // Encrypt before storing — keys must never land in DB as plaintext (S-07).
    const item = await ModelProvider.create({
      userId,
      provider: req.body.provider,
      name: req.body.name,
      apiKey: encrypt(req.body.apiKey),
      defaultModel: req.body.defaultModel,
      baseUrl: req.body.baseUrl || undefined
    });

    res.status(201).json({ success: true, data: { ...item.toObject(), apiKey: maskKey(item.apiKey) } });
  } catch (error: any) {
    // Handle duplicate or validation issues
    next(error);
  }
});

router.patch(
  '/:id',
  authenticate,
  validateRequest(ProviderSchema.partial()),
  async (req: AuthRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const { id } = req.params;

      const item = await ModelProvider.findOne({ _id: id, userId });
      if (!item) {
        throw new AppError('Model provider not found', 404, 'MODEL_PROVIDER_NOT_FOUND');
      }

      if (typeof req.body.provider !== 'undefined') item.provider = req.body.provider;
      if (typeof req.body.name !== 'undefined') item.name = req.body.name;
      if (typeof req.body.apiKey !== 'undefined') item.apiKey = encrypt(req.body.apiKey);
      if (typeof req.body.defaultModel !== 'undefined') (item as any).defaultModel = req.body.defaultModel;
      if (typeof req.body.baseUrl !== 'undefined') item.baseUrl = req.body.baseUrl || undefined;

      await item.save();

      res.json({ success: true, data: { ...item.toObject(), apiKey: maskKey(item.apiKey) } });
    } catch (error) {
      next(error);
    }
  }
);

router.delete('/:id', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;

    const result = await ModelProvider.deleteOne({ _id: id, userId });
    if (!result.deletedCount) {
      throw new AppError('Model provider not found', 404, 'MODEL_PROVIDER_NOT_FOUND');
    }

    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

export default router;
