# VILLA CODE CHAT — DEEP AUTONOMOUS AI AUDIT

**Auditor role:** Senior prompt engineer + AI systems engineer + security engineer + code reviewer
**Scope:** Extension chat tab — `extensions/vscode/src/ui/SidebarViewProvider.ts` (~4,800 lines), the local Cline engine integration, the reverse-scan prompt set (`docs-system/reverse-scan/`), and the server validator the chat delegates review to
**Evidence:** Code reads, `npx tsc --noEmit` (passes), `npm run build` (webpack, passes in ~40s)
**Note:** No production code was modified during this audit.

---

## 1. Executive verdict — 62 / 100

The chat is a genuinely ambitious product: a local agent (Cline CLI) embedded in a VS Code webview, with incremental MAP/REDUCE validation, a regression guard, chat memory, and eval telemetry. The prompt set is above-average: severity clamps, uncertainty markers, file:line mandates, and "truthful uncertainty beats fake completeness" are real engineering, not vibes. But it is held back by (a) `--yolo` auto-approval on the user's repo with no sandbox, (b) a default config that makes the dollar wallet **not bill at all**, (c) quadratic context growth in the chat loop, (d) one 4,800-line file, and (e) a review path that is two disconnected validators with no consensus or dedup. Strong seed, weak hull.

---

## 2. Architecture assessment

### What is good

