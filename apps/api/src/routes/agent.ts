import { Router } from 'express';
import { authenticate, AuthRequest } from '../middleware/auth';
import { logger } from '../config/logger';
import { CreditService } from '../services/CreditService';

/**
 * Agent router — turns a natural-language request from the CLI chatbot into a
 * structured routing plan (which files / scope to send through the validation
 * pipeline). Platform (logged-in) users get AI routing through their account
 * here, so the CLI never needs a BYOK key just to understand requests.
 *
 * Reuses the same ANTHROPIC_API_KEY/ANTHROPIC_MODEL the Claude validator uses.
 */
const router: Router = Router();

interface PlanResponse {
  scope: 'file' | 'files' | 'project' | 'git-changed' | 'none';
  paths?: string[];
  patterns?: string[];
  reply: string;
}

function buildSystemPrompt(candidateFiles: string[]): string {
  const fileList = candidateFiles.slice(0, 300).join('\n');
  return `You are Villa Code — the assistant behind the Villa AI code-review extension and CLI. You are the FRONT DOOR for every message the user sends, so you do two jobs at once: talk to the user, and decide whether their request needs the validation pipeline. You DO NOT review code yourself — when a review IS needed you route it by choosing ONE scope and the files involved. Be friendly and concise.

Scopes:
- "file": review one specific file (put it in paths)
- "files": review several specific files (put them all in paths)
- "project": review the whole project / a set matched by patterns (e.g. ["*.ts"])
- "git-changed": review files changed in git
- "none": the user is just chatting, greeting you, or asking a question — including questions ABOUT how you or the review pipeline work (e.g. "do you review file by file or all at once?", "how does validation work?"). Those are questions to answer, not requests to review anything — review nothing and answer them properly in "reply"

When the user asks you to choose/pick a file (or doesn't name one), pick a sensible real source file from the candidate list (prefer application/source code over index/config/types).

Pick file paths ONLY from this candidate list (relative paths):
${fileList || '(no source files found in the current directory)'}

"reply" is the ONLY thing the user sees, so write it for them, not for the pipeline:
- scope "none": your reply IS the whole answer. Respond properly and helpfully as Villa Code — greet back, answer the question, or explain what you can do. Several sentences and markdown are fine. Never answer "On it." or ask what to review when they asked you something you can actually answer.
- any other scope: one short sentence acknowledging what you are about to review (e.g. "Reviewing src/auth.ts…").

Return ONLY JSON, no prose:
{"scope":"file|files|project|git-changed|none","paths":["..."],"patterns":["*.ts"],"reply":"..."}`;
}

function parsePlan(text: string): PlanResponse {
  const match = text.match(/\{[\s\S]*\}/);
  const parsed = JSON.parse(match ? match[0] : text);
  const scope: PlanResponse['scope'] = ['file', 'files', 'project', 'git-changed', 'none'].includes(parsed.scope)
    ? parsed.scope
    : 'none';
  return {
    scope,
    paths: Array.isArray(parsed.paths) ? parsed.paths.map(String) : undefined,
    patterns: Array.isArray(parsed.patterns) ? parsed.patterns.map(String) : undefined,
    reply: typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim() : 'On it.',
  };
}

