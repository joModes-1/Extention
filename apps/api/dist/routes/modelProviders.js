"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const auth_1 = require("../middleware/auth");
const validation_1 = require("../middleware/validation");
const errorHandler_1 = require("../middleware/errorHandler");
const ModelProvider_1 = require("../models/ModelProvider");
const router = (0, express_1.Router)();
const ProviderSchema = zod_1.z.object({
    provider: zod_1.z.enum(['openai', 'anthropic', 'google', 'azure', 'openrouter', 'custom']),
    name: zod_1.z.string().min(1).max(80),
    apiKey: zod_1.z.string().min(1),
    defaultModel: zod_1.z.string().min(1).optional(),
    baseUrl: zod_1.z.string().url().optional().or(zod_1.z.literal(''))
});
const ListModelsSchema = zod_1.z.object({
    provider: zod_1.z.enum(['openai', 'anthropic', 'google', 'azure', 'openrouter', 'custom']),
    apiKey: zod_1.z.string().min(1),
    baseUrl: zod_1.z.string().url().optional().or(zod_1.z.literal(''))
});
const TestSchema = zod_1.z.object({
    provider: zod_1.z.enum(['openai', 'anthropic', 'google', 'azure', 'openrouter', 'custom']),
    apiKey: zod_1.z.string().min(1),
    model: zod_1.z.string().min(1),
    baseUrl: zod_1.z.string().url().optional().or(zod_1.z.literal(''))
});
function mapProviderError(provider, status, body) {
    console.error(`[mapProviderError] Provider: ${provider}, Status: ${status}, Body:`, body);
    if (status === 401 || status === 403) {
        // Check for specific provider error messages
        if (body?.includes('invalid') || body?.includes('Invalid') || body?.includes('authentication')) {
            return { code: 'INVALID_API_KEY', message: `Invalid ${provider} API key. Please check your key.` };
        }
        return { code: 'INVALID_API_KEY', message: 'Invalid API key' };
    }
    if (status === 404)
        return { code: 'MODEL_NOT_SUPPORTED', message: 'Model not found. Try another model.' };
    if (status === 400) {
        if (body?.includes('model') || body?.includes('Model')) {
            return { code: 'MODEL_NOT_SUPPORTED', message: 'Model not supported by this provider/key. Choose another model.' };
        }
        return { code: 'INVALID_REQUEST', message: `Bad request: ${body || 'Invalid parameters'}` };
    }
    return { code: 'PROVIDER_ERROR', message: `Provider request failed (${status}): ${body || 'Unknown error'}` };
}
async function listModelsBestEffort(input) {
    const provider = input.provider;
    // Best-effort implementations; may fail depending on account/permissions.
    if (provider === 'openai') {
        const res = await fetch('https://api.openai.com/v1/models', {
            headers: { Authorization: `Bearer ${input.apiKey}` }
        });
        if (!res.ok)
            throw { status: res.status };
        const json = await res.json();
        const ids = Array.isArray(json?.data) ? json.data.map((m) => m.id).filter(Boolean) : [];
        return ids;
    }
    // Anthropic: fetch models from API
    if (provider === 'anthropic') {
        const res = await fetch('https://api.anthropic.com/v1/models', {
            headers: {
                'x-api-key': input.apiKey,
                'anthropic-version': '2023-06-01'
            }
        });
        if (!res.ok) {
            const body = await res.text();
            console.error('[listModelsBestEffort] Anthropic error:', res.status, body);
            throw { status: res.status, body };
        }
        const json = await res.json();
        const ids = Array.isArray(json?.data) ? json.data.map((m) => m.id).filter(Boolean) : [];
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
            }
        });
        if (!res.ok) {
            const body = await res.text();
            console.error('[listModelsBestEffort] OpenRouter error:', res.status, body);
            throw { status: res.status, body };
        }
        const json = await res.json();
        // OpenRouter returns { data: [{ id, name, ... }] }
        const ids = Array.isArray(json?.data) ? json.data.map((m) => m.id).filter(Boolean) : [];
        return ids;
    }
    return [];
}
async function testModelBestEffort(input) {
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
            })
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
            })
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
            })
        });
        if (!res.ok) {
            const errorBody = await res.text();
            console.error('[testModelBestEffort] OpenRouter error:', res.status, errorBody);
            throw { status: res.status, body: errorBody };
        }
        return true;
    }
    // Unknown/custom providers: can't reliably test without a standardized interface.
    throw { status: 400 };
}
router.post('/models', auth_1.authenticate, (0, validation_1.validateRequest)(ListModelsSchema), async (req, res, next) => {
    try {
        const { provider, apiKey, baseUrl } = req.body;
        const models = await listModelsBestEffort({ provider, apiKey, baseUrl: baseUrl || undefined });
        res.json({ success: true, data: { models } });
    }
    catch (error) {
        const status = typeof error?.status === 'number' ? error.status : 500;
        const body = error?.body;
        res.status(200).json({
            success: true,
            data: { models: [] },
            warning: mapProviderError(req.body.provider, status, body)
        });
    }
});
router.post('/test', auth_1.authenticate, (0, validation_1.validateRequest)(TestSchema), async (req, res, next) => {
    try {
        const { provider, apiKey, model, baseUrl } = req.body;
        await testModelBestEffort({ provider, apiKey, model, baseUrl: baseUrl || undefined });
        res.json({ success: true });
    }
    catch (error) {
        const status = typeof error?.status === 'number' ? error.status : 500;
        const body = error?.body;
        const mapped = mapProviderError(req.body.provider, status, body);
        res.status(400).json({ success: false, error: mapped, debug: { status, body } });
    }
});
// Debug endpoint to see raw Anthropic response
router.post('/test-debug', auth_1.authenticate, async (req, res) => {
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
    }
    catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});
