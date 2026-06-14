# Discovered External Integrations — AI Validator

> **Filled by**: Phase 7 of the reverse scan
> **Source**: Integration files, environment variables, service files
> **Purpose**: Document every external service used and how

---

## Integration Inventory

### 1. AI Providers (Orchestrator + ModelProvider)

| Provider | SDK/Library | Auth Method | Config Env Vars |
|---|---|---|---|
| OpenAI | openai (npm) | Bearer API key | OPENAI_API_KEY |
| Anthropic | @anthropic-ai/sdk | x-api-key header | ANTHROPIC_API_KEY |
| Google Gemini | @google-cloud/aiplatform | API key | GEMINI_API_KEY |
| Groq | OpenAI-compatible SDK | Bearer API key | GROQ_API_KEY |
| OpenRouter | OpenAI-compatible fetch | Bearer API key | Platform defaults |

**How it works**: The orchestrator picks the AI provider based on user plan and preferences. Platform API keys are set via env vars. Users can BYOK (Bring Your Own Key) via ModelProvider model.

**Error handling**: Provider errors are logged and returned. No automatic failover between providers.

### 2. PesaPal (Payment Gateway)

**Type**: Payment processing
**Files**: apps/api/src/services/PesaPalService.ts
**Endpoints**: /api/v1/plan/upgrade, /plan/ipn, /plan/verify/:orderTrackingId

**Flow**:
1. User requests plan upgrade
2. Server creates order via PesaPal API (token → IPN registration → submit order)
3. Returns paymentUrl for redirect
4. User pays on PesaPal iframe
5. PesaPal calls GET /plan/ipn (IPN callback) when status changes
6. Dashboard polls GET /plan/verify/:orderTrackingId after redirect

**Security**: No IPN signature verification ⚠️ — PesaPal IPN is just a GET with orderTrackingId query param

**Environment vars**: PESAPAL_CONSUMER_KEY, PESAPAL_CONSUMER_SECRET, PESAPAL_IPN_URL, PESAPAL_ENV

### 3. GitHub PR Review (GitHub App)

**Type**: Code review automation
**Files**: apps/api/src/integrations/github-pr-review/
**Endpoints**: /api/github-pr/webhook

**Flow**:
1. GitHub sends webhook on PR opened/synchronize/reopened
2. Server verifies HMAC-SHA256 signature (X-Hub-Signature-256)
3. Enqueues review job in in-process FIFO queue
4. Processes PR review asynchronously
5. Installs checks on the PR (success/failure with annotations)

**Security**: HMAC-SHA256 verification with configurable skip (GITHUB_WEBHOOK_SKIP_VERIFY — NEVER use in production)

**Environment vars**: GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY, GITHUB_WEBHOOK_SECRET, GITHUB_APP_CHECK_NAME

### 4. Email (Nodemailer)

**Type**: Transactional email
**Files**: apps/api/src/services/EmailService.ts

**Functions**: sendVerificationCode, sendIssueReport

**SMTP config**: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_SECURE

**Error handling**: Fire-and-forget with .catch() — failures are logged but not retried

### 5. Cline (AI Agent for Autofix)

**Type**: Headless AI code editing
**Files**: apps/api/src/integrations/autofix/

**How it works**: Initializes a Cline (vendored AI agent) controller in headless mode, enables yolo mode for file writes, instructs AI to apply fixes using write_to_file or replace_in_file tools

**Security concerns**: YOLO mode bypasses all path approval checks — the AI agent can write to ANY file on the filesystem. Only gated by `authenticate` middleware.

---

## Webhook Endpoints

| Provider | Endpoint | Events Handled | Signature Verification | Idempotent? |
|---|---|---|---|---|
| PesaPal | GET /api/v1/plan/ipn | Payment status changes | NO ⚠️ | PARTIAL (checks paidAt) |
| GitHub | POST /api/github-pr/webhook | pull_request opened/synchronize/reopened | YES (HMAC-SHA256) | YES (coalesces by PR) |

---

## Finding: PesaPal IPN Security

The PesaPal IPN endpoint at plan.ts:170-198 has NO signature verification. PesaPal sends a GET request with just `orderTrackingId` and `pesapalNotificationType` as query parameters. An attacker who discovers a valid orderTrackingId can trigger plan upgrades without paying. The only safeguard is:
1. The pending payment must have no `paidAt` timestamp
2. The transaction status is re-verified from PesaPal API (but with the same orderTrackingId that was provided)

---

## Payment Flow (Detailed)

1. `POST /plan/upgrade` with body `{ plan: "pro" }`
2. Backend calls PesaPalService.checkout():
   - Get OAuth token (caches for 4 min)
   - Register/retrieve IPN URL (cached)
   - Submit order with reference, amount, customer info, optional card details
3. Backend stores PendingPayment with orderTrackingId
4. Returns paymentUrl: `https://pay.pesapal.com/iframe/PesapalIframe3/Index?OrderTrackingId=${orderTrackingId}`
5. Frontend redirects user to PesaPal iframe
6. User enters card details on PesaPal's page (or previously provided card is used)
7. PesaPal calls GET /plan/ipn with status update
8. Dashboard polls GET /plan/verify/:orderTrackingId
9. On COMPLETED status: user plan upgraded, credits reset

---

## Integrations Findings

| Severity | Rule | File:Line | Finding | Fix |
|---|---|---|---|---|
| P0 | INT-001 | plan.ts:170-198 | PesaPal IPN endpoint has NO signature verification | Verify PesaPal IPN signature using their RSA public key |
| P0 | INT-002 | autofix/cline-engine.ts | Cline autofix enables yoloMode — bypasses all path security checks | Restrict autofix to specific directories only |
| P1 | INT-003 | modelProviders.ts:56-105 | Provider API calls (listModels, testModel) accept user-supplied apiKey and pass directly to external APIs — SSRF risk on baseUrl | Validate baseUrl against allowlist |
| P1 | INT-004 | EmailService.ts | Email sending is fire-and-forget with no retry logic | Add retry queue with exponential backoff |
| P1 | INT-005 | github-pr-review | In-process FIFO queue — lost on server restart | Use persistent queue (Agenda) |
| P1 | INT-006 | PesaPalService.ts | Card details accepted in submitOrder — stored briefly in memory | Never handle raw card data; redirect to PesaPal iframe always |
| P2 | INT-007 | PesaPalService.ts | IPN URL registration cached in memory — lost on restart | Re-register on each startup |
