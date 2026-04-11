'use client';

import { useEffect, useMemo, useState } from 'react';

type ProviderKey = {
  id: string;
  provider: 'openai' | 'anthropic' | 'google' | 'azure' | 'openrouter' | 'custom';
  name: string;
  apiKey: string;
  defaultModel?: string;
  baseUrl?: string;
  createdAt?: string;
  updatedAt?: string;
};

type ProviderFormState = {
  provider: ProviderKey['provider'];
  name: string;
  apiKey: string;
  defaultModel: string;
  baseUrl: string;
};

const PROVIDERS: Array<{ value: ProviderKey['provider']; label: string; needsBaseUrl?: boolean }> = [
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'google', label: 'Google' },
  { value: 'azure', label: 'Azure' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'custom', label: 'Custom', needsBaseUrl: true }
];

const STATIC_MODELS: Record<ProviderKey['provider'], string[]> = {
  openai: [],
  anthropic: [],
  google: [],
  azure: [],
  openrouter: [],
  custom: []
};

function maskKey(key: string) {
  if (!key) return '';
  const trimmed = key.trim();
  if (trimmed.length <= 10) return '••••••••••';
  return `${trimmed.slice(0, 4)}••••••••${trimmed.slice(-4)}`;
}

export default function ModelProvidersPage() {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [autoConnectResults, setAutoConnectResults] = useState<{model: string; status: 'success' | 'error'; message?: string}[] | null>(null);
  const [autoConnecting, setAutoConnecting] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [items, setItems] = useState<ProviderKey[]>([]);

  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);

  const [form, setForm] = useState<ProviderFormState>({
    provider: 'openai',
    name: 'Primary',
    apiKey: '',
    defaultModel: 'gpt-4o-mini',
    baseUrl: ''
  });

  const [modelOptions, setModelOptions] = useState<string[]>(STATIC_MODELS.openai);

  const currentProviderMeta = useMemo(() => {
    return PROVIDERS.find((p) => p.value === form.provider);
  }, [form.provider]);

  const resetNotices = () => {
    setError(null);
    setSuccess(null);
  };

  const describeApiError = (res: Response, json: any, fallback: string) => {
    const msg: string | undefined = json?.error?.message || json?.message;
    const code: string | undefined = json?.error?.code;

    if (res.status === 401) {
      if (msg && msg.toLowerCase().includes('not authenticated')) {
        return 'You are not signed in. Please log in again.';
      }
      return 'Your session expired. Please log in again.';
    }

    if (code === 'INVALID_API_KEY') return 'Invalid API key. Please check and try again.';
    if (code === 'MODEL_NOT_SUPPORTED') return 'Model not supported by this provider/key. Choose another model.';

    return msg || fallback;
  };

  const resetForm = () => {
    setEditId(null);
    setShowKey(false);
    setForm({ provider: 'openai', name: 'Primary', apiKey: '', defaultModel: 'gpt-4o-mini', baseUrl: '' });
    setModelOptions(STATIC_MODELS.openai);
  };

  const fetchItems = async () => {
    setLoading(true);
    setError(null);
    try {
      // Expected shape: { success: true, data: ProviderKey[] }
      const res = await fetch('/api/model-providers', { method: 'GET' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(describeApiError(res, json, 'Failed to load providers'));
        return;
      }
      setItems(Array.isArray(json.data) ? json.data : []);
    } catch {
      setError('Failed to load providers');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchItems();
  }, []);

  const openCreate = () => {
    resetNotices();
    resetForm();
    setShowForm(true);
  };

  const openEdit = (item: ProviderKey) => {
    resetNotices();
    setEditId(item.id);
    setShowKey(false);

    const provider = item.provider;
    const staticModels = STATIC_MODELS[provider] ?? [];
    setModelOptions(staticModels);

    setForm({
      provider,
      name: item.name,
      apiKey: item.apiKey || '',
      defaultModel: item.defaultModel || staticModels[0] || '',
      baseUrl: item.baseUrl || ''
    });
    setShowForm(true);
  };

  const onProviderChange = (provider: ProviderKey['provider']) => {
    const staticModels = STATIC_MODELS[provider] ?? [];
    setModelOptions(staticModels);
    setForm((p) => ({
      ...p,
      provider,
      defaultModel: p.defaultModel && staticModels.includes(p.defaultModel) ? p.defaultModel : (staticModels[0] || '')
    }));
  };

  const fetchModels = async () => {
    resetNotices();
    if (!form.apiKey.trim()) {
      setError('API key is required to fetch models');
      return;
    }
    if (form.provider === 'custom') {
      setError('Dynamic model discovery is not available for custom providers');
      return;
    }
    if (form.provider === 'azure' && !form.baseUrl.trim()) {
      setError('Base URL is required for Azure');
      return;
    }
    if (form.provider === 'openrouter' && !form.baseUrl.trim()) {
      setForm(p => ({ ...p, baseUrl: 'https://openrouter.ai/api/v1' }));
    }

    setLoadingModels(true);
    try {
      const res = await fetch('/api/model-providers/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: form.provider,
          apiKey: form.apiKey,
          baseUrl: form.baseUrl
        })
      });
      const json = await res.json().catch(() => null);
      const models = json?.data?.models;
      const nextModels = Array.isArray(models) ? models.filter(Boolean) : [];
      if (nextModels.length > 0) {
        setModelOptions(nextModels);
        setForm((p) => ({ ...p, defaultModel: nextModels.includes(p.defaultModel) ? p.defaultModel : nextModels[0] }));
        setSuccess('Models loaded');
      } else {
        // Keep static list if provider does not support listing
        const fallback = STATIC_MODELS[form.provider] ?? [];
        setModelOptions(fallback);
        setError(json?.warning?.message || describeApiError(res, json, 'Could not fetch models; using defaults'));
      }
    } catch {
      setError('Failed to fetch models');
    } finally {
      setLoadingModels(false);
    }
  };

  const autoConnect = async () => {
    resetNotices();
    setAutoConnectResults(null);

    if (!form.apiKey.trim()) {
      setError('API key is required to test models');
      return;
    }

    // Use fetched models first, fallback to static
    const modelsToTest = modelOptions.length > 0 ? modelOptions : (STATIC_MODELS[form.provider] ?? []);
    if (modelsToTest.length === 0) {
      setError('No models to test. Click "Fetch models" first.');
      return;
    }

    setAutoConnecting(true);
    const results: {model: string; status: 'success' | 'error'; message?: string}[] = [];

    // Test first 10 models to avoid rate limits
    const testModels = modelsToTest.slice(0, 10);

    for (const model of testModels) {
      try {
        const res = await fetch('/api/model-providers/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: form.provider,
            apiKey: form.apiKey,
            model,
            baseUrl: form.baseUrl
          })
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.success) {
          results.push({ model, status: 'success' });
          break; // Stop at first working model
        } else {
          results.push({ model, status: 'error', message: json?.error?.message || 'Failed' });
        }
      } catch (e) {
        results.push({ model, status: 'error', message: 'Network error' });
      }
    }

    setAutoConnectResults(results);
    setAutoConnecting(false);

    // Auto-select and save first working model
    const firstWorking = results.find(r => r.status === 'success');
    if (firstWorking) {
      setForm(p => ({ ...p, defaultModel: firstWorking.model }));
      setSuccess(`${firstWorking.model} connected successfully! Saving provider...`);
      
      // Auto-save the provider with the working model
      setTimeout(() => submit(firstWorking.model), 500);
    } else {
      setError('No models connected successfully with this key');
    }
  };

  const removeItem = async (id: string) => {
    resetNotices();
    setSaving(true);
    try {
      const res = await fetch(`/api/model-providers/${id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(describeApiError(res, json, 'Failed to remove provider'));
        return;
      }
      setSuccess('Removed');
      await fetchItems();
    } catch {
      setError('Failed to remove provider');
    } finally {
      setSaving(false);
    }
  };

  const submit = async (modelOverride?: string) => {
    resetNotices();

    if (!form.apiKey.trim()) {
      setError('API key is required');
      return;
    }

    if (form.provider === 'custom' && form.baseUrl.trim().length === 0) {
      setError('Base URL is required for custom providers');
      return;
    }

    const modelToUse = modelOverride || form.defaultModel;
    if (!modelToUse.trim()) {
      setError('Model is required');
      return;
    }

    // Validate key + model before saving (best-effort; backend returns clear errors)
    setSaving(true);
    try {
      const testRes = await fetch('/api/model-providers/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: form.provider,
          apiKey: form.apiKey,
          model: modelToUse,
          baseUrl: form.baseUrl
        })
      });
      const testJson = await testRes.json().catch(() => null);
      if (!testRes.ok || !testJson?.success) {
        setError(describeApiError(testRes, testJson, 'Model test failed'));
        setSaving(false);
        return;
      }
    } catch {
      setError('Model test failed');
      setSaving(false);
      return;
    } finally {
      // keep saving true for next request; don't set false here
    }

    try {
      const res = await fetch(editId ? `/api/model-providers/${editId}` : '/api/model-providers', {
        method: editId ? 'PATCH' : 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          provider: form.provider,
          name: form.name,
          apiKey: form.apiKey,
          defaultModel: modelToUse,
          baseUrl: form.provider === 'custom' ? form.baseUrl : ''
        })
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(describeApiError(res, json, 'Failed to save provider'));
        setSaving(false);
        return;
      }

      setSuccess(modelOverride ? `Provider saved with model: ${modelOverride}` : 'Saved');
      resetForm();
      setShowForm(false);
      await fetchItems();
    } catch {
      setError('Failed to save provider');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-6 py-10">
      <div className="flex items-start justify-between gap-6">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Model Provider API</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Add API keys for model providers.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="rounded-xl bg-foreground px-4 py-2 text-sm font-medium text-background"
        >
          Add provider
        </button>
      </div>

      {error ? (
        <div className="mt-6 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      {success ? (
        <div className="mt-6 rounded-2xl border border-green-200 bg-green-50 p-4 text-sm text-green-700">
          {success}
        </div>
      ) : null}

      <div className="mt-6 rounded-2xl border border-border bg-background">
        <div className="border-b border-border p-4">
          <div className="text-sm font-semibold text-foreground">Saved providers</div>
          <div className="mt-1 text-xs text-muted-foreground">
            If backend isn&apos;t implemented yet, this list can be empty.
          </div>
        </div>

        <div className="p-4">
          {loading ? (
            <div className="text-sm text-muted-foreground">Loading...</div>
          ) : items.length === 0 ? (
            <div className="text-sm text-muted-foreground">No providers yet.</div>
          ) : (
            <div className="space-y-3">
              {items.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 rounded-2xl border border-border/60 bg-secondary/20 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="text-sm font-semibold text-foreground">{item.name}</div>
                      <span className="rounded-full border border-border bg-background px-2 py-0.5 text-xs text-muted-foreground">
                        {item.provider}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      Key: {maskKey(item.apiKey)}
                      {item.defaultModel ? ` • Model: ${item.defaultModel}` : ''}
                      {item.baseUrl ? ` • Base URL: ${item.baseUrl}` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEdit(item)}
                      className="rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium text-foreground hover:bg-secondary"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => removeItem(item.id)}
                      className="rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium text-foreground hover:bg-secondary"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Form */}
      {showForm ? (
        <div className="mt-6 rounded-2xl border border-border bg-background p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-foreground">
                {editId ? 'Edit provider' : 'Add provider'}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Manage your provider keys for model access.
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                resetForm();
                resetNotices();
              }}
              className="rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium text-foreground hover:bg-secondary"
            >
              Close
            </button>
          </div>

          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <label className="block">
              <div className="text-sm font-medium text-foreground">Provider</div>
              <select
                value={form.provider}
                onChange={(e) => onProviderChange(e.target.value as ProviderKey['provider'])}
                className="mt-2 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
              >
                {PROVIDERS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <div className="text-sm font-medium text-foreground">Name</div>
              <input
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                className="mt-2 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                placeholder="e.g. Primary"
              />
            </label>

            <label className="block sm:col-span-2">
              <div className="flex items-center justify-between">
                <div className="text-sm font-medium text-foreground">API Key</div>
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  {showKey ? 'Hide' : 'Show'}
                </button>
              </div>
              <input
                value={form.apiKey}
                onChange={(e) => setForm((p) => ({ ...p, apiKey: e.target.value }))}
                type={showKey ? 'text' : 'password'}
                className="mt-2 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                placeholder="Paste your API key"
              />
              <div className="mt-2 text-xs text-muted-foreground">
                Stored and sent only to backend. Never hardcode API keys.
              </div>
            </label>

            <label className="block sm:col-span-2">
              <div className="flex items-center justify-between">
                <div className="text-sm font-medium text-foreground">Model</div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={autoConnecting || saving}
                    onClick={autoConnect}
                    className="text-xs font-medium text-primary hover:text-primary/80 disabled:opacity-60"
                  >
                    {autoConnecting ? 'Testing…' : 'Auto connect'}
                  </button>
                  <span className="text-xs text-muted-foreground">|</span>
                  <button
                    type="button"
                    disabled={loadingModels || saving}
                    onClick={fetchModels}
                    className="text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-60"
                  >
                    {loadingModels ? 'Loading…' : 'Fetch models'}
                  </button>
                </div>
              </div>
              <select
                value={form.defaultModel}
                onChange={(e) => setForm((p) => ({ ...p, defaultModel: e.target.value }))}
                className="mt-2 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
              >
                {modelOptions.length === 0 ? (
                  <option value="">Click "Fetch models" to load available models</option>
                ) : (
                  modelOptions.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))
                )}
              </select>
              <div className="mt-2 text-xs text-muted-foreground">
                Uses defaults first. Auto connect tests models and picks the first working one. Fetch models tries dynamic discovery.
              </div>

              {/* Auto Connect Results */}
              {autoConnectResults && autoConnectResults.length > 0 && (
                <div className="mt-3 rounded-lg border border-border bg-secondary/30 p-3">
                  <div className="text-xs font-medium text-foreground mb-2">Auto Connect Results:</div>
                  <div className="max-h-40 overflow-y-auto space-y-1">
                    {autoConnectResults.map((r) => (
                      <div key={r.model} className="flex items-center justify-between text-xs">
                        <span className="font-mono text-muted-foreground">{r.model}</span>
                        <span className={r.status === 'success' ? 'text-green-600' : 'text-red-500'}>
                          {r.status === 'success' ? '✓ Connected' : `✗ ${r.message || 'Failed'}`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </label>

            {currentProviderMeta?.needsBaseUrl ? (
              <label className="block sm:col-span-2">
                <div className="text-sm font-medium text-foreground">Base URL</div>
                <input
                  value={form.baseUrl}
                  onChange={(e) => setForm((p) => ({ ...p, baseUrl: e.target.value }))}
                  className="mt-2 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                  placeholder="https://your-provider.example.com"
                />
              </label>
            ) : null}
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setShowForm(false);
                resetForm();
                resetNotices();
              }}
              className="rounded-xl border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => submit()}
              className="rounded-xl bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-60"
            >
              {saving ? 'Saving...' : editId ? 'Save changes' : 'Add provider'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