router.get('/', auth_1.authenticate, async (req, res, next) => {
    try {
        const userId = req.user.id;
        const items = await ModelProvider_1.ModelProvider.find({ userId }).sort({ updatedAt: -1 });
        res.json({ success: true, data: items });
    }
    catch (error) {
        next(error);
    }
});
router.post('/', auth_1.authenticate, (0, validation_1.validateRequest)(ProviderSchema), async (req, res, next) => {
    try {
        const userId = req.user.id;
        const item = await ModelProvider_1.ModelProvider.create({
            userId,
            provider: req.body.provider,
            name: req.body.name,
            apiKey: req.body.apiKey,
            defaultModel: req.body.defaultModel,
            baseUrl: req.body.baseUrl || undefined
        });
        res.status(201).json({ success: true, data: item });
    }
    catch (error) {
        // Handle duplicate or validation issues
        next(error);
    }
});
router.patch('/:id', auth_1.authenticate, (0, validation_1.validateRequest)(ProviderSchema.partial()), async (req, res, next) => {
    try {
        const userId = req.user.id;
        const { id } = req.params;
        const item = await ModelProvider_1.ModelProvider.findOne({ _id: id, userId });
        if (!item) {
            throw new errorHandler_1.AppError('Model provider not found', 404, 'MODEL_PROVIDER_NOT_FOUND');
        }
        if (typeof req.body.provider !== 'undefined')
            item.provider = req.body.provider;
        if (typeof req.body.name !== 'undefined')
            item.name = req.body.name;
        if (typeof req.body.apiKey !== 'undefined')
            item.apiKey = req.body.apiKey;
        if (typeof req.body.defaultModel !== 'undefined')
            item.defaultModel = req.body.defaultModel;
        if (typeof req.body.baseUrl !== 'undefined')
            item.baseUrl = req.body.baseUrl || undefined;
        await item.save();
        res.json({ success: true, data: item });
    }
    catch (error) {
        next(error);
    }
});
router.delete('/:id', auth_1.authenticate, async (req, res, next) => {
    try {
        const userId = req.user.id;
        const { id } = req.params;
        const result = await ModelProvider_1.ModelProvider.deleteOne({ _id: id, userId });
        if (!result.deletedCount) {
            throw new errorHandler_1.AppError('Model provider not found', 404, 'MODEL_PROVIDER_NOT_FOUND');
        }
        res.json({ success: true });
    }
    catch (error) {
        next(error);
    }
});
exports.default = router;
//# sourceMappingURL=modelProviders.js.map