/**
 * Villa's own coding agent: replaces the external Cline engine.
 *
 * A plain tool loop over any OpenAI-compatible chat endpoint (OpenRouter, OpenAI, DeepSeek,
 * TokenHarbor, Dahl, …). The model reads the repository and writes files through the tools in
 * ./agentTools; there is no shell. Built for SMALL models as much as big ones:
 *   - native tool calling when the endpoint supports it, otherwise (or when the model answers
 *     in text instead) a fenced-JSON text protocol, detected per run;
 *   - tolerant parsing: repaired JSON, aliased tool and argument names, Cline-style SEARCH/
 *     REPLACE diffs, line-number prefixes in edits;
 *   - nudges instead of giving up when a turn has no tool call, loop detection, and context
 *     trimming so long scans fit small context windows.
 * Free of `vscode` so the tests run this exact code against real APIs.
 */
import axios from 'axios';
import { TOOL_DEFINITIONS, ToolPolicy, canonicalToolName, runTool } from './agentTools';

export interface AgentModel {
    /** OpenAI-compatible base URL, e.g. https://openrouter.ai/api/v1 */
    baseUrl: string;
    apiKey: string;
    model: string;
    /**
     * Fresh key per request (e.g. a 30-minute session token behind Villa's proxy, which a long
     * scan pass outlives). Called before each request; called again with force=true after a 401.
     */
    getApiKey?: (force?: boolean) => Promise<string | null | undefined>;
}

export type AgentEvent =
    | { type: 'text'; text: string }
    | { type: 'tool'; name: string; summary: string; ok: boolean }
    | { type: 'note'; text: string }
    | { type: 'usage'; promptTokens: number; completionTokens: number; costUsd: number };

export interface AgentOptions {
    model: AgentModel;
    /** The task: what the user (or Villa) wants done. */
    task: string;
    /** Extra system instructions appended to Villa's base agent prompt. */
    instructions?: string;
    policy: ToolPolicy;
    /** Chat: a reply with no tool call is the answer and ends the run. Scans: false (must finish). */
    allowTextAnswer?: boolean;
    maxTurns?: number;
    maxTokens?: number;
    temperature?: number;
    protocol?: 'auto' | 'native' | 'text';
    signal?: AbortSignal;
    onEvent?: (e: AgentEvent) => void;
    /** Called after the model says it is done. Return an instruction to keep going, or null. */
    verify?: () => Promise<string | null> | string | null;
    maxVerifyRounds?: number;
    /** Per request. Default 4 minutes, like the Villa API. */
    requestTimeoutMs?: number;
    /** Rough context budget in characters before old tool output is collapsed. */
    contextChars?: number;
    /**
     * Hidden reasoning ("thinking") per request. Measured on deepseek-v4.1-flash: default spends
     * ~63% of output on reasoning and takes 2.5x longer than 'off' for the same doc. Default 'low'.
     */
    reasoning?: ReasoningLevel;
    /**
     * Files to load into the first message, so the model does not spend one round trip per
     * file reading them (a validate-full unit is mostly "read every file, then write docs").
     */
    preload?: string[];
    /** Character budget for preloaded files. Default 160,000. */
    preloadChars?: number;
    /** Testing seam: replaces the HTTP call. */
    complete?: CompletionFn;
}

export type ReasoningLevel = 'default' | 'off' | 'low' | 'medium' | 'high';

export interface AgentResult {
    ok: boolean;
    /** The model's final answer / summary. */
    finalText: string;
    /** Everything the model said across the run (its narration plus the final answer). */
    transcript: string;
    error: string;
    turns: number;
    filesRead: string[];
    filesWritten: string[];
    costUsd: number;
    promptTokens: number;
    completionTokens: number;
    protocol: 'native' | 'text';
    finished: boolean;
    /** Set when the run ended on a provider error: 'quota' (out of credit) or 'throttle' (busy). */
    errorKind?: LlmErrorKind;
}

// ── LLM client ────────────────────────────────────────────────────────────────

export interface ChatMessage {
    role: 'system' | 'user' | 'assistant' | 'tool';
    content: string | null;
    tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
    tool_call_id?: string;
}

export interface CompletionRequest {
    model: AgentModel;
    messages: ChatMessage[];
    tools?: typeof TOOL_DEFINITIONS;
    maxTokens: number;
    temperature: number;
    signal?: AbortSignal;
    timeoutMs: number;
    reasoning?: ReasoningLevel;
}

export interface CompletionResponse {
    content: string;
    toolCalls: Array<{ id: string; name: string; arguments: string }>;
    finishReason: string;
    promptTokens: number;
    completionTokens: number;
    costUsd: number;
}