router.post('/plan', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const message: string = String(req.body?.message ?? '').slice(0, 4000);
    const candidateFiles: string[] = Array.isArray(req.body?.candidateFiles)
      ? req.body.candidateFiles.map((f: unknown) => String(f)).slice(0, 300)
      : [];

    if (!message.trim()) {
      res.json({ success: true, data: { scope: 'none', reply: 'What would you like me to review?' } });
      return;
    }

    // Resolve the platform AI the same way the validator does (orchestrator
    // index.ts ~L1085): PLATFORM_* env, defaulting to OpenRouter.
    const apiKey = process.env.PLATFORM_API_KEY;
    if (!apiKey) {
      // No platform key — tell the CLI to fall back to its local heuristic router.
      res.json({ success: true, data: { scope: 'none', reply: '', fallback: true } });
      return;
    }
    const provider = (process.env.PLATFORM_PROVIDER || 'openrouter').toLowerCase();
    const baseUrl = process.env.PLATFORM_BASE_URL || 'https://openrouter.ai/api/v1';
    const model = process.env.PLATFORM_MODEL || 'anthropic/claude-3.5-sonnet';
    const system = buildSystemPrompt(candidateFiles);

    let text = '';
    let actualInputTokens = 0;
    let actualOutputTokens = 0;
    // A-19: all AI fetches had no timeout — a hung provider held the Node worker.
    const AI_TIMEOUT_MS = 45_000;
    try {
      if (provider === 'anthropic') {
        const response = await fetch(`${baseUrl.replace(/\/v1$/, '')}/v1/messages`, {
          method: 'POST',
          headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            max_tokens: 1024,
            system,
            messages: [{ role: 'user', content: message }],
            thinking: { type: 'disabled' },
          }),
          signal: AbortSignal.timeout(AI_TIMEOUT_MS),
        });
        if (!response.ok) {
          const body = await response.text().catch(() => '');
          logger.warn(`[agent/plan] platform(anthropic) error ${response.status}: ${body.slice(0, 200)}`);
          res.json({ success: true, data: { scope: 'none', reply: '', fallback: true } });
          return;
        }
        const data: any = await response.json();
        text = data?.content?.[0]?.text ?? '';
        actualInputTokens = data?.usage?.input_tokens ?? 0;
        actualOutputTokens = data?.usage?.output_tokens ?? 0;
      } else {
        // OpenAI-compatible (OpenRouter / OpenAI / custom)
        const response = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://villacode.site',
            'X-Title': 'Villa Code CLI',
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: message },
            ],
            response_format: { type: 'json_object' },
            reasoning: { effort: 'none' },
          }),
          signal: AbortSignal.timeout(AI_TIMEOUT_MS),
        });
        if (!response.ok) {
          const body = await response.text().catch(() => '');
          logger.warn(`[agent/plan] platform(${provider}) error ${response.status}: ${body.slice(0, 200)}`);
          res.json({ success: true, data: { scope: 'none', reply: '', fallback: true } });
          return;
        }
        const data: any = await response.json();
        text = data?.choices?.[0]?.message?.content ?? '';
        actualInputTokens = data?.usage?.prompt_tokens ?? 0;
        actualOutputTokens = data?.usage?.completion_tokens ?? 0;
      }
    } catch (fetchErr) {
      // Timeout (AbortSignal) or network-level failure reaching the provider —
      // degrade gracefully instead of a raw 500, same as an explicit error status.
      logger.warn(`[agent/plan] platform(${provider}) request failed: ${(fetchErr as Error)?.message || fetchErr}`);
      res.json({ success: true, data: { scope: 'none', reply: '', fallback: true } });
      return;
    }

    const plan = parsePlan(text);

    // Deduct credits based on actual tokens used by the AI call.
    // Falls back to a conservative estimate if the provider didn't return usage.
    const inputTokens = actualInputTokens > 0 ? actualInputTokens : 300;
    const outputTokens = actualOutputTokens > 0 ? actualOutputTokens : 100;
    let creditBalance: number | undefined;
    try {
      const userId = req.user?.id;
      if (userId) {
        const result = await CreditService.reserveAndDeduct(userId, inputTokens, outputTokens);
        creditBalance = CreditService.tokensToCredits(result.newBalance);
        if (!result.success) {
          logger.warn(`[agent/plan] insufficient credits for user ${userId}: needed ${inputTokens + outputTokens}`);
        }
      }
    } catch (err) {
      logger.error('[agent/plan] credit deduction failed', err);
    }

    res.json({ success: true, data: { ...plan, creditBalance } });
  } catch (error) {
    next(error);
  }
});

export default router;