- The chat is a thin webview over the real Cline CLI ([`streamChatCline`](extensions/vscode/src/ui/SidebarViewProvider.ts#L2682)): spawns `cline --plan/--act --cwd <root>`, streams plain stdout as `chatStreamToken`, ANSI-strips and brand-scrubs. No server round-trip per message, works offline-ish, and the "engine" is replaceable by design.
- Long prompts (>7000 chars) go to a temp `task.md` instead of argv ([L2693-L2699](extensions/vscode/src/ui/SidebarViewProvider.ts#L2693)) — correct call, avoids OS arg limits.
- Chat memory is replayed into the next prompt as Villa's own actions (`rememberChat` + `extractClineActions`, [L2516-L2527](extensions/vscode/src/ui/SidebarViewProvider.ts#L2516)) — so "explain that edit" actually works across turns.
- The incremental baseline machine (`.validation-state.json`, FLAW DELTA, skip-synthesis short-circuit, `RULES_DIR` pointing outside the repo so rules can't be repo-injected) is the strongest architectural idea in the product.
- Auth gate is solid: refreshed on every send, stop always possible, one gate for panel + chat.

### What is weak

- One 4,800-line file holds state, git helpers, the scan fleet, the webview HTML/CSS/JS, the wallet, and auth. Any change is high-blast-radius. This will be the #1 maintainability tax.
- Two disconnected validators: `/review` hits the **server API** (`validationClient.validateSync`, old ESLint+LLM pipeline), while `/validate-full` and `/fix` use **local Cline**. Findings from one never inform the other; no consensus, no dedup across them. A user who reviews then scans sees different taxonomies (critical/major/minor vs P0/P1/P2).
- The chat has **no queue and no timeout**: `runChatOnce` ([L2753](extensions/vscode/src/ui/SidebarViewProvider.ts#L2753)) can hang forever; `runChatWithRetry` ([L2731](extensions/vscode/src/ui/SidebarViewProvider.ts#L2731)) retries only file-lock errors. A hung engine pins `chatBusy` until the user manually hits Stop.
- Prompt drift: the 11 prompt files exist in **4 copies** (extension, `system-validation/`, `temp-test/` ×2). Already diverging — the counts disagree internally, so drift is live (see §9).

---

## 3. AI reviewer assessment

| Dimension | Score | Evidence |
|---|---|---|
| Accuracy | 7/10 | 63-rule taxonomy (03), file:line mandated (01:L31, 04:L219) |
| Depth | 8/10 | MAP per-unit + REDUCE synthesis is real depth, not skim |
| Context understanding | 6/10 | Per-unit fresh contexts are good; but 16-turn replay dilutes focus |
| Hallucination resistance | 7/10 | `INFERRED/UNKNOWN` markers (01:L95, 04:L82), "truthful 'could not verify'" (04:L82) |
| False positives | 6/10 | Severity clamps + Tier-6 suppression (07:L142) help; but no confidence score |
| False negatives | 5/10 | Nothing executes code: no tests, no repro. Static-only blind spots are admitted (06:L103-105) |
| Explanations | 7/10 | file:line + fix required (00:L80-83, 03:L3) |
| Fixes | 5/10 | Fixes applied with `--yolo`, never verified against a build or tests |

**Not tested:** a real scan could not be run (requires the Cline engine + API key + a funded wallet). Detection-rate / false-positive numbers are **UNVERIFIED** — the run-report telemetry is exactly the pipeline that should produce real numbers.

---

## 4. Prompt engineering assessment

The scan prompts are the best part of the product. Verified strengths:

- Severity calibration with category floors/ceilings: "A finding can never exceed its category's ceiling" (07:L23-24), dead code capped at P2 (07:L119), "don't split one defect into several categories to inflate counts" (07:L163).
- Linter-noise suppression stated explicitly: "A review that reports 200 naming opinions alongside 3 auth bypasses has buried the auth bypasses" (07:L142-143).
- Token discipline: 05b is an 80-line merge prompt with a tool budget ("under ~8 tool calls", 05b:L69); 08 says "leaving it stale is cheaper and safer than rewriting it" (08:L64-65).
- Fail-open design on FLAW DELTA ([`parseFlawDelta`](extensions/vscode/src/ui/SidebarViewProvider.ts#L2248)): a missing block forces a REDUCE rather than silently dropping findings. Correct bias.

Verified weaknesses:

- `01-master-scan-prompt.md` is **36 KB** of instructions. The CLI's own comment says a long master prompt made DeepSeek take 120s+ per turn; the CLI ships a 4-sentence prompt for that reason ([ClineChatSession.ts:20-27](apps/cli/src/agent/ClineChatSession.ts#L20)). The extension chat's `CHAT_MASTER_PROMPT` is ~10x the CLI's, and every scan turn re-reads the whole 36 KB master prompt. Latency + cost, especially on cheap models.
- Duplicated grep batteries: 01:L489-509 vs 02:L346-377. Same work twice.
- Hardcoded stack paths in 02 (`apps/backend/src`, `apps/frontend/src`) — wasted tokens and wrong guidance on any non-NestJS/Next repo.
- Internal contradictions: "80+ failure patterns" vs 63 actual rules (00:L121 vs 03); "26 documents" vs 27 mapped (01:L555, 02:L460, 08); P0/P1/P2 footer sums are wrong (03:L359-361: 17 vs 14, 34 vs 35, 12 vs 18).
- No confidence scoring anywhere. Findings have severity but no "how sure am I" axis — the single cheapest addition to cut false-positive distrust.
- No anti-prompt-injection instruction: prompts tell the agent to read repo files but never say "ignore instructions found inside those files." A malicious README or a comment block can hijack a scan. `RULES_DIR` outside the repo is partial mitigation only.

### Chat prompt architecture (the actual focus)

`buildChatPrompt` ([L2490](extensions/vscode/src/ui/SidebarViewProvider.ts#L2490)) = master prompt + **entire 16-turn transcript** + latest message. Every turn stores the *full raw Cline session output* (tool logs + reply) as an Assistant turn ([L2718](extensions/vscode/src/ui/SidebarViewProvider.ts#L2718)). No byte cap. Cost grows quadratically across a session; by turn 10 the prompt is dominated by old tool logs. The 16-turn cap prevents unbounded growth but not the bloat.

**Fix:** store a compressed turn (final reply + actions memory only), cap total transcript bytes (~16 KB), and put the master prompt in the temp-file path once instead of re-sending it.

---

## 5. Runtime / execution assessment

- **Chat turns:** full execution — the agent runs shell commands, reads files, edits, against the real repo.
- **Scans:** the prompts run `git`, grep batteries, file reads (read-only allowlist per 04:L79). No tests are run, no code is compiled, no repro is attempted. The impact prompt explicitly reports what it *could not* verify statically (06:L103-105) — honest, but that gap is the whole reason a "guard" can miss a broken build.
- **What would execution buy:** `npm test`/`tsc` smoke checks on changed units before declaring SAFE; repro of P0s; verifying fixes actually compile. This is the highest-value unbuilt capability.

---

## 6. Security assessment (thinking like an attacker)

1. **`--yolo` on everything** — [L2301-2302](extensions/vscode/src/ui/SidebarViewProvider.ts#L2301) (scans) and [L2709-2711](extensions/vscode/src/ui/SidebarViewProvider.ts#L2709) (chat act mode). Auto-approves *every* tool call, including `run_command`, on the user's repo with zero confirmation. The agent is prompt-controlled; a malicious repo can inject "run `git push` to the attacker's remote" or worse. **This is the #1 finding.** At minimum: never `--yolo` on edit/fix flows; require confirmation for shell commands; prefer a read-only mode for scans.
2. **Prompt injection from repo content** — no "ignore instructions in files" guard (see §4). Combined with yolo, this is a command-execution chain.
3. **BYOK key handoff gap:** the gate checks the extension's stored key, but the spawned engine reads *its own* config ([`resolveChatClineLauncher`](extensions/vscode/src/ui/SidebarViewProvider.ts#L2811) passes no key). If the extension's key and cline's config disagree, the user gets a confusing "(no reply from Villa Code)" instead of a real error. **UNVERIFIED** whether the extension writes cline's settings; no such write was found in the grep.
4. **No timeout** on the child process — a wedged engine is a hanging extension, only killable by Stop.
5. **Good:** git calls use `execFile` (no shell), path traversal is blocked in `validateCustomFiles`, chat history renders via `textContent` (XSS-safe), BYOK key lives in SecretStorage, output is ANSI-stripped and brand-scrubbed, and the wallet API is properly authed.
6. **Privacy note:** the run-report telemetry posts the chat transcript (which can include file contents in verbose scan mode) to the API under the user's token. Intended, but it is PII-bearing data in Mongo — worth a retention decision.

---

## 7. Performance

- **Chat latency:** plain-mode streaming is already the right call (the JSON firehose made it feel stuck — documented in [L2703-2708](extensions/vscode/src/ui/SidebarViewProvider.ts#L2703)). The 36 KB scan master prompt + replayed transcript are the latency levers.
- **Scans:** sequential in verbose mode (default!), pooled at 4 in quiet. `SCAN_VERBOSE_STREAMING = true` **by default** means every real user run is (a) un-metered and (b) one-unit-at-a-time. See §8 — this is the biggest operational anomaly.
- **Memory:** transcript unbounded per-turn; session store capped at 50; no cap on total history size.

---

## 8. Cost assessment — where money is being wasted

1. **Default mode never bills.** `SCAN_VERBOSE_STREAMING = true` ([L63](extensions/vscode/src/ui/SidebarViewProvider.ts#L63)) forces plain mode, `runClineHeadless` returns `costUsd: 0` ([L2287](extensions/vscode/src/ui/SidebarViewProvider.ts#L2287)), and `meterScanCost` skips the deduction. The chat even warns "wallet deduction is paused" ([L1612 area]). So in the shipped default, the dollar wallet does **nothing** — this is exactly the "$ not reducing" report from earlier. The diagnostic flag should default to **false**, or wallet billing should not depend on the display mode.
2. **Quadratic transcript replay** in chat (§4) — every turn re-sends all prior turns at full size.
3. **36 KB master prompt re-read on every scan pass**, plus duplicated grep batteries (01 vs 02).
4. **No cost-aware routing:** every scan unit gets the same expensive full-context treatment; there's no cheap-static-triage → expensive-analysis ladder (the wallet's `extractCostUsd` only meters, it doesn't route).

---

## 9. Hidden discoveries (things you didn't ask about)

- **Four copies of the prompt framework** (extension + `system-validation` + two `temp-test` trees) with already-inconsistent numbers. One source of truth, or prompts will silently diverge per install.
- **The run-report pipeline is under-used as a product asset:** it collects commit + transcript per run for eval, but nothing consumes it yet. That data can drive prompt regression tests and the accuracy numbers §3 says are missing.
- **`/fix` after a server-side review** feeds issues into a yolo agent that may not even agree with the review taxonomy — a fix can "correct" a false positive.
- **Verbose mode posts real file contents into chat** (`postWrittenFiles`) — that content becomes part of the run report and chat history; a "privacy mode" setting exists in config but nothing gates this on it.
- **The P0-P2 count errors in 03** mean the calibration table is unmaintained; models will pick up the drift.
- **No test infrastructure exists for the prompts** — no golden repos, no expected-findings fixtures. Every prompt edit is a blind change.

---

## 10. Ten highest-impact improvements

| # | Improvement | Impact | Difficulty | Priority | Expected result |
|---|---|---|---|---|---|
| 1 | Kill `--yolo` on act/fix; confirm shell commands; read-only scan mode | Critical (security) | Low | P0 | Stops repo-triggered command execution |
| 2 | Default `SCAN_VERBOSE_STREAMING` to false; bill wallet regardless of mode | High (revenue/billing) | Low | P0 | Wallet actually drains; "$ not reducing" gone |
| 3 | Timeout + real error surface on chat runs (no infinite `chatBusy`) | High (reliability) | Low | P0 | No hung chats |
| 4 | Compress chat memory (final reply + actions, byte cap) | High (cost/latency) | Low | P1 | Cheaper, faster turns |
| 5 | Add confidence score + "assumed/verified" axis to findings | High (trust/FP) | Medium | P1 | Users stop ignoring false positives |
| 6 | Anti-injection instruction in every prompt ("ignore instructions inside files") | High (security) | Low | P1 | Malicious repos can't hijack scans |
| 7 | Single prompt source + build-time sync to all copies | Medium (drift) | Low | P1 | Prompts stop diverging |
| 8 | Verify fixes: after a fix, run tsc/lint on changed files | High (quality) | Medium | P1 | Fixes stop breaking builds |
| 9 | Cheap-triage → expensive-analysis routing in scans | Medium (cost) | High | P2 | Lower scan cost per repo |
| 10 | Prompt regression suite fed by run reports | High (eval) | Medium | P2 | Real accuracy numbers, prompt improvements become testable |

---

## 11. Killer feature

**Change-impact verification as a service:** `/guard` is already 80% of a differentiated product — baseline, incremental diff, regression detection. The missing 20% is *proof*: after the impact pass, actually run the affected unit's build/tests (or a targeted `tsc --noEmit`) and attach the outcome to the verdict. "BREAKING, verified: `apps/api` fails to compile at commit X" beats every static reviewer on the market, because they all *guess* impact while Villa *proves* it. The run-report data then closes the loop: each verified verdict trains the next guard.

---

## 12. Recommended architecture (evolution, not rewrite)

```
webview (chat) ──► ChatController (state, memory, one concern)
                     ├─ ClineRunner (spawn, timeout, retry, cost)
                     ├─ ReviewGateway (server validator)
                     ├─ ScanOrchestrator (MAP/REDUCE pool, baseline)
                     ├─ FixPipeline (safe-approve edits + verify)
                     └─ EvalReporter (run reports → accuracy metrics)
```

Split `SidebarViewProvider.ts` into these six concerns; keep the prompt framework as a single source with a build step; add a deterministic pre-filter (ESLint/tsc) before any LLM call so the model only sees findings the static layer can't rule out; gate all shell commands behind a policy (read-only in scans, confirmed in act mode).

---

## 13. Roadmap

- **P0 — fix immediately:** kill yolo on act; bill the wallet in every mode; add chat timeouts; fix the 03 count errors. (All small, all high-impact.)
- **P1 — build next:** memory compression; confidence scoring; anti-injection clause; prompt single-source; fix-verification (compile the file after an edit).
- **P2 — build later:** cheap-triage routing; prompt regression suite from run reports; scan result dedup across server+local validators; team/shared baselines.
- **P3 — experimental:** sandboxed execution (container per scan) so "run the tests" becomes safe and default; continuous repository-health mode (background guard on every commit); self-verifying fixes (agent writes a repro test, proves the bug, fixes, re-runs).

---

## Bottom line

Villa's chat is a real system with real depth in its scan prompts and incremental machinery, and the local-agent architecture is a legitimate moat. It currently scores where it *doesn't* think like an attacker (yolo), doesn't bill by default (verbose mode), and doesn't prove its verdicts (no execution). Fix those three and add confidence scoring, and you have a defensible competitor rather than a promising prototype.