export type CompletionFn = (req: CompletionRequest) => Promise<CompletionResponse>;

/** quota: out of credit/allowance — every further request fails the same way, stop the run.
 *  throttle: busy/overloaded/rate-limited — wait and retry. */
export type LlmErrorKind = 'quota' | 'throttle' | 'other';

export class LlmError extends Error {
    constructor(message: string, readonly status: number, readonly retryable: boolean, readonly toolsRejected = false, readonly kind: LlmErrorKind = 'other') {
        super(message);
    }
}

/** Out of credit or allowance (not "busy"): retrying cannot help until the user acts. */
export function isQuotaError(status: number, msg: string): boolean {
    if (status === 402) return true;
    return /free_tier_limit_reached|insufficient_quota|quota[_ ]?(exceeded|exhausted)|allowance[^.]{0,40}used up|out of credits?|insufficient (credits?|balance|funds)|credit balance is too low|billing/i.test(msg);
}

/** Retry-After as milliseconds (seconds or an HTTP date), or null. */
export function retryAfterMs(header: unknown): number | null {
    const v = Array.isArray(header) ? header[0] : header;
    if (v === undefined || v === null || v === '') return null;
    const secs = Number(v);
    if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
    const at = Date.parse(String(v));
    return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null;
}

/**
 * Shared, self-tuning limit on in-flight requests to ONE model. Six scan agents firing at a
 * provider that admits two meant four got refused, burned their retries in seconds and gave
 * up. When the provider pushes back the limit halves (at most every 15s), so the others queue
 * here instead of failing; after a run of successes it grows by one again.
 */
export class AdaptiveGate {
    private limit = Number.POSITIVE_INFINITY;
    private inFlight = 0;
    private waiters: Array<() => void> = [];
    private okStreak = 0;
    private lastCut = 0;

    get currentLimit(): number { return this.limit; }

    acquire(signal?: AbortSignal): Promise<void> {
        if (this.inFlight < this.limit && this.waiters.length === 0) { this.inFlight++; return Promise.resolve(); }
        return new Promise<void>((resolve, reject) => {
            const go = () => { signal?.removeEventListener('abort', onAbort); this.inFlight++; resolve(); };
            const onAbort = () => {
                const i = this.waiters.indexOf(go);
                if (i >= 0) this.waiters.splice(i, 1);
                reject(new LlmError('stopped', 0, false));
            };
            if (signal?.aborted) return onAbort();
            signal?.addEventListener('abort', onAbort, { once: true });
            this.waiters.push(go);
        });
    }

    release(): void {
        this.inFlight = Math.max(0, this.inFlight - 1);
        this.pump();
    }

    throttled(): void {
        this.okStreak = 0;
        const now = Date.now();
        if (now - this.lastCut < 15_000) return;
        this.lastCut = now;
        const base = Number.isFinite(this.limit) ? this.limit : this.inFlight;
        this.limit = Math.max(1, Math.floor(base / 2));
    }

    succeeded(): void {
        if (!Number.isFinite(this.limit)) return;
        if (++this.okStreak >= 4) { this.okStreak = 0; this.limit++; this.pump(); }
    }

    private pump(): void {
        while (this.waiters.length && this.inFlight < this.limit) this.waiters.shift()!();
    }
}

const gates = new Map<string, AdaptiveGate>();
function gateFor(base: string, model: string): AdaptiveGate {
    const key = `${base}|${model}`;
    let g = gates.get(key);
    if (!g) { g = new AdaptiveGate(); gates.set(key, g); }
    return g;
}

/** Normalise a base URL: no trailing slash, no pasted /chat/completions suffix. */
export function normalizeBaseUrl(u: string): string {
    return String(u || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '').replace(/\/+$/, '');
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('stopped'));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Error('stopped')); }, { once: true });
});

/** One chat completion over HTTP, with retries for rate limits, server errors and timeouts. */
export const httpComplete: CompletionFn = async (req) => {
    const base = normalizeBaseUrl(req.model.baseUrl);
    const body: Record<string, unknown> = {
        model: req.model.model,
        messages: req.messages,
        max_tokens: req.maxTokens,
        temperature: req.temperature,
        stream: false,
    };
    if (req.tools) {
        body.tools = req.tools.map((t) => ({ type: 'function', function: t }));
        body.tool_choice = 'auto';
    }
    // OpenRouter reports the real dollar cost only when asked.
    if (/openrouter\.ai/i.test(base)) body.usage = { include: true };
    // OpenRouter's unified reasoning control. Also sent to Villa's own proxy (/agent/v1), which
    // forwards it only when its upstream is OpenRouter. Other providers never see it.
    if (req.reasoning && req.reasoning !== 'default' && (/openrouter\.ai/i.test(base) || /\/agent\/v1$/i.test(base))) {
        body.reasoning = req.reasoning === 'off' ? { enabled: false } : { effort: req.reasoning };
    }
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${req.model.apiKey}`,
        'HTTP-Referer': 'https://villacode.dev',
        'X-Title': 'Villa Code',
    };
    // Server faults get a short retry. Busy / overloaded / unreachable providers get a patient
    // one (~9 min, or exactly what Retry-After asks): an overnight run on a provider throwing
    // 502 pages gave up after 23 s per layer and left whole services undocumented.
    const delays = [2000, 6000, 15000];
    const throttleDelays = [5, 10, 20, 30, 45, 60, 60, 90, 120, 120].map((s) => s * 1000);
    const jitter = (ms: number) => Math.round(ms * (0.8 + Math.random() * 0.4));
    const gate = gateFor(base, req.model.model);
    let throttles = 0;
    let refreshed = false;
    if (req.model.getApiKey) {
        const k = await req.model.getApiKey(false).catch(() => null);
        if (k) headers.Authorization = `Bearer ${k}`;
    }
    for (let attempt = 0; ; attempt++) {
        if (req.signal?.aborted) throw new LlmError('stopped', 0, false);
        await gate.acquire(req.signal);
        let released = false;
        const release = () => { if (!released) { released = true; gate.release(); } };
        try {
            const res = await axios.post(`${base}/chat/completions`, body, {
                headers,
                timeout: req.timeoutMs,
                signal: req.signal as any,
                validateStatus: () => true,
            });
            release();
            const status = res.status;
            const data: any = res.data;
            if (status >= 200 && status < 300 && data && !data.error) { gate.succeeded(); return parseCompletion(data); }
            const msg = errorText(data) || `HTTP ${status}`;
            if (isQuotaError(status, msg)) {
                throw new LlmError(describeHttpError(status, msg, req.model), status, false, false, 'quota');
            }
            const busy = status === 429 || status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 529);
            if (busy) {
                gate.throttled();
                if (throttles < throttleDelays.length) {
                    const asked = retryAfterMs(res.headers?.['retry-after']);
                    const wait = asked !== null ? Math.min(Math.max(asked, 1000), 180_000) : jitter(throttleDelays[throttles]);
                    throttles++;
                    attempt--;
                    await sleep(wait, req.signal);
                    continue;
                }
                throw new LlmError(describeHttpError(status, msg, req.model), status, true, false, 'throttle');
            }
            // Expired session token mid-run: refresh once and retry the same request.
            if (status === 401 && req.model.getApiKey && !refreshed) {
                refreshed = true;
                const k = await req.model.getApiKey(true).catch(() => null);
                if (k) { headers.Authorization = `Bearer ${k}`; attempt--; continue; }
            }
            // A model that cannot turn reasoning off/down: drop the control and retry as-is.
            if (body.reasoning && (status === 400 || status === 422) && /reason/i.test(msg)) { delete body.reasoning; attempt--; continue; }
            const toolsRejected = !!req.tools && (status === 400 || status === 404 || status === 422) && /tool|function/i.test(msg);
            const retryable = status === 429 || status >= 500 || status === 408 || (!!data?.error && status < 300);
            if (retryable && attempt < delays.length) { await sleep(delays[attempt], req.signal); continue; }
            throw new LlmError(describeHttpError(status, msg, req.model), status, retryable, toolsRejected);
        } catch (err: any) {
            release();
            if (err instanceof LlmError) throw err;
            if (req.signal?.aborted || err?.code === 'ERR_CANCELED' || err?.name === 'CanceledError') throw new LlmError('stopped', 0, false);
            const transient = /ECONNRESET|ETIMEDOUT|ECONNABORTED|EAI_AGAIN|ENOTFOUND|socket hang up|timeout/i.test(String(err?.code || err?.message));
            // Network drops get the same patience as a busy provider.
            if (transient && throttles < throttleDelays.length) { await sleep(jitter(throttleDelays[throttles++]), req.signal); attempt--; continue; }
            throw new LlmError(`could not reach ${base}: ${err?.code || ''} ${err?.message || err}`.trim(), 0, transient);
        }
    }
};

function errorText(data: any): string {
    if (!data) return '';
    let t: string;
    if (typeof data === 'string') t = data;
    else {
        const e = data.error;
        t = typeof e === 'string' ? e : String(e?.message || e?.metadata?.raw || data.message || data.detail || '');
    }
    // A gateway's HTML error page (Cloudflare 502 etc.) is noise in a chat note.
    if (/<!doctype html|<html/i.test(t)) return 'the provider returned an HTML error page (gateway down or overloaded)';
    return t.slice(0, 400);
}

function describeHttpError(status: number, msg: string, model: AgentModel): string {
    if (status === 401 || status === 403) {
        // Say WHERE and WHICH key (last 4 only) — a bare 401 hid a corrupted local key for a whole session.
        let host = model.baseUrl;
        try { host = new URL(normalizeBaseUrl(model.baseUrl)).host; } catch { /* keep raw */ }
        const k = String(model.apiKey || '');
        const tail = k.length > 12 ? `key …${k.slice(-4)}` : `key "${k ? k.replace(/[^.*•…]/g, '?') : '(empty)'}"`;
        return `${host} rejected the request (${status}, ${tail}, model ${model.model}). ${msg}`;
    }
    if (status === 404) return `model "${model.model}" or endpoint not found at ${normalizeBaseUrl(model.baseUrl)} (${status}). ${msg}`;
    if (status === 402) return `the model provider says the account has no credit (${status}). ${msg}`;
    if (status === 429 || status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 529)) {
        return `the model provider stayed busy or unavailable through ~9 min of retries (${status}). ${msg}`;
    }
    return `model provider error ${status}: ${msg}`;
}

function parseCompletion(data: any): CompletionResponse {
    const choice = data.choices?.[0] || {};
    const msg = choice.message || {};
    let content = msg.content;
    if (Array.isArray(content)) content = content.map((p: any) => (typeof p === 'string' ? p : p?.text || '')).join('');
    const toolCalls = (Array.isArray(msg.tool_calls) ? msg.tool_calls : [])
        .filter((c: any) => c?.function?.name)
        .map((c: any, i: number) => ({
            id: String(c.id || `call_${Date.now()}_${i}`),
            name: String(c.function.name),
            arguments: typeof c.function.arguments === 'string' ? c.function.arguments : JSON.stringify(c.function.arguments ?? {}),
        }));
    const usage = data.usage || {};
    return {
        content: typeof content === 'string' ? content : '',
        toolCalls,
        finishReason: String(choice.finish_reason || ''),
        promptTokens: Number(usage.prompt_tokens) || 0,
        completionTokens: Number(usage.completion_tokens) || 0,
        costUsd: Number(usage.cost ?? usage.total_cost) || 0,
    };
}

// ── parsing helpers ───────────────────────────────────────────────────────────

/**
 * Parse JSON the way small models write it: code fences, trailing commas, smart quotes and
 * raw newlines inside strings (common when they put a whole file in "content").
 */
export function parseLooseJson(raw: string): any {
    const s = String(raw ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    if (!s) return {};
    const tries = [s, escapeRawNewlinesInStrings(s), escapeRawNewlinesInStrings(s.replace(/,\s*([}\]])/g, '$1')), escapeRawNewlinesInStrings(s.replace(/[“”]/g, '"').replace(/,\s*([}\]])/g, '$1'))];
    let lastErr: any;
    for (const t of tries) {
        try { return JSON.parse(t); } catch (e) { lastErr = e; }
    }
    throw lastErr;
}

function escapeRawNewlinesInStrings(s: string): string {
    let out = '';
    let inStr = false;
    let esc = false;
    for (const ch of s) {
        if (inStr) {
            if (esc) { out += ch; esc = false; continue; }
            if (ch === '\\') { out += ch; esc = true; continue; }
            if (ch === '"') { inStr = false; out += ch; continue; }
            if (ch === '\n') { out += '\\n'; continue; }
            if (ch === '\r') { out += '\\r'; continue; }
            if (ch === '\t') { out += '\\t'; continue; }
            out += ch;
        } else {
            if (ch === '"') inStr = true;
            out += ch;
        }
    }
    return out;
}

export interface ParsedCall { name: string; args: Record<string, unknown>; error?: string }

/**
 * Tool calls written as text: fenced or bare JSON objects such as
 * {"tool": "read_file", "args": {"path": "a.ts"}} (also {"name", "arguments"} and
 * {"tool_name", "parameters"} shapes). Returns the calls and the prose around them.
 */
export function parseTextToolCalls(text: string): { calls: ParsedCall[]; prose: string } {
    const src = String(text || '');
    const calls: ParsedCall[] = [];
    const spans: Array<[number, number]> = [];
    const consider = (start: number, end: number, jsonText: string) => {
        let obj: any;
        try { obj = parseLooseJson(jsonText); } catch { return; }
        const list = Array.isArray(obj) ? obj : [obj];
        let any = false;
        for (const o of list) {
            if (!o || typeof o !== 'object') continue;
            const name = o.tool ?? o.name ?? o.tool_name ?? o.function?.name ?? o.action;
            if (typeof name !== 'string' || !canonicalToolName(name)) continue;
            let args = o.args ?? o.arguments ?? o.parameters ?? o.input ?? o.function?.arguments ?? {};
            if (typeof args === 'string') { try { args = parseLooseJson(args); } catch { args = {}; } }
            calls.push({ name, args: args && typeof args === 'object' ? args : {} });
            any = true;
        }
        if (any) spans.push([start, end]);
    };
    // 1. Fenced blocks.
    const fence = /```[a-zA-Z]*\s*\n?([\s\S]*?)```/g;
    for (let m = fence.exec(src); m; m = fence.exec(src)) consider(m.index, m.index + m[0].length, m[1]);
    // 2. Bare top-level JSON objects that look like a tool call, outside fences.
    if (!calls.length) {
        for (let i = src.indexOf('{'); i !== -1; i = src.indexOf('{', i + 1)) {
            const end = matchBrace(src, i);
            if (end < 0) continue;
            const chunk = src.slice(i, end + 1);
            if (/"(tool|name|tool_name|action)"\s*:/.test(chunk)) {
                const before = calls.length;
                consider(i, end + 1, chunk);
                if (calls.length > before) i = end;
            }
        }
    }
    let prose = src;
    for (const [a, b] of [...spans].sort((x, y) => y[0] - x[0])) prose = prose.slice(0, a) + prose.slice(b);
    return { calls, prose: prose.trim() };
}

function matchBrace(s: string, start: number): number {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < s.length; i++) {
        const ch = s[i];
        if (inStr) {
            if (esc) esc = false;
            else if (ch === '\\') esc = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}') { depth--; if (depth === 0) return i; }
    }
    return -1;
}

// ── prompts ───────────────────────────────────────────────────────────────────

function baseSystemPrompt(protocol: 'native' | 'text', policy: ToolPolicy, allowTextAnswer: boolean): string {
    const lines = [
        `You are Villa Code's engine: an autonomous software agent working inside the user's repository (root: ${policy.root.replace(/\\/g, '/')}).`,
        'You work ONLY through these tools. Paths are relative to the repository root.',
        '- list_files {path, depth?}: see what is in a folder.',
        '- read_file {path, start_line?, end_line?}: read a file (long files come in parts).',
        '- read_files {paths: [...]}: read several files in ONE call — prefer this over many read_file calls.',
        '- search_files {pattern, path?, glob?}: find text across files.',
        '- write_file {path, content}: create a file or replace it entirely. Give the COMPLETE content, never placeholders like "...rest unchanged".',
        '- edit_file {path, old, new}: change part of a file. Copy "old" exactly from the file (a few unique lines).',
        '- finish {summary}: call when the task is fully done.',
        '',
        'Rules:',
        '- Read the files you need before writing about them or changing them. Never invent file contents.',
        '- Make real changes with write_file / edit_file. Describing a change is not making it.',
        '- Do not re-read a file you already read unless it changed.',
        '- Every reply is a full round trip, so batch: read several files with read_files, and when you have several documents ready, put several write_file calls in the SAME reply.',
        '- Files shown under "Files already loaded" are already read: do not read them again.',
        allowTextAnswer
            ? '- If the request needs no tools (a greeting, a quick question), just answer in plain text without calling any tool.'
            : '- Keep working with tools until the task is complete, then call finish. Do not stop early.',
    ];
    if (protocol === 'text') {
        lines.push(
            '',
            'HOW TO CALL A TOOL: reply with a JSON object in a ```json fenced block, exactly like this:',
            '```json',
            '{"tool": "read_file", "args": {"path": "src/index.ts"}}',
            '```',
            'You may put several blocks in one reply. Each tool result comes back in the next message.',
            'Escape newlines inside JSON strings as \\n. When everything is done, call the finish tool the same way.',
        );
    }
    return lines.join('\n');
}

// ── the loop ──────────────────────────────────────────────────────────────────

const NUDGE_NO_TOOL = 'You did not call a tool. Continue the task using the tools (read_file, write_file, edit_file, ...). When the task is fully complete, call finish with a summary.';
const NUDGE_CUT_OFF = 'Your reply was cut off. Continue, keeping each tool call smaller (for a long file, write it in parts: write_file the first part, then edit_file to append).';

export async function runAgent(opts: AgentOptions): Promise<AgentResult> {
    const complete = opts.complete || httpComplete;
    const allowText = opts.allowTextAnswer === true;
    const maxTurns = opts.maxTurns ?? 60;
    const maxTokens = opts.maxTokens ?? 8192;
    const temperature = opts.temperature ?? 0.2;
    const timeoutMs = opts.requestTimeoutMs ?? 240_000;
    const contextChars = opts.contextChars ?? 240_000;
    const maxVerify = opts.maxVerifyRounds ?? 2;
    const emit = (e: AgentEvent) => { try { opts.onEvent?.(e); } catch { /* UI errors never stop the agent */ } };

    let protocol: 'native' | 'text' = opts.protocol === 'text' ? 'text' : 'native';
    const result: AgentResult = {
        ok: false, finalText: '', transcript: '', error: '', turns: 0, filesRead: [], filesWritten: [],
        costUsd: 0, promptTokens: 0, completionTokens: 0, protocol, finished: false,
    };
    const read = new Set<string>();
    const written = new Set<string>();
    const seenCalls = new Map<string, number>();

    const system = (): ChatMessage => ({
        role: 'system',
        content: baseSystemPrompt(protocol, opts.policy, allowText) + (opts.instructions ? `\n\n${opts.instructions}` : ''),
    });
    // Preload: put the files the task is about into the FIRST message. Saves one round trip per
    // file, and as part of the fixed prefix it is reused by providers' prompt caches every turn.
    let task = opts.task;
    if (opts.preload?.length) {
        const budget = opts.preloadChars ?? 160_000;
        const parts: string[] = [];
        const later: string[] = [];
        let used = 0;
        for (const p of [...new Set(opts.preload)]) {
            if (used >= budget) { later.push(p); continue; }
            const out = runTool('read_file', { path: p }, opts.policy);
            if (!out.ok || !out.read) continue;
            if (used + out.output.length > budget && parts.length) { later.push(p); continue; }
            parts.push(out.output);
            used += out.output.length;
            read.add(out.read);
        }
        if (parts.length) {
            emit({ type: 'tool', name: 'read_files', summary: `preloaded ${parts.length} file${parts.length === 1 ? '' : 's'}`, ok: true });
            task += `\n\n## Files already loaded (do NOT read these again)\n\n${parts.join('\n\n────────\n\n')}`;
            if (later.length) task += `\n\n(Not preloaded — read with read_files when you need them: ${later.join(', ')})`;
        }
    }
    let messages: ChatMessage[] = [system(), { role: 'user', content: task }];
    let nudges = 0;
    let verifyRounds = 0;
    let textModeSwitches = 0;

    /** Switch the conversation to the text protocol: native tool messages become plain text. */
    const toTextProtocol = (reason: string) => {
        if (protocol === 'text') return;
        protocol = 'text';
        result.protocol = 'text';
        textModeSwitches++;
        emit({ type: 'note', text: `switching to text tool protocol (${reason})` });
        messages = messages.map((m, i) => {
            if (i === 0) return system();
            if (m.role === 'tool') return { role: 'user', content: `Tool result:\n${m.content}` };
            if (m.role === 'assistant' && m.tool_calls?.length) {
                const blocks = m.tool_calls.map((c) => '```json\n' + JSON.stringify({ tool: c.function.name, args: safeJson(c.function.arguments) }) + '\n```').join('\n');
                return { role: 'assistant', content: [m.content || '', blocks].filter(Boolean).join('\n') };
            }
            return m;
        });
        // Merge consecutive user messages (some providers reject them).
        messages = messages.reduce<ChatMessage[]>((acc, m) => {
            const prev = acc[acc.length - 1];
            if (prev && prev.role === 'user' && m.role === 'user') prev.content = `${prev.content}\n\n${m.content}`;
            else acc.push({ ...m });
            return acc;
        }, []);
    };

    try {
        for (let turn = 1; turn <= maxTurns; turn++) {
            if (opts.signal?.aborted) throw new LlmError('stopped', 0, false);
            result.turns = turn;
            compactContext(messages, contextChars);

            let resp: CompletionResponse;
            try {
                resp = await complete({
                    model: opts.model, messages, tools: protocol === 'native' ? TOOL_DEFINITIONS : undefined,
                    maxTokens, temperature, signal: opts.signal, timeoutMs, reasoning: opts.reasoning ?? 'low',
                });
            } catch (err: any) {
                if (err instanceof LlmError && err.toolsRejected && protocol === 'native') {
                    toTextProtocol('the endpoint does not accept native tools');
                    turn--;
                    continue;
                }
                throw err;
            }
            result.promptTokens += resp.promptTokens;
            result.completionTokens += resp.completionTokens;
            result.costUsd += resp.costUsd;
            emit({ type: 'usage', promptTokens: resp.promptTokens, completionTokens: resp.completionTokens, costUsd: resp.costUsd });

            // Collect this turn's calls: native first; otherwise JSON written as text.
            let calls: Array<ParsedCall & { id?: string }> = resp.toolCalls.map((c) => {
                try { return { id: c.id, name: c.name, args: objectify(parseLooseJson(c.arguments)) }; } catch (e: any) {
                    return { id: c.id, name: c.name, args: {}, error: `arguments were not valid JSON (${e?.message || e}). Send the call again with valid JSON.` };
                }
            });
            let prose = resp.content || '';
            if (!calls.length && prose) {
                const parsed = parseTextToolCalls(prose);
                if (parsed.calls.length) {
                    calls = parsed.calls;
                    prose = parsed.prose;
                    // The model writes tool calls as text: talk to it that way from now on.
                    if (protocol === 'native') toTextProtocol('the model writes tool calls as text');
                }
            }
            const visible = stripThinking(prose);
            if (visible) {
                emit({ type: 'text', text: visible });
                result.transcript += (result.transcript ? '\n' : '') + visible;
            }

            if (!calls.length) {
                if (resp.finishReason === 'length') {
                    messages.push({ role: 'assistant', content: resp.content || '(cut off)' }, { role: 'user', content: NUDGE_CUT_OFF });
                    if (++nudges > 4) throw new LlmError('the model kept running out of output tokens', 0, false);
                    continue;
                }
                if (allowText && visible) {
                    result.finalText = visible;
                    result.finished = true;
                    break;
                }
                if (++nudges > 3) {
                    result.finalText = visible;
                    result.error = 'the model stopped calling tools before finishing';
                    break;
                }
                messages.push({ role: 'assistant', content: resp.content || '(no reply)' }, { role: 'user', content: NUDGE_NO_TOOL });
                continue;
            }
            nudges = 0;

            // Record the assistant turn in the protocol in use.
            if (protocol === 'native') {
                messages.push({
                    role: 'assistant',
                    content: resp.content || null,
                    tool_calls: calls.map((c, i) => ({ id: c.id || `call_${turn}_${i}`, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.args) } })),
                });
            } else {
                messages.push({ role: 'assistant', content: resp.content });
            }

            const textResults: string[] = [];
            let finished = false;
            calls.forEach((c, i) => {
                const id = c.id || `call_${turn}_${i}`;
                const canonical = canonicalToolName(c.name);
                let output: string;
                if (c.error) {
                    output = `Error: ${c.error}`;
                } else if (!canonical) {
                    output = c.name.toLowerCase().includes('command') || c.name.toLowerCase().includes('shell')
                        ? 'Running commands is not available. Use read_file / search_files to inspect the code instead.'
                        : `Unknown tool "${c.name}". Use one of: list_files, read_file, read_files, search_files, write_file, edit_file, finish.`;
                    emit({ type: 'tool', name: c.name, summary: `unknown tool ${c.name}`, ok: false });
                } else if (canonical === 'finish') {
                    finished = true;
                    const summary = String((c.args as any).summary ?? (c.args as any).result ?? '').trim();
                    if (summary) result.finalText = summary;
                    output = 'OK.';
                } else {
                    const key = `${canonical}:${JSON.stringify(c.args)}`;
                    const seen = (seenCalls.get(key) || 0) + 1;
                    seenCalls.set(key, seen);
                    const out = runTool(canonical, c.args, opts.policy);
                    if (out.read) read.add(out.read);
                    for (const r of out.reads || []) read.add(r);
                    if (out.wrote) written.add(out.wrote);
                    output = out.output;
                    if (seen >= 3 && !out.wrote) output += '\n\nNote: you have already made this exact call several times. Use what you have and move on to the next step.';
                    emit({ type: 'tool', name: canonical, summary: out.summary, ok: out.ok });
                }
                if (protocol === 'native') messages.push({ role: 'tool', tool_call_id: id, content: output });
                else textResults.push(`[${canonical || c.name}] ${output}`);
            });
            if (protocol === 'text' && textResults.length) messages.push({ role: 'user', content: `Tool results:\n${textResults.join('\n\n')}` });
            stubWrittenContent(messages, protocol, calls);

            if (finished) {
                if (opts.verify && verifyRounds < maxVerify) {
                    const follow = await opts.verify();
                    if (follow) {
                        verifyRounds++;
                        emit({ type: 'note', text: 'checking the work: more to do' });
                        messages.push({ role: 'user', content: follow });
                        continue;
                    }
                }
                result.finished = true;
                break;
            }
            if (turn === maxTurns) result.error = `stopped after ${maxTurns} turns (turn limit)`;
        }
    } catch (err: any) {
        result.error = err?.message === 'stopped' ? 'stopped' : String(err?.message || err);
        if (err instanceof LlmError && err.kind !== 'other') result.errorKind = err.kind;
    }

    result.filesRead = [...read];
    result.filesWritten = [...written];
    if (!result.finalText) result.finalText = result.transcript.split('\n').slice(-3).join('\n');
    if (result.finalText && !result.transcript.includes(result.finalText)) {
        result.transcript += (result.transcript ? '\n' : '') + result.finalText;
    }
    result.ok = !result.error && (result.finished || written.size > 0);
    return result;
}

/**
 * Once a write has been carried out, the document text inside the model's tool call is dead
 * weight: it is re-sent with EVERY later request. On a validate-full unit that is ~100KB of
 * docs re-sent on each of dozens of turns. Replace it with a stub (the file is on disk; the
 * model can read it back). Only this turn's assistant message is touched, so earlier history
 * — the part prompt caches reuse — is unchanged.
 */
function stubWrittenContent(messages: ChatMessage[], protocol: 'native' | 'text', calls: Array<ParsedCall & { id?: string }>): void {
    const STUB_OVER = 400;
    const stubArgs = (name: string | null, args: Record<string, unknown>): Record<string, unknown> => {
        if (name !== 'write_file' && name !== 'edit_file') return args;
        const out: Record<string, unknown> = { ...args };
        for (const k of ['content', 'new', 'old', 'diff']) {
            const v = out[k];
            // Worded so it cannot pass for content, and refused by write_file/edit_file if a
            // model copies it back anyway (isWritePlaceholder).
            if (typeof v === 'string' && v.length > STUB_OVER) out[k] = `[content omitted: ${v.length} chars were already written to ${String(out.path ?? 'the file')}. This note is not file content — never write it into a file; read_file the file if you need its text.]`;
        }
        return out;
    };
    for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        if (m.role !== 'assistant') continue;
        if (protocol === 'native' && m.tool_calls?.length) {
            m.tool_calls = m.tool_calls.map((c) => {
                const name = canonicalToolName(c.function.name);
                const parsed = safeJson(c.function.arguments);
                if (!parsed || typeof parsed !== 'object') return c;
                return { ...c, function: { ...c.function, arguments: JSON.stringify(stubArgs(name, parsed as Record<string, unknown>)) } };
            });
        } else if (protocol === 'text' && calls.some((c) => canonicalToolName(c.name) === 'write_file' || canonicalToolName(c.name) === 'edit_file')) {
            const prose = parseTextToolCalls(String(m.content || '')).prose;
            const blocks = calls.map((c) => '```json\n' + JSON.stringify({ tool: c.name, args: stubArgs(canonicalToolName(c.name), c.args) }) + '\n```').join('\n');
            m.content = [prose, blocks].filter(Boolean).join('\n');
        }
        return; // only the latest assistant turn
    }
}

function objectify(v: any): Record<string, unknown> {
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function safeJson(s: string): unknown {
    try { return JSON.parse(s); } catch { return s; }
}

/** Drop <think>…</think> blocks some models put in their visible content. */
function stripThinking(s: string): string {
    return String(s || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

/**
 * Keep the conversation inside a rough character budget: collapse the oldest tool outputs
 * (never the system prompt, the task, or the last few results).
 */
function compactContext(messages: ChatMessage[], budget: number): void {
    const size = () => messages.reduce((n, m) => n + (m.content?.length || 0) + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0), 0);
    if (size() <= budget) return;
    const keepFrom = Math.max(2, messages.length - 8);
    for (let i = 2; i < keepFrom && size() > budget; i++) {
        const m = messages[i];
        if ((m.role === 'tool' || (m.role === 'user' && /^Tool results?:/.test(m.content || ''))) && (m.content?.length || 0) > 400) {
            const head = (m.content || '').split('\n')[0].slice(0, 160);
            m.content = `[earlier tool output removed to save space: ${head}]`;
        }
        if (m.role === 'assistant' && m.tool_calls) {
            for (const c of m.tool_calls) {
                if (c.function.arguments.length > 600) c.function.arguments = JSON.stringify({ note: 'large arguments removed to save space' });
            }
        }
    }
}
