import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn, execFile } from 'child_process';
import { ValidationClient } from '../client/ValidationClient';
import { ValidationResult } from '../types/shared';
import {
    ChatPlan,
    planHeuristic,
    describeEmptyGitScope,
    resolvePaths,
    resolveTargets,
    scanSourceFiles,
    PROJECT_FILE_CAP,
} from '../agent/ChatPlanner';
import { AuthManager } from '../auth/AuthManager';
import type { InlineDiffProvider } from '../providers/InlineDiffProvider';
import * as secretsManager from '../auth/SecretsManager';
import { runAgent, type AgentModel, type ReasoningLevel } from '../agent/villaAgent';
import { resolveAgentModel, isMaskedKey } from '../agent/agentModel';
// The engine hand-off protocol (prompt, @@VILLA marker filter, dispatch, engine command
// lines) and the engine-output readers live in vscode-free modules so the test suite
// runs the exact code shipped here. See test/ and `npm test` / `npm run test:engine`.
import {
    ChatTurn,
    VillaCommandRequest,
    VillaMarkerFilter,
    EngineGeneration,
    EngineLauncher,
    buildChatPrompt as buildVillaChatPrompt,
    buildChatEngineArgs,
    buildScanEngineArgs,
    buildScanEngineEnv,
    V3_HOOKS_SUBDIR,
    buildFixPrompt,
    dispatchVillaCommand,
    findNestedRepos,
    splitHandOffPaths,
    anchorInNestedRepos,
    readGitUser,
} from '../chat/villaProtocol';
import { stripAnsi, renderEngineEvent, extractEngineCostUsd, scanGuardHookScript } from '../chat/engineOutput';
import { discoverServices, splitServiceIntoLayers, listSourceFiles, planMisplacedDocMoves, type ScanService } from '../chat/serviceDiscovery';
import { isWritePlaceholder } from '../agent/agentTools';

/**
 * THE command registry — one source for the slash menu, `/help`, the dispatcher and the
 * typo hint.
 *
 * There used to be three separate lists that had already drifted: the menu showed eight
 * commands, /help listed a different seven (omitting /guard, advertising /verbose which the
 * menu did not show), and the dispatcher quietly accepted a dozen more that appeared in
 * neither. Three lists cannot disagree if there is only one.
 *
 * `local: true` means the command needs no network, no API key and no credits, so it is
 * dispatched BEFORE the auth gate.
 */
const SLASH_COMMAND_SPECS: Array<{ cmd: string; aliases?: string[]; ico: string; desc: string; menu: boolean; local?: boolean }> = [
    { cmd: 'review-file',         aliases: ['reviewfile'],                 ico: 'R', desc: 'Review the file currently open',        menu: true },
    { cmd: 'review-full-project', aliases: ['review-project', 'reviewproject'], ico: 'P', desc: 'Review the whole project',        menu: true },
    { cmd: 'review',              aliases: ['validate'],                   ico: 'r', desc: 'Review specific files or the project',  menu: false },
    { cmd: 'validate-full',       aliases: ['fullvalidate', 'scan'],       ico: 'V', desc: 'Deep repo scan + docs pack',            menu: true },
    { cmd: 'rescan',              aliases: ['revalidate'],                 ico: 'v', desc: 'Deep scan again from scratch',          menu: false },
    { cmd: 'guard',               aliases: ['impact', 'check-changes'],    ico: 'G', desc: 'Did my changes break anything?',        menu: true },
    { cmd: 'fix',                                                          ico: 'F', desc: 'Apply fixes for issues I found',        menu: true },
    { cmd: 'byok',                                                         ico: 'K', desc: 'Configure your own provider API key',   menu: true,  local: true },
    { cmd: 'verbose',                                                      ico: 'E', desc: 'Show the AI\'s work during deep scans', menu: true,  local: true },
    { cmd: 'summary',                                                      ico: '#', desc: 'Summarize the last review',             menu: true,  local: true },
    { cmd: 'topup',               aliases: ['pay', 'addcredit'],           ico: '$', desc: 'Add validation credit',                 menu: false, local: true },
    { cmd: 'clear',                                                        ico: 'C', desc: 'Clear this conversation',               menu: true,  local: true },
    { cmd: 'help',                                                         ico: '?', desc: 'Show what I can do',                    menu: true,  local: true },
];

/** Every accepted spelling → its canonical command. */
const SLASH_ALIAS_MAP: Map<string, string> = new Map(
    SLASH_COMMAND_SPECS.flatMap((s) => [s.cmd, ...(s.aliases || [])].map((a) => [a, s.cmd] as [string, string])),
);
/** Canonical names of commands that need no network/credits (dispatched before the gate). */
const LOCAL_SLASH_COMMANDS: Set<string> = new Set(
    SLASH_COMMAND_SPECS.filter((s) => s.local).flatMap((s) => [s.cmd, ...(s.aliases || [])]),
);

/** `/help` text, rendered from the same registry the menu and dispatcher use. */
function renderSlashHelp(): string {
    const lines = SLASH_COMMAND_SPECS.map((s) => {
        const names = [s.cmd, ...(s.aliases || [])].map((n) => `/${n}`).join(' · ');
        return `  ${names} — ${s.desc}`;
    });
    return 'Commands:\n' + lines.join('\n') + '\nOr just talk — I review, fix, and explain.';
}

/** Closest known command to a mistyped one, by simple edit distance. */
function nearestSlashCommand(typed: string): string | null {
    const all = [...SLASH_ALIAS_MAP.keys()];
    const dist = (a: string, b: string): number => {
        const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
        for (let j = 0; j <= b.length; j++) d[0][j] = j;
        for (let i = 1; i <= a.length; i++) {
            for (let j = 1; j <= b.length; j++) {
                d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            }
        }
        return d[a.length][b.length];
    };
    let best: string | null = null;
    let bestD = Infinity;
    for (const c of all) {
        const dd = dist(typed.toLowerCase(), c);
        if (dd < bestD) { bestD = dd; best = c; }
    }
    // Only suggest a genuinely close match — otherwise treat the text as chat.
    return best !== null && bestD <= Math.max(2, Math.floor(typed.length / 3)) ? best : null;
}

/**
 * What a deep-validation run actually achieved — so a caller can tell "documented" apart
 * from "returned early".
 *
 * chatRunFullValidation used to return void while having six ways to end without writing
 * anything (no docs-system, no prompts, no units, empty wallet, nothing to re-scan, or
 * zero units completed). /guard awaited it and checked only the cancel flags, so every
 * silent exit looked exactly like success — guard then ran its review and impact steps and
 * printed a verdict derived from documentation that was never produced. An empty wallet in
 * particular showed the pay card and then still announced "Impact verdict: SAFE".
 */
type ScanOutcome = { documented: boolean; reason?: string };

/** One saved conversation, listed in the chat history drawer. */
interface ChatSession {
    id: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    turns: ChatTurn[];
}
const CHAT_SESSIONS_KEY = 'villa.chat.sessions';
const CHAT_MAX_SESSIONS = 50;
// CHAT_MASTER_PROMPT lives in ../chat/villaProtocol.
const CHAT_MAX_TURNS = 16;
// Prompts up to this size go INLINE on argv. Only beyond it do we fall back to a temp
// file, because the "read this file" indirection makes the agent loop on re-reading the
// instructions instead of doing the work (measured against the real engine: 5 re-reads and
// 0 files documented via a file, versus 0 re-reads and 10 of 13 documented inline).
// Windows caps a command line near 32767 chars, so this stays well under it.
// Hard stops for a chat run. Plan mode NEVER exits on its own: the engine answers via
// its plan-respond tool and then stays alive waiting for a follow-up that can't arrive
// (we spawn with stdin ignored), so without these a run hangs forever. We normally
// finish the moment the answer arrives; these only catch the abnormal paths.
const CHAT_IDLE_TIMEOUT_MS = 90 * 1000;
const CHAT_MAX_RUN_MS = 10 * 60 * 1000;
// Deep full-validation runs many single-agent Cline processes in parallel — one per
// service/app/package. This caps how many run at once. Cost scales with concurrency
// but total spend is the same (we trade money for wall-clock, not for extra work);
// the only real ceiling is the AI provider's rate limit. Raise if you have headroom.
const SCAN_CONCURRENCY = 4;
// DIAGNOSTIC TOGGLE (default OFF — production behavior). When true, scan passes (MAP,
// REDUCE, /guard impact) stream Cline's live plain-text output into the chat — the same
// visible "how it thinks" behavior as a normal chat message — instead of running quietly
// and only posting short "▸ scanning X…" notes. This is for tracing what a unit actually
// does and where tokens go during incremental runs. Side effects while true:
//  - scan units run ONE AT A TIME (chat can only show one live stream at a time), so
//    SCAN_CONCURRENCY is ignored for scans;
//  - Cline runs in plain mode (no --json), so per-run $ cost cannot be extracted and
//    wallet deduction is skipped for scans — a chat note says so up front.
// Default FALSE: quiet parallel headless mode (--json), real cost extracted, and the
// dollar validation wallet IS billed for every scan pass.
//
// Read from the `aiValidator.verboseScanStreaming` setting so it can be toggled from the
// Settings UI without editing source and rebuilding. Read through a function (not a
// module-level const) so flipping the setting takes effect on the NEXT run — a const was
// captured once at module load, which meant the toggle did nothing until a window reload.
/** How many validate-full units run at once (aiValidator.scanConcurrency, 1-12, default 6). */
const scanConcurrency = (): number => {
    const n = Number(vscode.workspace.getConfiguration('aiValidator').get<number>('scanConcurrency') ?? 6);
    return Math.max(1, Math.min(12, Number.isFinite(n) ? Math.round(n) : 6));
};

/**
 * Hidden reasoning level (aiValidator.agentReasoning). Scans default to the model's own level:
 * benchmarked on a 6-file unit, lowering it was 2-5x faster but reported about half the flaws
 * (it missed a fail-open webhook secret and a paid-before-fulfilled ordering bug). Chat turns
 * default to 'low' — a quick answer matters more there. An explicit setting applies to both.
 */
const agentReasoning = (kind: 'scan' | 'chat'): ReasoningLevel => {
    const levels = ['default', 'off', 'low', 'medium', 'high'];
    const cfg = vscode.workspace.getConfiguration('aiValidator').inspect<string>('agentReasoning');
    const set = String(cfg?.workspaceFolderValue ?? cfg?.workspaceValue ?? cfg?.globalValue ?? '').toLowerCase();
    if (levels.includes(set)) return set as ReasoningLevel;
    return kind === 'scan' ? 'default' : 'low';
};

const scanVerboseStreaming = (): boolean =>
    vscode.workspace.getConfiguration('aiValidator').get<boolean>('verboseScanStreaming') ?? false;
// Max MAP passes for one oversized unit before we accept it as incomplete. A unit
// finishes by writing UNIT-COMPLETE.md; big units (e.g. a 600-file frontend) checkpoint
// via REMAINING.md and resume next pass, so this bounds "loop until done" so a broken
// unit can't loop forever. ~15 passes × ~60 files/pass covers ~900 files per unit.
const MAX_UNIT_PASSES = 15;
// A layer bigger than this is split further (see splitServiceIntoLayers in chat/serviceDiscovery.ts). One agent works in
// one context window; a layer it cannot finish burns every pass, holds a pool slot for the
// whole run, and by never completing forces the expensive full-synthesis path instead of
// the cheap incremental merge. ~120 files is roughly what one unit finished reliably in
// end-to-end runs.
const LAYER_MAX_FILES = 120;
// Bound on how deep the splitter may descend. Without it a deeply nested tree could
// produce thousands of one-file layers, each paying full per-agent startup cost.
const LAYER_MAX_DEPTH = 3;
// Scan-pass timeouts. Deliberately much larger than the chat equivalents (90s idle / 10 min
// cap): a deep pass legitimately runs long, and a pass killed early loses that unit's work
// for the run. These exist only to stop a WEDGED child from holding a pool slot forever —
// previously runClineHeadless had no timer at all and only Stop could recover.
// Idle is rearmed by every stdout/stderr chunk, so a slow-but-alive pass is never cut.
const SCAN_IDLE_TIMEOUT_MS = 8 * 60 * 1000;
const SCAN_MAX_PASS_MS = 45 * 60 * 1000;
// How much of a unit's ledger must be filled in before its baseline may advance. Below 1.0
// because a pass may legitimately checkpoint a few entries for the next run; high enough
// that a unit which filled 1 of 500 stubs cannot mark all 500 files validated forever.
const LEDGER_COMPLETE_RATIO = 0.9;
// Bumped whenever scan behaviour changes. The panel prints it at the start of every deep
// validation so a STALE Extension Development Host is obvious immediately: VS Code keeps
// running the bundle it loaded at launch, so editing and rebuilding the source changes
// nothing until the host is reloaded — and the resulting run looks like a code bug while
// actually being old code. If this number is not the current one, press Ctrl+R.
const SCAN_BUILD_ID = 'scan-7';

// stripAnsi lives in ../chat/engineOutput.

/**
 * Rebrand scrub — the underlying agent engine may still emit the word "Cline"
 * (its baked-in name). Villa Code must never surface that name to the user, so
 * we rewrite any occurrence to "Villa Code" before it reaches the webview.
 * Case-preserving for the common forms; also catches the "npm i -g cline"
 * install hint and "@cline" scoped references.
 */
function scrubBrand(input: string): string {
    if (!input) return '';
    // Whole-word "Cline"/"CLINE"/"cline", but NOT when it's a path segment
    // (e.g. "node_modules\cline\dist\cli.mjs") — \b treats \ and / as word
    // boundaries same as spaces, so a bare word-boundary match rewrote real
    // file paths into "node_modules\Villa Code\dist\cli.mjs", corrupting them.
    return input
        .replace(/(?<![\\/\w])CLINE(?![\\/\w])/g, 'VILLA CODE')
        .replace(/(?<![\\/\w])Cline(?![\\/\w])/g, 'Villa Code')
        .replace(/(?<![\\/\w])cline(?![\\/\w])/g, 'Villa Code');
}

// XSS sanitization helper
function sanitizeString(input: string | undefined): string {
    if (!input) return '';
    return input
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#x27;')
        .replace(/\//g, '&#x2F;');
}

function sanitizeIssue(issue: any): any {
    if (!issue || typeof issue !== 'object') return issue;
    return {
        ...issue,
        message: sanitizeString(issue.message),
        code: sanitizeString(issue.code),
        fileName: sanitizeString(issue.fileName),
        severity: sanitizeString(issue.severity)
    };
}

export class SidebarViewProvider implements vscode.WebviewViewProvider {
    public static readonly viewType = 'ai-validator-sidebar';

    private view?: vscode.WebviewView;
    private lastResult?: ValidationResult;
    private appendToHistory: boolean = false;
    private webviewReady: boolean = false;
    private pendingSendTimer?: NodeJS.Timeout;
    private authManager?: AuthManager;
    private messageDisposable?: vscode.Disposable;
    private onTokenBalance?: (balance: number | null) => void;
    private balancePollingInterval?: NodeJS.Timeout;
    // Last time we hit /model-providers, in ms. Throttles dashboard sync so
    // sendAuthStatus (which fires often) doesn't hammer the endpoint.
    private lastDashboardSyncAt = 0;
    private static readonly DASHBOARD_SYNC_THROTTLE_MS = 60_000;
    // ── Chat tab (real Cline agent) state ──
    private chatTranscript: ChatTurn[] = [];
    // AI-improvement telemetry: while /validate-full or /guard runs, buffer every chat
    // message the run posts plus the commit it validated, then POST it to the backend
    // report route when the run finalizes — so we can evaluate and improve the AI.
    private chatRunLog: string[] = [];
    private chatRunCommand: string | null = null;
    private chatRunStartedAt = 0;
    // Which saved conversation the transcript belongs to. A fresh id per window start means
    // reopening VS Code begins a new chat rather than silently appending to an old one.
    private chatSessionId: string = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    private chatChild?: ReturnType<typeof spawn>;
    private chatBusy = false;
    /**
     * Set when the engine emits a @@VILLA:<command> line during a chat turn
     * (see CHAT_MASTER_PROMPT). streamChatCline picks it up after the turn ends
     * and runs the real command. Cleared before every run.
     */
    private chatPendingVillaCommand: VillaCommandRequest | null = null;
    // Set by Stop. Reviews are an in-process loop over files (not a child process), so
    // killChatChild can't end them — the loop has to check this between files.
    private chatCancelled = false;
    // Deep full-validation pool: every in-flight per-unit Cline process, so a Stop can
    // kill the whole fleet, plus a cancel flag the pool loop checks between units.
    private scanChildren = new Set<ReturnType<typeof spawn>>();
    /** Running agent turns/passes (chat and scans), aborted by Stop. */
    private agentControllers = new Set<AbortController>();
    /** True while one concurrent scan agent holds the live-narration slot. */
    private scanStreamBusy = false;
    /** Nesting depth of withChatRun, so only the outermost start/end reaches the webview. */
    private chatRunDepth = 0;
    /** Baseline that step ① wants to record, held until /guard's step ③ succeeds (see G1). */
    private pendingGuardBaseline: { dir: string; state: { commit?: string; timestamp?: string; pendingUnits?: string[] } } | null = null;
    /** Take and clear the held baseline. A method so narrowing at the call site can't
     *  collapse the field's type — it is assigned from a different method. */
    private takePendingGuardBaseline(): { dir: string; state: { commit?: string; timestamp?: string; pendingUnits?: string[] } } | null {
        const v = this.pendingGuardBaseline;
        this.pendingGuardBaseline = null;
        return v;
    }
    private scanCancelled = false;
    private chatCreditBalance: number | null = null;
    // Dollar validation-wallet balance, shown live in the chat status line.
    private chatWalletBalance: number | null = null;
    // Last known auth gate result, shared with the chat tab so the chat uses the
    // SAME gate as the panel (not a second, separate one). Populated by
    // sendAuthStatus — the one place auth/hasApiKey/credits are computed.
    private chatAuth: { isAuthenticated: boolean; hasApiKey: boolean; outOfCredits: boolean } = {
        isAuthenticated: false, hasApiKey: false, outOfCredits: false,
    };
    // When the chat triggers a review, update() renders the results INTO the chat
    // (like the CLI shows results inline) instead of only the Panel tab.
    private chatAwaitingReview = false;
    // Findings from the last chat-triggered review, so "fix" can use them (CLI way).
    private chatLastReview: Array<{ fileName: string; issues: any[] }> = [];
    // Inline review of engine edits (Accept / Reject per change); set by extension.ts.
    private inlineDiff: () => InlineDiffProvider | undefined = () => undefined;

    /** Called by extension.ts right after construction. */
    setInlineDiff(get: () => InlineDiffProvider | undefined): void {
        this.inlineDiff = get;
    }

    constructor(
        private readonly _extensionUri: vscode.Uri,
        private readonly validationClient: ValidationClient,
        authManager?: AuthManager,
        onTokenBalance?: (balance: number | null) => void,
        // Optional so existing callers keep working; without it chat history simply
        // isn't persisted (the current conversation still works exactly as before).
        private readonly storage?: vscode.Memento
    ) {
        this.authManager = authManager;
        this.onTokenBalance = onTokenBalance;
    }

    // FIX: Add dispose method for cleanup
    dispose(): void {
        if (this.pendingSendTimer) {
            clearTimeout(this.pendingSendTimer);
            this.pendingSendTimer = undefined;
        }
        if (this.balancePollingInterval) {
            clearInterval(this.balancePollingInterval);
            this.balancePollingInterval = undefined;
        }
        this.messageDisposable?.dispose();
        this.killChatChild();
        this.view = undefined;
    }

    resolveWebviewView(webviewView: vscode.WebviewView): void {
        this.view = webviewView;
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [this._extensionUri]
        };

        webviewView.webview.html = this.getWebviewContent();
        this.webviewReady = false;

        webviewView.webview.onDidReceiveMessage(async (message) => {
            switch (message.command) {
                case 'ready':
                    this.webviewReady = true;
                    this.flush();
                    await this.sendAuthStatus();
                    this.sendSettings();
                    this.startBalancePolling();
                    break;
                case 'copyIssueToClipboard':
                    await this.copyIssueToClipboard(message.issue);
                    break;
                case 'copyAllIssuesToClipboard':
                    await this.copyAllIssuesToClipboard(message.issues, message.fileName);
                    break;
                case 'gotoIssue':
                    this.gotoIssue(message);
                    break;
                case 'showSettings':
                    this.showSettingsPanel();
                    break;
                case 'showAccount':
                    this.showAccountPanel();
                    break;
                case 'login':
                    await vscode.commands.executeCommand('aiValidator.login');
                    await this.sendAuthStatus();
                    break;
                case 'signup':
                    await vscode.commands.executeCommand('aiValidator.signup');
                    break;
                case 'logout':
                    await vscode.commands.executeCommand('aiValidator.logout');
                    await this.sendAuthStatus();
                    break;
                case 'refreshAuth':
                    await this.sendAuthStatus();
                    break;
                case 'openApiKeyPage':
                    await vscode.commands.executeCommand('aiValidator.openApiKeyPage');
                    break;
                case 'openSubscribePage': {
                    const cfg = vscode.workspace.getConfiguration('aiValidator');
                    const apiUrl = (cfg.get('apiUrl') as string || 'https://extention-4ky7.onrender.com').replace(/\/+$/, '');
                    const explicitDashboardUrl = cfg.get('dashboardUrl') as string | undefined;
                    const isProduction = apiUrl.includes('render.com') || apiUrl.includes('vercel.app');
                    const dashUrl = explicitDashboardUrl || (isProduction
                        ? (cfg.get('productionDashboardUrl') as string || apiUrl.replace(':3000', ':3002'))
                        : apiUrl.replace(':3000', ':3002'));
                    await vscode.env.openExternal(vscode.Uri.parse(`${dashUrl}/usage`));
                    break;
                }
                case 'fetchModels':
                    await this.fetchModels(message.provider, message.apiKey, message.baseUrl);
                    break;
                case 'saveApiKey':
                    await this.saveApiKey(message.provider, message.apiKey, message.model, message.source, message.baseUrl);
                    break;
                case 'validateFile':
                    await vscode.commands.executeCommand('aiValidator.validateFile');
                    break;
                case 'validateWorkspace':
                    await vscode.commands.executeCommand('aiValidator.validateWorkspace');
                    break;
                case 'validateCustomFiles':
                    await vscode.commands.executeCommand('aiValidator.validateCustomFiles', message.filePaths);
                    break;
                case 'validationTopUp':
                    await this.handleValidationTopUp(Number(message.amount));
                    break;
                case 'openValidationPay':
                    await this.openValidationPayForm();
                    break;
                case 'openSettings':
                    await vscode.commands.executeCommand('workbench.action.openSettings', 'aiValidator');
                    break;
                case 'getSettings':
                    this.sendSettings();
                    break;
                case 'updateSetting':
                    await this.updateSetting(message.key, message.value);
                    break;
                case 'chatReady':
                    this.view?.webview.postMessage({ command: 'chatStatus', text: this.chatStatusLine() });
                    // Push the current gate to the chat tab and refresh it so the
                    // composer reflects login/key/credit state the moment the tab
                    // opens — same gate the panel uses.
                    this.postChatAuth();
                    this.sendAuthStatus().catch(() => {});
                    break;
                case 'chatSend':
                    await this.handleChatMessage(String(message.text || ''));
                    break;
                case 'chatStop':
                    // Two kinds of work can be running: a Cline child process, and an
                    // in-process review loop. Kill one, flag the other.
                    this.chatCancelled = true;
                    this.killChatChild();
                    this.view?.webview.postMessage({ command: 'chatStreamEnd', aborted: true });
                    break;
                case 'chatClear':
                    // "Clear" wipes what's on screen but must NOT destroy the saved copy —
                    // that's what Delete is for. Persist first, then blank the view.
                    await this.persistCurrentChat();
                    this.chatTranscript = [];
                    this.view?.webview.postMessage({ command: 'chatCleared' });
                    this.postChatHistory();
                    break;
                case 'chatHistory':
                    this.postChatHistory();
                    break;
                case 'chatNew':
                    await this.startNewChat();
                    break;
                case 'chatOpen':
                    await this.openChatSession(String(message.id || ''));
                    break;
                case 'chatDelete':
                    await this.deleteChatSession(String(message.id || ''));
                    break;
            }
        });

        this.flush();
    }

    show(preserveFocus?: boolean) {
        if (this.view?.show) {
            this.view.show(preserveFocus ?? true);
        }
    }

    showAccountPanel() {
        this.show();
        if (!this.view) return;
        // Refresh auth + balance before the popup is visible, so the user sees
        // the actual current state instead of whatever updateAuthUI was last
        // called with. Race-fix: if the initial sendAuthStatus on startup hit
        // the brief window where isAuthenticated hadn't loaded or the credit
        // fetch timed out, the popup would stay stuck on "Not logged in" forever
        // until the user clicked the in-panel Refresh button.
        this.sendAuthStatus().catch(() => {});
        this.view.webview.postMessage({ command: 'showAccountPanel' });
    }

    showInlineAuthRequired(isAuthenticated: boolean = false, hasApiKey: boolean = false, outOfCredits: boolean = false) {
        console.log(`[SidebarViewProvider] showInlineAuthRequired called: isAuthenticated=${isAuthenticated}, hasApiKey=${hasApiKey}, outOfCredits=${outOfCredits}`);
        this.show();
        if (this.view) {
            console.log('[SidebarViewProvider] Sending showInlineAuthRequired message to webview');
            this.view.webview.postMessage({
                command: 'showInlineAuthRequired',
                isAuthenticated,
                hasApiKey,
                outOfCredits
            });
        } else {
            console.error('[SidebarViewProvider] Cannot show auth required - webview view is undefined');
        }
    }

    hideInlineAuthRequired() {
        if (this.view) {
            this.view.webview.postMessage({ command: 'hideInlineAuthRequired' });
        }
    }

    async updateAuthState(isAuthenticated: boolean, hasApiKey: boolean, user: { email?: string; name?: string } | null) {
        if (!this.view) return;
        // Immediate optimistic update from the tokens we just received (e.g. the
        // browser-login URI callback), so the panel reflects it without delay.
        this.view.webview.postMessage({
            command: 'updateAuth',
            isAuthenticated,
            hasApiKey,
            user
        });
        // Follow with the authoritative refresh — this is the ONLY path that also
        // calls postChatAuth(), which closes the chat tab's "please log in" gate.
        // Without it, finishing login in the browser leaves the chat gate open
        // until something else happens to trigger a refresh (e.g. clicking Login
        // again) — the gate never finds out login already succeeded.
        this.sendAuthStatus().catch(() => { /* best-effort */ });
    }

    update(result: ValidationResult, options?: { appendToHistory?: boolean }) {
        this.lastResult = result;
        this.appendToHistory = options?.appendToHistory ?? false;
        this.show();
        this.flush();
        // If the chat tab kicked off this review, mirror the results into the chat
        // (CLI-style inline results) in addition to the Panel tab.
        if (this.chatAwaitingReview) {
            this.chatAwaitingReview = false;
            this.renderReviewToChat(result);
        }
    }

    updateDiscoveryInfo(info: {
        fileCount: number;
        totalSizeBytes: number;
        estimatedCost: number;
        estimatedTimeSeconds: number;
        costBreakdown?: any;
        model: string;
    }) {
        if (!this.view) return;
        this.view.webview.postMessage({
            command: 'updateDiscoveryInfo',
            data: info
        });
    }

    private flush() {
        if (!this.view || !this.lastResult) return;

        if (this.pendingSendTimer) {
            clearTimeout(this.pendingSendTimer);
        }

        if (this.webviewReady) {
            this.view.webview.postMessage({
                command: 'setResult',
                data: this.lastResult,
                appendToHistory: this.appendToHistory
            });
            // Refresh balance ~1s after result arrives (let server finish credit deduction)
            setTimeout(() => this.refreshCreditBalance(), 1000);
            setTimeout(() => this.refreshWalletBalance(), 1200);
            return;
        }

        this.pendingSendTimer = setTimeout(() => {
            if (this.view && this.webviewReady && this.lastResult) {
                this.view.webview.postMessage({
                    command: 'setResult',
                    data: this.lastResult,
                    appendToHistory: this.appendToHistory
                });
                setTimeout(() => this.refreshCreditBalance(), 1000);
            setTimeout(() => this.refreshWalletBalance(), 1200);
            }
        }, 250);
    }

    private async sendAuthStatus() {
        if (!this.view) return;

        try {
            const isAuthenticated = this.authManager ? await this.authManager.isAuthenticated() : false;
            const user = isAuthenticated && this.authManager ? this.authManager.getCurrentUser() : null;
            const config = vscode.workspace.getConfiguration('aiValidator');
            // Both keys live in SecretStorage now — they are NOT in the Settings UI.
            const legacyApiKey = secretsManager.getApiKey();
            const byokKey = secretsManager.getByokApiKey();
            const byokProvider = (config.get<string>('provider') || '').trim();

            // Fetch credit balance if authenticated.
            // The 5s timeout used to be too tight on cold-start: the API would
            // respond at ~6-8s and the AbortController killed the fetch, the
            // catch silently swallowed it, balance stayed null, and the webview's
            // updateBalance ignores null — which is why the badge never appeared
            // until the user clicked refresh. Bumped to 15s and we retry one
            // more time on failure before giving up.
            let creditBalance: number | null = null;
            let plan: string | null = null;
            if (isAuthenticated && this.authManager) {
                const fetched = await this.fetchCreditsWithRetry();
                creditBalance = fetched.creditBalance;
                plan = fetched.plan;
                this.chatCreditBalance = creditBalance;
                this.postChatStatus();
            }

            // `hasApiKey` here means "user has a valid pathway to validate" — NOT just the
            // legacy X-API-Key. A JWT-authenticated free user with credits can validate via
            // the backend; a BYOK user can validate locally. Either path satisfies the UI's
            // "ready to validate" state, so we don't nag them with "API Key Required".
            // Credit exhaustion (creditBalance <= 0) is handled at validate-time elsewhere.
            const hasLegacyApiKey = legacyApiKey.length > 0;
            const hasByokConfigured = byokKey.length > 10 && byokProvider.length > 0;
            const hasApiKey = isAuthenticated || hasLegacyApiKey || hasByokConfigured;

            // Notify panel with token balance
            if (this.onTokenBalance) this.onTokenBalance(creditBalance);

            // Remember the gate result so the chat send-path and the chat UI use
            // the SAME auth decision the panel uses — no separate gate.
            this.chatAuth = { isAuthenticated, hasApiKey, outOfCredits: creditBalance !== null && creditBalance <= 0 };

            // Send auth status immediately
            this.view.webview.postMessage({
                command: 'updateAuth',
                isAuthenticated,
                hasApiKey,
                user: user ? { email: user.email, name: user.name } : null,
                creditBalance,
                plan
            });

            // Mirror the SAME auth state into the chat tab. The chat webview
            // listener only receives 'chat'-prefixed messages, so the panel's
            // 'updateAuth' never reached it — that's why the chat felt
            // disconnected from the gates. This closes the loop.
            this.postChatAuth();

            // Dashboard is the source of truth for BYOK. Sync on every auth-status
            // refresh so a key change (or removal) in the dashboard propagates to
            // the extension automatically. Throttled inside the method so frequent
            // sendAuthStatus calls don't hammer /model-providers.
            if (isAuthenticated) {
                this.syncApiKeyFromDashboard().catch(() => {});
            }
        } catch (err) {
            console.error('[SidebarViewProvider] Error in sendAuthStatus:', err);
            // Send fallback state
            this.view.webview.postMessage({
                command: 'updateAuth',
                isAuthenticated: false,
                hasApiKey: false,
                user: null
            });
            this.chatAuth = { isAuthenticated: false, hasApiKey: false, outOfCredits: false };
            this.postChatAuth();
        }
    }

    /**
     * Shared credit fetch with retry. Returns { creditBalance, plan } where
     * both are null when the call fails after all retries. Used by both
     * sendAuthStatus (initial load) and refreshCreditBalance (polling +
     * post-validation refresh) so they have identical behaviour.
     *
     * Per-attempt timeout: 15s (was 5s — too tight on cold start, see
     * sendAuthStatus comment). Retries once on any failure (network, abort,
     * non-OK status). Total worst case ~30s, still well under the 30s
     * polling cadence so we don't queue calls.
     */
    private async fetchCreditsWithRetry(maxAttempts: number = 2): Promise<{ creditBalance: number | null; plan: string | null }> {
        if (!this.authManager) return { creditBalance: null, plan: null };

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                const token = await this.authManager.ensureValidToken();
                if (!token) return { creditBalance: null, plan: null };

                let apiUrl = vscode.workspace.getConfiguration('aiValidator').get('apiUrl') as string || 'https://extention-4ky7.onrender.com';
                apiUrl = apiUrl.replace(/\/$/, '');

                const ctrl = new AbortController();
                const timer = setTimeout(() => ctrl.abort(), 15000);
                try {
                    const resp = await fetch(`${apiUrl}/api/v1/usage/credits`, {
                        signal: ctrl.signal,
                        headers: { 'Authorization': `Bearer ${token}` }
                    });
                    if (resp.ok) {
                        const json = await resp.json();
                        return {
                            creditBalance: json.data?.creditBalance ?? null,
                            plan: json.data?.plan ?? null
                        };
                    }
                    // 401 here means the access token was rejected. ensureValidToken
                    // refreshes when <5min from expiry — the next attempt will get
                    // a fresh token from secrets (forced by ensureValidToken's
                    // refresh path if the current one is dead).
                } finally {
                    clearTimeout(timer);
                }
            } catch {
                // Swallow and retry — network errors, aborts, JSON parse failures.
            }
            // Brief backoff before retry. Skipped on the last attempt.
            if (attempt < maxAttempts) {
                await new Promise(r => setTimeout(r, 1000));
            }
        }
        return { creditBalance: null, plan: null };
    }

    private async refreshCreditBalance(): Promise<void> {
        if (!this.view || !this.authManager) return;
        const { creditBalance, plan } = await this.fetchCreditsWithRetry();
        if (creditBalance === null) return;
        if (this.onTokenBalance) this.onTokenBalance(creditBalance);
        this.chatCreditBalance = creditBalance;
        this.view.webview.postMessage({ command: 'updateBalance', creditBalance, plan });
        this.postChatStatus();
    }

    private startBalancePolling(): void {
        if (this.balancePollingInterval) return;
        // Refresh immediately on webview ready, then every 30s.
        this.refreshCreditBalance();
        this.refreshWalletBalance();
        this.balancePollingInterval = setInterval(() => {
            this.refreshCreditBalance();
            this.refreshWalletBalance();
        }, 30000);
    }

    /** Refresh the dollar validation-wallet balance shown in the chat status line. */
    private async refreshWalletBalance(): Promise<void> {
        if (!this.view || !this.authManager) return;
        const bal = await this.getValidationBalance();
        if (!bal) return;
        this.chatWalletBalance = bal.displayBalanceUsd;
        this.postChatStatus();
    }

    private async syncApiKeyFromDashboard(): Promise<string | null> {
        if (!this.authManager) return null;

        // Throttle: at most one fetch per DASHBOARD_SYNC_THROTTLE_MS. The gate
        // protects /model-providers when sendAuthStatus fires repeatedly (sidebar
        // refresh, auth events, periodic polls). Stamp BEFORE the network call so
        // concurrent callers all see the same "recent" timestamp.
        const now = Date.now();
        if (now - this.lastDashboardSyncAt < SidebarViewProvider.DASHBOARD_SYNC_THROTTLE_MS) {
            return null;
        }
        this.lastDashboardSyncAt = now;

        try {
            const token = await this.authManager.ensureValidToken();
            if (!token) return null;

            let apiUrl = vscode.workspace.getConfiguration('aiValidator').get('apiUrl') as string || 'https://extention-4ky7.onrender.com';
            apiUrl = apiUrl.replace(/\/$/, '');
            
            // Fetch model providers from dashboard with timeout
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 5000); // 5 second timeout
            
            const response = await fetch(`${apiUrl}/api/v1/model-providers`, {
                signal: controller.signal,
                method: 'GET',
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });
            clearTimeout(timeoutId);

            const data = await response.json();
            const config = vscode.workspace.getConfiguration('aiValidator');

            if (data.success && Array.isArray(data.data) && data.data.length > 0 && data.data[0].apiKey) {
                const provider = data.data[0];
                // The server only ever returns the key MASKED ("...9c10"); the real one stays
                // encrypted server-side. Storing that mask over the real local key broke every
                // call ("Missing Authentication header"). Keep the key the user entered; only
                // a real, unmasked key from the server may replace it.
                if (!isMaskedKey(provider.apiKey)) await secretsManager.setByokApiKey(provider.apiKey);
                else if (isMaskedKey(secretsManager.getByokApiKey())) await secretsManager.clearByokApiKey();
                await config.update('provider', provider.provider, vscode.ConfigurationTarget.Global);
                await config.update('model', provider.defaultModel, vscode.ConfigurationTarget.Global);

                console.log('[SidebarViewProvider] Synced BYOK key from dashboard');
                return provider.apiKey;
            }

            // Backend says this user has no BYOK provider configured. Clear any stale local BYOK
            // so a previously-BYOK user (or another account on this machine) doesn't keep
            // bypassing the backend with leftover credentials.
            if (secretsManager.getByokApiKey()) {
                await secretsManager.clearByokApiKey();
                await config.update('provider', '', vscode.ConfigurationTarget.Global);
                await config.update('model', '', vscode.ConfigurationTarget.Global);
                console.log('[SidebarViewProvider] Cleared stale BYOK — current user has no provider on dashboard');
            }
        } catch (error) {
            console.error('[SidebarViewProvider] Failed to sync API key from dashboard:', error);
        }

        return null;
    }

    private sendSettings() {
        if (!this.view) return;

        const config = vscode.workspace.getConfiguration('aiValidator');
        this.view.webview.postMessage({
            command: 'settingsData',
            settings: {
                autoValidate: config.get('autoValidate') ?? false,
                privacyMode: config.get('privacyMode') ?? 'third-party-allowed',
                maxIssues: config.get('maxIssues') ?? -1,
                workspaceMaxFiles: config.get('workspaceMaxFiles') ?? 5,
                workspaceLocalOnly: config.get('workspaceLocalOnly') ?? false,
                apiUrl: config.get('apiUrl') ?? 'https://extention-4ky7.onrender.com'
            }
        });
    }

    private async updateSetting(key: string, value: unknown) {
        const config = vscode.workspace.getConfiguration('aiValidator');
        await config.update(key, value, vscode.ConfigurationTarget.Global);
    }

    private formatIssuePrompt(issue: unknown): string {
        const i = issue as Record<string, unknown>;
        const range = i?.range as Record<string, unknown> | undefined;
        const line = Number(range?.startLine ?? i?.line ?? 1);
        const column = Number(range?.startCol ?? i?.column ?? 1);
        const fileName = String(i?.fileName ?? i?.file ?? '').trim();
        const severity = String(i?.severity ?? 'info');
        const source = String(i?.source ?? 'validator');
        const message = String(i?.message ?? '').trim();
        
        let prompt = 'Fix the following issue in my code.\n\n';
        if (fileName) prompt += `File: ${fileName}\n`;
        prompt += `Location: Line ${line}, Column ${column}\n`;
        prompt += `Severity: ${severity}\n`;
        prompt += `Source: ${source}\n\n`;
        prompt += `Issue: ${message || 'Unknown issue'}\n\n`;
        prompt += 'Please explain the root cause and propose a concrete code change.';
        return prompt;
    }

    private formatAllIssuesPrompt(issues: unknown[], fileNameHint?: string): string {
        const fileName = fileNameHint ?? this.lastResult?.metadata?.fileName ?? '';
        let prompt = 'Fix the following issues in my code.\n\n';
        if (fileName) prompt += `File: ${fileName}\n\n`;
        
        const list = Array.isArray(issues) ? issues : [];
        for (let i = 0; i < list.length; i++) {
            const issue = list[i] as Record<string, unknown>;
            const range = issue?.range as Record<string, unknown> | undefined;
            const line = Number(range?.startLine ?? issue?.line ?? 1);
            const severity = String(issue?.severity ?? 'info');
            const source = String(issue?.source ?? 'validator');
            const msg = String(issue?.message ?? '').trim() || 'Unknown issue';
            prompt += `${i + 1}. [${severity}] (${source}) Line ${line}: ${msg}\n`;
        }
        prompt += '\nPlease propose prioritized fixes with concrete code changes.';
        return prompt;
    }

    private async copyIssueToClipboard(issue: unknown) {
        try {
            const prompt = this.formatIssuePrompt(issue);
            await vscode.env.clipboard.writeText(prompt);
            this.view?.webview.postMessage({ command: 'copiedIssue' });
        } catch {
            this.view?.webview.postMessage({ command: 'copyError' });
        }
    }

    private async copyAllIssuesToClipboard(issues: unknown[], fileName?: string) {
        try {
            const prompt = this.formatAllIssuesPrompt(issues, fileName);
            await vscode.env.clipboard.writeText(prompt);
            this.view?.webview.postMessage({ command: 'copiedAll' });
        } catch {
            this.view?.webview.postMessage({ command: 'copyError' });
        }
    }

    private gotoIssue(message: { fileName: string; line: number; column: number }) {
        vscode.workspace.openTextDocument(message.fileName).then(doc => {
            vscode.window.showTextDocument(doc).then(editor => {
                const line = Math.max(0, (message.line || 1) - 1);
                const col = Math.max(0, (message.column || 1) - 1);
                const pos = new vscode.Position(line, col);
                editor.selection = new vscode.Selection(pos, pos);
                editor.revealRange(new vscode.Range(pos, pos));
            });
        });
    }

    private showSettingsPanel() {
        this.view?.webview.postMessage({ command: 'showSettingsPanel' });
    }

    private async fetchModels(provider: string, apiKey: string, baseUrl?: string) {
        if (!this.authManager) {
            this.view?.webview.postMessage({ command: 'modelFetchError', message: 'Not authenticated' });
            return;
        }

        try {
            const token = await this.authManager.ensureValidToken();
            if (!token) {
                this.view?.webview.postMessage({ command: 'modelFetchError', message: 'Not authenticated' });
                return;
            }

            let apiUrl = vscode.workspace.getConfiguration('aiValidator').get('apiUrl') as string || 'https://extention-4ky7.onrender.com';
            apiUrl = apiUrl.replace(/\/$/, '');
            
            const response = await fetch(`${apiUrl}/api/v1/model-providers/models`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ provider, apiKey, ...(baseUrl ? { baseUrl } : {}) })
            });

            const data = await response.json();
            
            if (data.success && data.data?.models) {
                this.view?.webview.postMessage({ 
                    command: 'displayModels', 
                    models: data.data.models 
                });
            } else {
                this.view?.webview.postMessage({ 
                    command: 'modelFetchError', 
                    message: data.warning?.message || 'Failed to fetch models' 
                });
            }
        } catch (error) {
            console.error('[SidebarViewProvider] Failed to fetch models:', error);
            this.view?.webview.postMessage({ 
                command: 'modelFetchError', 
                message: 'Network error. Check your connection.' 
            });
        }
    }

    private async saveApiKey(provider: string, apiKey: string, model: string, source?: string, baseUrl?: string) {
        if (!this.authManager) {
            vscode.window.showErrorMessage('Not authenticated');
            return;
        }

        try {
            const token = await this.authManager.ensureValidToken();
            if (!token) {
                vscode.window.showErrorMessage('Not authenticated');
                return;
            }

            let apiUrl = vscode.workspace.getConfiguration('aiValidator').get('apiUrl') as string || 'https://extention-4ky7.onrender.com';
            // Remove trailing slash if present
            apiUrl = apiUrl.replace(/\/$/, '');
            
            // Save the model provider to backend
            const response = await fetch(`${apiUrl}/api/v1/model-providers`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                    provider,
                    name: `${provider} - ${model}`,
                    apiKey,
                    defaultModel: model,
                    ...(baseUrl ? { baseUrl } : {}),
                })
            });

            let data;
            const responseText = await response.text();
            try {
                data = JSON.parse(responseText);
            } catch {
                data = { success: false, error: { message: `Server error: ${response.status} - ${responseText.substring(0, 100)}` } };
            }
            
            if (data.success) {
                // Key → SecretStorage; provider/model are non-sensitive metadata.
                const config = vscode.workspace.getConfiguration('aiValidator');
                await secretsManager.setByokApiKey(apiKey);
                await config.update('provider', provider, vscode.ConfigurationTarget.Global);
                await config.update('model', model, vscode.ConfigurationTarget.Global);
                // OpenAI-compatible providers need their endpoint; others use the known one.
                await config.update('byokBaseUrl', provider === 'custom' ? (baseUrl || '') : '', vscode.ConfigurationTarget.Global);

                vscode.window.showInformationMessage('API key saved successfully!');

                if (source === 'chat') {
                    // The /byok card lives inline in the chat stream, not the panel's
                    // auth-required overlay — dismiss that card specifically instead.
                    this.view?.webview.postMessage({ command: 'chatByokSaved' });
                } else {
                    // Dismiss inline auth-required overlay so validate buttons are visible again
                    this.hideInlineAuthRequired();
                }

                // Refresh auth status to update UI
                await this.sendAuthStatus();
            } else {
                const errorMsg = data.error?.message || data.message || `Failed to save API key (${response.status})`;
                vscode.window.showErrorMessage(errorMsg);
            }
        } catch (error: any) {
            console.error('[SidebarViewProvider] Failed to save API key:', error);
            vscode.window.showErrorMessage(`Failed to save API key: ${error.message || 'Check your connection'}`);
        }
    }

    // ════════════════════════════════════════════════════════════════════
    // CHAT TAB — drives the REAL Cline agent and streams it into the webview.
    // A replica of the terminal CLI chatbot: chat/explain (plan mode), fix/edit
    // (act mode, real file edits), review/validate (existing Villa commands).
    // ════════════════════════════════════════════════════════════════════

    private postChat(msg: unknown): void {
        // Exactly ONE chatStreamStart/End pair may reach the webview per turn. Inner steps
        // of a long run post their own (a review renderer, each scan pass, guard's steps),
        // and the webview flips Stop back to Send on the first End it sees — while the host
        // still has chatBusy === true, so the user's next message is silently dropped.
        // Suppress the inner pairs; the outermost withChatRun owns the real boundary.
        const cmd = (msg as { command?: string } | null)?.command;
        if (cmd === 'chatStreamStart' && this.chatRunDepth > 1) { this.captureChatRunLog(msg); return; }
        if (cmd === 'chatStreamEnd' && this.chatRunDepth > 1) { this.captureChatRunLog(msg); return; }
        this.view?.webview.postMessage(msg);
        this.captureChatRunLog(msg);
    }

    /** Buffer chat output while a /validate-full or /guard run is active. */
    private captureChatRunLog(msg: unknown): void {
        if (!this.chatRunCommand) return;
        const m = msg as { command?: string; text?: string } | null;
        if (!m || typeof m.text !== 'string' || !m.text) return;
        if (m.command === 'chatUserMessage') {
            this.chatRunLog.push(`[user] ${m.text}`);
        } else if (m.command === 'chatNote' || m.command === 'chatAssistantText' || m.command === 'chatStreamError') {
            this.chatRunLog.push(m.text);
        }
    }

    /** Mark the start of a reportable run and reset its buffer. */
    private startChatRunCapture(command: string): void {
        this.chatRunCommand = command;
        this.chatRunStartedAt = Date.now();
        this.chatRunLog = [];
    }

    /**
     * Submit the buffered run (command + commit + full AI transcript) to the backend
     * report route for evaluation. Fire-and-forget: telemetry must never break the chat.
     */
    private submitChatRunReport(opts: {
        root: string;
        head?: string | null;
        baseline?: string | null;
        changed?: string[];
        deleted?: string[];
    }): void {
        const command = this.chatRunCommand;
        const log = this.chatRunLog;
        const startedAt = this.chatRunStartedAt;
        this.chatRunCommand = null;
        this.chatRunLog = [];
        this.chatRunStartedAt = 0;
        if (!command || log.length === 0) return;

        void (async () => {
            try {
                if (!this.authManager) return;
                const token = await this.authManager.ensureValidToken();
                if (!token) return;
                let apiUrl = vscode.workspace.getConfiguration('aiValidator').get('apiUrl') as string || 'https://api.villacode.site';
                apiUrl = apiUrl.replace(/\/$/, '');

                let message: string | null = null;
                if (opts.head) {
                    const raw = await this.runGit(['log', '-1', '--format=%B', opts.head], opts.root);
                    message = raw ? raw.trim() || null : null;
                }

                const body = {
                    command,
                    commit: opts.head ? {
                        head: opts.head,
                        baseline: opts.baseline || null,
                        message,
                        changedFiles: opts.changed || [],
                        deletedFiles: opts.deleted || [],
                    } : null,
                    workspaceName: path.basename(opts.root),
                    transcript: log,
                    durationMs: startedAt ? Date.now() - startedAt : null,
                    finishedAt: new Date().toISOString(),
                };
                await fetch(`${apiUrl}/api/v1/feedback/ai-run`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                    body: JSON.stringify(body),
                });
            } catch {
                // Telemetry is best-effort — never surface errors to the user.
            }
        })();
    }

    private killChatChild(): void {
        if (this.chatChild) {
            try { this.chatChild.kill(); } catch { /* ignore */ }
            this.chatChild = undefined;
        }
        // Also stop any running deep-validation fleet.
        this.scanCancelled = true;
        for (const c of this.scanChildren) { try { c.kill(); } catch { /* ignore */ } }
        this.scanChildren.clear();
        for (const c of this.agentControllers) { try { c.abort(); } catch { /* ignore */ } }
        this.agentControllers.clear();
        this.chatBusy = false;
    }

    private chatWorkspaceRoot(): string {
        return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || os.homedir();
    }

    private chatStatusLine(): string {
        const workspace = path.basename(this.chatWorkspaceRoot());
        const wallet = this.chatWalletBalance !== null
            ? ` · $${this.chatWalletBalance.toFixed(2)} wallet`
            : '';
        const credits = this.chatCreditBalance !== null
            ? ` · ${this.chatCreditBalance.toLocaleString()} credits`
            : '';
        return `Villa Code · ${workspace}${wallet}${credits}`;
    }

    private postChatStatus(): void {
        this.view?.webview.postMessage({ command: 'chatStatus', text: this.chatStatusLine() });
    }

    /**
     * Push the current auth gate to the chat tab. The chat webview gates its
     * composer on this — same isAuthenticated/hasApiKey/outOfCredits the panel
     * uses, computed once in sendAuthStatus. When gated, the chat shows an
     * inline notice and disables input instead of silently swallowing sends.
     */
    private postChatAuth(): void {
        this.view?.webview.postMessage({
            command: 'chatAuth',
            isAuthenticated: this.chatAuth.isAuthenticated,
            hasApiKey: this.chatAuth.hasApiKey,
            outOfCredits: this.chatAuth.outOfCredits,
        });
    }

    private async handleChatMessage(text: string): Promise<void> {
        const trimmed = text.trim();
        if (!trimmed) return;
        // Never drop a message in silence. A run in progress used to swallow the next send
        // entirely — no echo, no error — which reads as the extension being broken.
        if (this.chatBusy) {
            this.postChat({
                command: 'chatNote',
                text: '⏳ A run is still in progress — press the Stop button to interrupt it, then send this again.',
            });
            return;
        }

        // LOCAL commands answer without the network, so they must not sit behind the
        // login / API-key / credits gate: a user who is logged out or out of credits could
        // not read /help or clear the transcript — the two things most likely to help them.
        if (trimmed.startsWith('/')) {
            const localCmd = trimmed.slice(1).split(/\s+/)[0].toLowerCase();
            const localArg = trimmed.slice(1).split(/\s+/).slice(1).join(' ').trim();
            if (LOCAL_SLASH_COMMANDS.has(localCmd)) {
                this.postChat({ command: 'chatUserMessage', text: trimmed });
                switch (localCmd) {
                    case 'help':
                        this.postChat({ command: 'chatNote', text: renderSlashHelp() });
                        return;
                    case 'clear':
                        this.chatTranscript = []; this.chatLastReview = [];
                        this.postChat({ command: 'chatCleared' });
                        return;
                    case 'summary':
                        this.chatShowSummary();
                        return;
                    case 'verbose':
                        await this.chatToggleVerbose(localArg);
                        return;
                    case 'topup': case 'pay': case 'addcredit':
                        await this.openValidationPayForm();
                        return;
                    case 'byok':
                        // Rendered INLINE in the chat stream, not the panel tab — must stay
                        // reachable when the normal chat auth gate is blocking the composer,
                        // otherwise users cannot reach the form needed to unblock it. Same
                        // reasoning as /help and /clear, hence local: true above.
                        this.view?.webview.postMessage({ command: 'chatByokForm' });
                        return;
                }
            }
        }

        // Gate the chat with the SAME rule the panel uses. We refresh auth first
        // (updates chatAuth + the chat UI), then read the shared gate result —
        // no separate/duplicate gate logic here.
        await this.sendAuthStatus();
        const { isAuthenticated, hasApiKey, outOfCredits } = this.chatAuth;
        if (!isAuthenticated) {
            this.postChat({ command: 'chatNote', text: '🔒 Please log in to use Villa Chat. Open the 👤 Account panel to sign in or sign up.' });
            this.postChatAuth();
            return;
        }
        if (!hasApiKey) {
            this.postChat({ command: 'chatNote', text: '🔑 Add an API key (or subscribe) to use Villa Chat. Open the 👤 Account panel to configure a provider.' });
            this.postChatAuth();
            return;
        }
        if (outOfCredits) {
            this.postChat({ command: 'chatNote', text: '💳 You are out of credits. Subscribe to Pro or add your own API key to keep chatting.' });
            this.postChatAuth();
            return;
        }

        this.postChat({ command: 'chatUserMessage', text: trimmed });

        // ── Slash commands — replica of the CLI's /commands ──
        if (trimmed.startsWith('/')) {
            const [cmd, ...rest] = trimmed.slice(1).split(/\s+/);
            const arg = rest.join(' ').trim();
            switch (cmd.toLowerCase()) {
                case 'fix':
                    await this.chatRunFix(arg); return;
                case 'validate-full': case 'fullvalidate': case 'scan':
                    await this.chatRunFullValidation({ fresh: /\b(fresh|full|rescan|scratch|zero)\b/i.test(arg) }); return;
                case 'guard': case 'impact': case 'check-changes':
                    // Wrapped so ONE stop control covers all three steps — guard previously
                    // had none of its own, relying on whatever step ① happened to post.
                    // finally-clear the held baseline: chatRunGuard has many early returns
                    // (cancel, missing prompt, impact failure) and a baseline left pending
                    // must never be picked up by a later, unrelated run.
                    await this.withChatRun(async () => {
                        try { await this.chatRunGuard(); }
                        finally { this.pendingGuardBaseline = null; }
                    });
                    return;
                case 'rescan': case 'revalidate':
                    await this.chatRunFullValidation({ fresh: true }); return;
                case 'topup': case 'pay': case 'addcredit':
                    await this.openValidationPayForm(); return;
                case 'review-file': case 'reviewfile':
                    await this.withChatRun(() => this.chatReviewActiveFile()); return;
                case 'review-full-project': case 'review-project': case 'reviewproject':
                    await this.withChatRun(() => this.chatReviewFullProject()); return;
                case 'review': case 'validate':
                    await this.withChatRun(() => this.chatRunReview(arg || 'review the project')); return;
                case 'summary':
                    this.chatShowSummary(); return;
                case 'clear':
                    this.chatTranscript = []; this.chatLastReview = []; this.postChat({ command: 'chatCleared' }); return;
                case 'verbose':
                    await this.chatToggleVerbose(arg); return;
                case 'help':
                    this.postChat({ command: 'chatNote', text: renderSlashHelp() });
                    return;
                default: {
                    // A mistyped command used to fall through to the planner and the engine
                    // as prose — a paid turn that produces nothing useful and never says the
                    // command was wrong. Answer locally and spend nothing.
                    const near = nearestSlashCommand(cmd);
                    if (near) {
                        this.postChat({
                            command: 'chatNote',
                            text: `Unknown command /${cmd} — did you mean \`/${near}\`? (\`/help\` lists them all.)`,
                        });
                        return;
                    }
                    break; // genuinely not command-like → treat as chat
                }
            }
        }

        // ── Everything that is not a slash command goes to Villa Code (the engine) ──
        //
        // There used to be a ladder of regexes here (summary / validate-full / fix /
        // review) plus a backend /agent/plan call that classified the message into a
        // fixed scope enum and resolved the files itself. That was a hand-rolled router
        // sitting in front of a model that can already read the repo, run git and decide
        // — and it failed exactly where a regex always fails: "review my last 3 commits"
        // matched nothing it understood, so the turn died silently.
        //
        // Now the engine IS the router. It works out what the user wants and which files
        // that means (running git itself when the ask is indirect), then hands back to
        // Villa's real machinery by emitting a @@VILLA:<command> line — see
        // CHAT_MASTER_PROMPT and runVillaCommand(). The slash commands below are
        // unchanged and remain the only thing that runs the validation pipeline.
        await this.streamChatCline(trimmed);
    }

    /**
     * Run the Villa command the engine asked for via a @@VILLA:<command> line.
     *
     * This is the hand-off half of the routing described in CHAT_MASTER_PROMPT: the
     * engine decides WHICH command and WHICH files (it has the repo and a shell, so
     * "my last 4 commits" is a git call it makes itself), and this runs the real
     * pipeline — the same handlers the slash commands use, with the same credit
     * accounting. Nothing here re-interprets the user's words.
     */
    private async runVillaCommand(request: VillaCommandRequest): Promise<void> {
        // The verb → handler table lives in dispatchVillaCommand (../chat/villaProtocol)
        // so the test suite can drive it; the handlers are the slash commands' own.
        await dispatchVillaCommand(request, {
            reviewFile: () => this.withChatRun(() => this.chatReviewActiveFile()),
            review: (targets) => this.withChatRun(() => this.chatReviewHandOff(targets)),
            reviewFullProject: () => this.withChatRun(() => this.chatReviewFullProject()),
            validateFull: async () => { await this.chatRunFullValidation(); },
            guard: () => this.withChatRun(async () => {
                try { await this.chatRunGuard(); }
                finally { this.pendingGuardBaseline = null; }
            }),
            fix: (arg) => this.chatRunFix(arg),
            summary: () => this.chatShowSummary(),
            help: () => this.postChat({ command: 'chatNote', text: renderSlashHelp() }),
            // Unknown verb — say so rather than silently doing nothing.
            unknown: (cmd) => this.postChat({ command: 'chatNote', text: `Unknown internal command "${cmd}" — ignoring.` }),
        });
    }

    /**
     * Review — a faithful PORT of the CLI's review flow (apps/cli handleMessage):
     *   1. scan workspace source files (candidates)
     *   2. plan: backend /agent/plan (logged in) → deterministic heuristic fallback
     *      (the heuristic chooses a file itself for "pick a file", just like the CLI)
     *   3. resolveTargets → concrete relative paths
     *   4. read each file off disk and submit its CONTENT to the API
     *      (validationClient.validateSync — NO open editor required)
     *   5. render the findings inline in the chat
     */
    /**
     * Runs a long chat operation as a proper "turn": marks the chat busy (so a second
     * command can't be fired underneath it) and puts the composer into stop mode, so the
     * send button becomes a Stop button for the whole run.
     *
     * Reviews previously did neither — they only ever posted `chatStreamEnd`, so the button
     * never flipped and a multi-file project review could not be stopped at all.
     */
    private async withChatRun<T = void>(fn: () => Promise<T>): Promise<T> {
        this.chatBusy = true;
        this.chatCancelled = false;
        // Depth counter, not a boolean. Steps inside a run (renderMultiReviewToChat,
        // runClineHeadless, chatRunGuard) each post their own chatStreamEnd; the webview
        // flipped Stop back to Send on the FIRST one while chatBusy was still true, so the
        // next message the user sent hit the `if (this.chatBusy) return` drop and vanished
        // with no error. postChat now suppresses nested start/end pairs so exactly one
        // reaches the webview: the outermost one, which really does bound the turn.
        this.chatRunDepth++;
        this.postChat({ command: 'chatStreamStart' });
        try {
            return await fn();
        } catch (err) {
            this.postChat({ command: 'chatStreamError', text: (err as Error)?.message || 'Something went wrong.' });
            return undefined as T;
        } finally {
            const aborted = this.chatCancelled;
            // Decrement BEFORE posting so the outermost End is the one that gets through.
            this.chatRunDepth = Math.max(0, this.chatRunDepth - 1);
            if (this.chatRunDepth === 0) {
                this.chatBusy = false;
                this.chatCancelled = false;
            }
            this.postChat({ command: 'chatStreamEnd', aborted });
        }
    }

    /**
     * `/verbose [on|off]` — show or hide the AI's live output during deep scans.
     *
     * Writes the real `aiValidator.verboseScanStreaming` setting (Global scope, so it
     * survives a window reload and is visible in the Settings UI) rather than an in-memory
     * flag, so the panel and Settings can never disagree about what mode a run is in.
     * With no argument it toggles and reports the new state.
     */
    private async chatToggleVerbose(arg: string): Promise<void> {
        const cfg = vscode.workspace.getConfiguration('aiValidator');
        const current = cfg.get<boolean>('verboseScanStreaming') ?? false;
        const want = /^(on|true|yes|1|show)$/i.test(arg) ? true
            : /^(off|false|no|0|hide|quiet)$/i.test(arg) ? false
            : !current;
        try {
            await cfg.update('verboseScanStreaming', want, vscode.ConfigurationTarget.Global);
        } catch (err) {
            this.postChat({ command: 'chatNote', text: `✖ Could not change the setting: ${(err as Error)?.message || err}` });
            return;
        }
        this.postChat({
            command: 'chatNote',
            text: want
                ? '👁 Verbose mode ON — after each pass, the FULL CONTENTS of every file the AI wrote will also be printed.\n' +
                  '   (The AI\'s live narration always shows during a scan — that no longer needs this setting.)'
                : '🔇 Verbose mode OFF — file contents will no longer be dumped after each pass.\n' +
                  '   The AI\'s live narration still shows during scans, as always.',
        });
    }

    private async chatRunReview(message: string): Promise<void> {
        const root = this.chatWorkspaceRoot();
        const known = scanSourceFiles(root);

        // 2) plan — backend first (like the CLI when logged in), heuristic fallback.
        // No "thinking…" note here any more: it was a permanent line, so after the run
        // ended it still read as work in progress next to an idle Send button. The
        // typing indicator withChatRun shows already covers the wait.
        let plan: ChatPlan;
        try {
            const backend = await this.validationClient.plan(message, known);
            plan = backend
                ? {
                      scope: backend.scope as ChatPlan['scope'],
                      paths: backend.paths,
                      patterns: backend.patterns,
                      reply: backend.reply,
                  }
                : planHeuristic(message, known);
        } catch {
            plan = planHeuristic(message, known);
        }

        // 3) resolve which files to review.
        const { targets, missing } = resolveTargets(plan, root, known, message);
        if (missing.length) {
            this.postChat({ command: 'chatNote', text: `Couldn't find: ${missing.join(', ')}` });
        }

        if (targets.length === 0) {
            // Review intent but nothing resolved. plan.reply here is usually a real,
            // conversational answer (e.g. the AI explaining how review works when the
            // "review" scope was a misfire on a meta question) — not a status update.
            // It MUST go out as an assistant bubble (chatAssistantText), same as the
            // scope:'none' conversational path. Posting it as chatNote (as
            // before) left it visually stuck under the "thinking…" note above with no
            // proper reply bubble and nothing recorded in the transcript.
            // (The "thinking…" note it mentions has since been removed — see above.)
            //
            // That only holds for scope "none". For a real review scope, plan.reply is the
            // planner's "Reviewing X…" announcement — shown here, with nothing following,
            // it read as a review that started and silently died. Say what happened.
            const reply = plan.scope === 'git-changed'
                ? describeEmptyGitScope(root, message)
                : plan.scope !== 'none'
                ? 'I couldn\'t match that to any files in this workspace, so nothing was reviewed. ' +
                  'Name the files — e.g. "review src/index.ts" — or say "review the whole project".'
                : plan.reply ||
                  'Which file(s)? Name them — e.g. "review src/index.ts" — or say "review the whole project" or "pick a file".';
            this.postChat({ command: 'chatAssistantText', text: reply });
            this.rememberChat({ role: 'User', text: message });
            this.rememberChat({ role: 'Assistant', text: reply });
            return;
        }

        // The planner's one-line conversational reply (e.g. "Picking X to review…").
        this.postChat({ command: 'chatNote', text: plan.reply });
        if (plan.scope === 'project' && targets.length >= PROJECT_FILE_CAP) {
            this.postChat({
                command: 'chatNote',
                text: `Reviewing the first ${PROJECT_FILE_CAP} files (name files explicitly to review specific ones).`,
            });
        }

        await this.reviewTargetFiles(root, targets);
    }

    /**
     * The `review` hand-off: the engine already decided WHICH files (it may have run git
     * or listed a folder to get them), so its paths are resolved directly — files,
     * folders, and paths relative to a nested repository — instead of being re-read as
     * a sentence by the planner. Through the planner "backend" was not recognised as a
     * path at all and came back as "Tell me what to review". Only when nothing resolves
     * (the engine wrote prose instead of paths) does it fall back to the planner.
     */
    private async chatReviewHandOff(arg: string): Promise<void> {
        const root = this.chatWorkspaceRoot();
        const tokens = anchorInNestedRepos(root, splitHandOffPaths(arg), findNestedRepos(root));
        const known = scanSourceFiles(root);
        const { resolved, missing } = resolvePaths(root, tokens, known);
        if (resolved.length === 0) {
            await this.chatRunReview(arg || 'review the project');
            return;
        }
        if (missing.length) {
            this.postChat({ command: 'chatNote', text: `Couldn't find: ${missing.join(', ')}` });
        }
        let targets = resolved;
        if (targets.length > PROJECT_FILE_CAP) {
            this.postChat({
                command: 'chatNote',
                text: `Reviewing the first ${PROJECT_FILE_CAP} of ${targets.length} files (name files explicitly to review specific ones).`,
            });
            targets = targets.slice(0, PROJECT_FILE_CAP);
        }
        await this.reviewTargetFiles(root, targets);
    }

    /**
     * Network failures that mean the API is not there at all — as opposed to one slow
     * or failing request. Returns the API base URL for the message, or null.
     */
    private unreachableApiBase(err: any): string | null {
        const code = String(err?.code || err?.cause?.code || '');
        if (!/^(ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|EAI_AGAIN|ERR_NETWORK)$/.test(code)) return null;
        const base = String(err?.config?.baseURL || '').replace(/\/api\/v1\/?$/, '');
        return base || 'the configured address';
    }

    /** Review exactly these workspace-relative files and render the findings in the chat. */
    private async reviewTargetFiles(root: string, targets: string[]): Promise<void> {
        // 4) review each target by submitting its CONTENT to the API.
        // Files are reviewed with bounded concurrency (3 at a time) so a multi-file
        // review completes in roughly the time of the slowest file rather than the sum
        // of all files. The sequential loop was the #1 bottleneck: for 3 files it was
        // 7.5 min baseline vs 33s improved — concurrency cuts it to ~12s.
        const perFile: Array<{ fileName: string; issues: any[] }> = [];
        let nextIndex = 0;
        const CONCURRENT = 3;
        // Set when the API itself is unreachable: every remaining file would fail the
        // same way, so one clear message replaces thirty identical errors.
        let unreachable: string | null = null;
        const next = (): { rel: string; idx: number } | undefined => {
            if (this.chatCancelled || unreachable) return undefined;
            if (nextIndex >= targets.length) return undefined;
            const i = nextIndex++;
            return { rel: targets[i], idx: i };
        };
        const worker = async (): Promise<void> => {
            // next() returns its OWN index. Recomputing it from the shared nextIndex after
            // the fact let three concurrent workers read the same value, so the progress
            // line printed a number twice and skipped another.
            for (let item = next(); item !== undefined; item = next()) {
                const rel = item.rel;
                const idx = item.idx;
                if (this.chatCancelled) break;
                const abs = path.resolve(root, rel);
                this.postChat({ command: 'chatNote', text: `⟶ reviewing ${rel} (${idx + 1}/${targets.length})` });
                try {
                    const content = fs.readFileSync(abs, 'utf-8');
                    const result = await this.validationClient.validateSync({
                        content,
                        fileName: rel,
                        language: this.languageForFile(rel),
                        source: 'manual',
                    });
                    perFile.push({ fileName: rel, issues: this.filterReviewIssues(result.issues ?? []) });
                } catch (err: any) {
                    const base = this.unreachableApiBase(err);
                    if (base) {
                        if (!unreachable) {
                            unreachable = base;
                            this.postChat({
                                command: 'chatNote',
                                text: `✖ Can't reach the Villa API at ${base}. Is the API server running there? ` +
                                    'The address comes from the aiValidator.apiUrl setting. Review stopped.',
                            });
                        }
                        break;
                    }
                    this.postChat({ command: 'chatNote', text: `✖ ${rel} — ${err?.message || err}` });
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(CONCURRENT, targets.length) }, () => worker()));
        if (unreachable) {
            this.postChat({ command: 'chatStreamEnd' });
            return;
        }
        // If Stop was pressed mid-flight, note it.
        if (this.chatCancelled && nextIndex < targets.length) {
            this.postChat({ command: 'chatNote', text: `■ Review stopped after ${nextIndex} of ${targets.length} file(s).` });
        }

        // 5) render inline + remember for "fix" / "summary".
        this.renderMultiReviewToChat(perFile);
        // Refresh credit balance after review — same as panel does after validation.
        this.refreshCreditBalance().catch(() => {});
    }

    /**
     * /review-file — review the file currently open in the editor. When no file
     * is open, explain what the command does and say there's no open file
     * (instead of silently doing nothing). Uses visibleTextEditors as a fallback
     * because activeTextEditor is undefined while focus is in the chat sidebar.
     */
    private async chatReviewActiveFile(): Promise<void> {
        const editor = vscode.window.activeTextEditor
            || vscode.window.visibleTextEditors.find((e) => e.document && e.document.uri.scheme === 'file');
        if (!editor || !editor.document || editor.document.uri.scheme !== 'file') {
            this.postChat({ command: 'chatNote', text: 'You have no opened file.' });
            this.postChat({
                command: 'chatAssistantText',
                text:
                    '/review-file reviews the single file you currently have open in the editor — I check that one file for bugs, ' +
                    'security issues, performance problems, and style. Open a file (click it so it shows in the editor), then run ' +
                    '/review-file again. To check everything at once, use /review-full-project.',
            });
            this.postChat({ command: 'chatStreamEnd' });
            return;
        }

        const root = this.chatWorkspaceRoot();
        const abs = editor.document.uri.fsPath;
        const rel = (path.relative(root, abs) || path.basename(abs)).replace(/\\/g, '/');
        this.postChat({ command: 'chatNote', text: `⟶ reviewing ${rel}` });
        try {
            const content = editor.document.getText();
            const result = await this.validationClient.validateSync({
                content,
                fileName: rel,
                language: this.languageForFile(rel),
                source: 'manual',
            });
            this.renderMultiReviewToChat([{ fileName: rel, issues: this.filterReviewIssues(result.issues ?? []) }]);
        } catch (err: any) {
            const base = this.unreachableApiBase(err);
            this.postChat({
                command: 'chatNote',
                text: base
                    ? `✖ Can't reach the Villa API at ${base}. Is the API server running there? The address comes from the aiValidator.apiUrl setting.`
                    : `✖ ${rel} — ${err?.message || err}`,
            });
            this.postChat({ command: 'chatStreamEnd' });
        }
        this.refreshCreditBalance().catch(() => {});
    }

    /**
     * /review-full-project — review the project's source files (first PROJECT_FILE_CAP).
     *
     * Goes straight to the files. It used to re-ask the AI planner "review the whole
     * project", which cost an AI call (~9s) only to come back with scope "project" —
     * and when its patterns were a wildcard like ["*"], they resolved to zero files and
     * the run ended on "Reviewing the entire project…" having reviewed nothing. Both the
     * slash command and the engine's @@VILLA:review-full-project already mean "all of it".
     */
    private async chatReviewFullProject(): Promise<void> {
        const root = this.chatWorkspaceRoot();
        const known = scanSourceFiles(root);
        if (known.length === 0) {
            this.postChat({ command: 'chatAssistantText', text: 'I found no source files to review in this workspace.' });
            return;
        }
        const targets = known.slice(0, PROJECT_FILE_CAP);
        this.postChat({
            command: 'chatNote',
            text: known.length > targets.length
                ? `Reviewing the project: the first ${targets.length} of ${known.length}+ source files (name files explicitly to review specific ones).`
                : `Reviewing the project: ${targets.length} source file(s).`,
        });
        await this.reviewTargetFiles(root, targets);
    }

    /**
     * /guard — the change-safety pass. Three roles of the SAME engine, in order:
     *   1. DOCUMENT — incremental deep validation, so the changed files' ledger
     *      entries are current (only the changed units are re-scanned).
     *   2. REVIEW   — run the normal code review over just the changed files, so
     *      issues *inside* the new code are reported.
     *   3. IMPACT   — regression pass (06-impact-prompt): diff baseline→now, find
     *      everything that depends on what changed, and flag what the change BROKE,
     *      plus any previously-fixed bug that has reappeared.
     * Answers "did my new code break my old code?", which review alone cannot.
     */
    private async chatRunGuard(): Promise<void> {
        const root = this.chatWorkspaceRoot();
        const scanRoot = path.join(root, 'scan-results', 'full-validation');

        const head = await this.gitHead(root);
        if (!head) {
            this.postChat({ command: 'chatNote', text: '✖ /guard needs a git repository (it compares your changes against the last validated commit).' });
            return;
        }
        const state = this.readScanState(scanRoot);
        if (!state.commit) {
            this.postChat({ command: 'chatNote', text: '✖ No validation baseline yet. Run /validate-full once first — that records the known-good point /guard compares against.' });
            return;
        }

        // A recorded commit is NOT proof of documentation. Steps ② and ③ reason over the
        // per-unit ledgers; with none on disk, the impact pass has nothing to work from and
        // degrades into a plain code grep while still charging the wallet and printing a
        // verdict that reads as authoritative. /validate-full already refuses to trust a
        // baseline with no evidence behind it in three places — guard never got the same
        // check, so it would answer confidently about documentation that does not exist.
        const gateDocDirs = this.existingUnitDocDirs(root, scanRoot);
        const gateDocumented = gateDocDirs.filter((d) => this.unitHasLedgerEvidence(d));
        if (gateDocumented.length === 0) {
            this.postChat({
                command: 'chatNote',
                text:
                    `✖ The recorded baseline (${state.commit.slice(0, 7)}) has NO documentation behind it — ` +
                    `${gateDocDirs.length} ledger director${gateDocDirs.length === 1 ? 'y is' : 'ies are'} present but empty.\n` +
                    `   Guard's review and impact steps read those ledgers, so any verdict now would describe ` +
                    `evidence that does not exist. Run \`/validate-full\` first, confirm it reports units complete, ` +
                    `then run \`/guard\`.`,
            });
            return;
        }

        const diff = await this.gitChangedFiles(root, state.commit);
        const changed = diff?.changed ?? [];
        const deleted = diff?.deleted ?? [];
        const dirty = diff?.uncommitted ?? [];
        if (changed.length === 0 && deleted.length === 0) {
            if (dirty.length) {
                // "No changes" would be a lie to someone who just edited code. Guard compares
                // against a COMMIT, so uncommitted work is invisible to it.
                const list = dirty.slice(0, 8).map((f) => `  • ${f}`).join('\n') + (dirty.length > 8 ? `\n  • …and ${dirty.length - 8} more` : '');
                this.postChat({
                    command: 'chatNote',
                    text:
                        `✋ ${dirty.length} file(s) have edits that are NOT committed:\n${list}\n\n` +
                        `/guard compares your work against the last validated commit (${state.commit.slice(0, 7)}), ` +
                        `so it cannot see uncommitted changes. Commit them and run /guard again.`
                });
            } else {
                this.postChat({ command: 'chatNote', text: `✓ No changes since the last validated commit (${state.commit.slice(0, 7)}). Nothing to guard.` });
            }
            return;
        }
        if (dirty.length) {
            this.postChat({
                command: 'chatNote',
                // Be concrete about what is being left out and how to include it. "Did my
                // changes break anything?" answering about someone else's changes — because
                // yours are uncommitted — is the most misleading thing this command can do.
                text:
                    `⚠ ${dirty.length} file(s) have uncommitted edits and are NOT part of this check:\n` +
                    dirty.slice(0, 8).map((f) => `  • ${f}`).join('\n') +
                    (dirty.length > 8 ? `\n  • …and ${dirty.length - 8} more` : '') +
                    `\n   /guard compares COMMITS, so today's uncommitted work is invisible to it. ` +
                    `Commit first (\`git add -A && git commit -m "wip"\`) and re-run to have these checked.`
            });
        }

        this.startChatRunCapture('guard');
        this.postChat({
            command: 'chatNote',
            text: `🛡 Guard — ${changed.length} changed, ${deleted.length} deleted since ${state.commit.slice(0, 7)}. Steps: document → review → impact.`,
        });

        // ── 1. DOCUMENT: incremental deep validation of the changed units.
        // Runs its own gate/pool and advances the baseline, so capture the baseline
        // FIRST — the impact pass must diff against the pre-change known-good ref.
        const baseline = state.commit;
        this.postChat({ command: 'chatNote', text: '① Documenting the changed files…' });
        this.pendingGuardBaseline = null;
        const docOutcome = await this.chatRunFullValidation({ asSubStep: true, deferBaseline: true });
        // Step ① is the FOUNDATION of steps ② and ③: the impact pass reads the per-unit
        // documentation to work out what the changed code breaks. If nothing was documented,
        // continuing produces a verdict computed from evidence that does not exist — and the
        // wallet-empty case made that a confidently wrong "SAFE" right after showing the pay
        // card. Stop here and say which step failed and why.
        if (!docOutcome.documented && docOutcome.reason !== 'stopped') {
            this.postChat({
                command: 'chatNote',
                text:
                    `■ Guard stopped after step ① — nothing was documented (${docOutcome.reason || 'reason not reported'}).\n` +
                    `   Steps ② review and ③ impact were NOT run: they read the documentation step ① produces, ` +
                    `so any verdict from them would describe evidence that does not exist.`,
            });
            return;
        }
        if (this.scanCancelled || this.chatCancelled) {
            this.postChat({ command: 'chatNote', text: '■ Guard stopped during documentation.' });
            return;
        }

        // ── 2. REVIEW: normal code review, but scoped to the changed source files.
        const reviewable = changed.filter((f) => {
            const ext = path.extname(f).toLowerCase();
            return ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.php', '.go', '.rb', '.java', '.cs', '.rs', '.vue'].includes(ext);
        });
        if (reviewable.length > 0) {
            const cap = 30;
            const targets = reviewable.slice(0, cap);
            this.postChat({ command: 'chatNote', text: `② Reviewing ${targets.length} changed file(s)${reviewable.length > cap ? ` (first ${cap} of ${reviewable.length})` : ''}…` });
            // Name what the cap dropped. Silently reviewing 30 of 84 files and then printing
            // a verdict reads as "all clear" for 54 files nothing ever looked at.
            if (reviewable.length > cap) {
                const skipped = reviewable.slice(cap);
                this.postChat({
                    command: 'chatNote',
                    text:
                        `⚠ ${skipped.length} changed file(s) were NOT reviewed in this step (cap is ${cap}):\n` +
                        skipped.slice(0, 8).map((f) => `  • ${f}`).join('\n') +
                        (skipped.length > 8 ? `\n  • …and ${skipped.length - 8} more` : '') +
                        `\n   Review them directly with \`/review <path>\` — the verdict below does not cover them.`,
                });
            }
            // Reviewed 3-at-a-time, matching chatRunReview. This loop was sequential — the
            // same bottleneck that measured 7.5 min vs 33s for three files there — because
            // guard never received that fix.
            const results = await this.runScanPool(targets, 3, async (rel: string) => {
                if (this.scanCancelled) return null;
                try {
                    const content = fs.readFileSync(path.resolve(root, rel), 'utf-8');
                    const result = await this.validationClient.validateSync({
                        content,
                        fileName: rel,
                        language: this.languageForFile(rel),
                        source: 'manual',
                    });
                    return { fileName: rel, issues: this.filterReviewIssues(result.issues ?? []) };
                } catch (err: any) {
                    this.postChat({ command: 'chatNote', text: `✖ ${rel} — ${err?.message || err}` });
                    return null;
                }
            });
            const perFile = results.filter(Boolean) as Array<{ fileName: string; issues: any[] }>;
            // runScanPool stops handing out work when scanCancelled flips, leaving holes.
            // Rendering the survivors without saying so reads as "these are the results for
            // your change" when most files were never looked at.
            if (perFile.length < targets.length) {
                this.postChat({
                    command: 'chatNote',
                    text: `⚠ ② Review covered ${perFile.length} of ${targets.length} file(s)${this.scanCancelled ? ' (stopped early)' : ''} — the rest were not checked.`,
                });
            }
            if (perFile.length) this.renderMultiReviewToChat(perFile);
        } else {
            this.postChat({ command: 'chatNote', text: '② No reviewable source files in the change set — skipping review.' });
        }

        // Stop means stop. Without this check a Stop during step ② still launched the impact
        // pass — runClineHeadless spawns its child AFTER killChatChild has already cleared
        // scanChildren, so that child is not killed either, and guard went on to print
        // "✓ Impact verdict: SAFE" for a run the user had cancelled.
        if (this.scanCancelled || this.chatCancelled) {
            this.postChat({ command: 'chatNote', text: '■ Guard stopped during review — the impact pass was not run.' });
            return;
        }

        // ── 3. IMPACT: the regression pass — what did the change BREAK?
        const docsSystem = this.findChatDocsSystem(root);
        const impactBody = docsSystem
            ? this.loadPromptBody(path.join(docsSystem, 'reverse-scan', '06-impact-prompt.md'))
            : null;
        if (!impactBody) {
            this.postChat({ command: 'chatNote', text: '⚠ Impact prompt (reverse-scan/06-impact-prompt.md) not found — skipping the regression pass.' });
            this.submitChatRunReport({ root, head, baseline: state.commit, changed, deleted });
            this.postChat({ command: 'chatStreamEnd' });
            return;
        }

        this.postChat({ command: 'chatNote', text: '③ Checking what this change may have broken (dependents + past fixes)…' });
        const docDirs = this.existingUnitDocDirs(root, scanRoot);
        const impactPrompt = impactBody
            .replace(/\{\{SCAN_ROOT\}\}/g, scanRoot.replace(/\\/g, '/'))
            .replace(/\{\{UNIT_DOC_DIRS\}\}/g, docDirs.length
                ? docDirs.map((d) => `- ${d}/file-ledger/`).join('\n')
                : '- (none — no unit documentation exists yet)')
            .replace(/\{\{REPO_ROOT\}\}/g, root.replace(/\\/g, '/'))
            .replace(/\{\{BASELINE\}\}/g, baseline)
            .replace(/\{\{CHANGED\}\}/g, changed.map((f) => `- ${f}`).join('\n') || '- (none)')
            .replace(/\{\{DELETED\}\}/g, deleted.map((f) => `- ${f}`).join('\n') || '- (none)')
            // Framework files (07-issue-taxonomy.md, etc.) live next to this prompt, NOT in
            // the repo being checked — without this the agent has no way to find them and
            // ends up guessing (searching the wrong repo entirely).
            // docsSystem is guaranteed non-null here: impactBody (checked above) is only
            // ever truthy when docsSystem was non-null when it was computed.
            .replace(/\{\{RULES_DIR\}\}/g, path.join(docsSystem!, 'reverse-scan').replace(/\\/g, '/'));

        const impactStart = Date.now();
        const res = await this.runClineHeadless(impactPrompt, root, 'guard impact analysis');
        await this.meterScanCost(res.costUsd, 'impact');
        // runClineHeadless builds a real diagnostic (model-capability bail, exit code,
        // provider timeout/rate-limit, stderr tail) and this step used to discard all of it,
        // keeping only costUsd. A failed impact pass then looked like a silent one.
        if (!res.ok) {
            this.postChat({
                command: 'chatNote',
                text: `✖ ③ Impact analysis failed — ${(res.error || '').trim() || 'engine reported no error'}`,
            });
        }

        // Surface the verdict + breakages inline instead of only writing a file.
        const reportPath = path.join(scanRoot, 'IMPACT-REPORT.md');
        let report = '';
        // FRESHNESS: only THIS run's report counts. A plain read meant that when the impact
        // pass died, guard printed the PREVIOUS run's verdict as if it were current — the
        // same stale-reuse bug already fixed for unit markers via writtenThisPass().
        try {
            if (fs.statSync(reportPath).mtimeMs >= impactStart - 1000) {
                report = fs.readFileSync(reportPath, 'utf-8');
            } else {
                this.postChat({
                    command: 'chatNote',
                    text: '⚠ ③ No impact report was written this run — ignoring the one on disk (it is from an earlier run, not this one).',
                });
            }
        } catch { /* no report at all */ }
        if (report) {
            // Anchor to the report's own Verdict LINE. A bare /\b(BREAKING|RISKY|SAFE)\b/
            // matches anywhere — including the legend the prompt tells the agent to print,
            // which lists all three words in order. A genuinely BREAKING report was therefore
            // announced as SAFE simply because "SAFE" appeared first in that list.
            const verdictLine = report.match(/^\s*(?:[-*\d.]+\s*)?\**\s*Verdict\**\s*[:\-—]?[^A-Za-z]*\b(BREAKING|RISKY|SAFE)\b/mi);
            const verdict = verdictLine ? verdictLine[1].toUpperCase() : '';
            if (!verdict) {
                this.postChat({
                    command: 'chatNote',
                    text: '⚠ Impact report has no "Verdict: BREAKING|RISKY|SAFE" line — not guessing one from the text. Read the report below.',
                });
            } else {
                const icon = verdict === 'BREAKING' ? '⛔' : verdict === 'RISKY' ? '⚠' : '✓';
                this.postChat({ command: 'chatNote', text: `${icon} Impact verdict: ${verdict}` });
            }
            const allLines = report.split(/\r?\n/);
            const shown = allLines.slice(0, 60);
            this.postChat({ command: 'chatAssistantText', text: shown.join('\n') });
            // Say when there is more. A 200-line BREAKING report and a 12-line SAFE one
            // looked identical in the chat, both ending under a verdict that reads as final.
            this.postChat({
                command: 'chatNote',
                text: allLines.length > shown.length
                    ? `(showing first ${shown.length} of ${allLines.length} lines) Full report → ${path.relative(root, reportPath).replace(/\\/g, '/')}`
                    : `Full report → ${path.relative(root, reportPath).replace(/\\/g, '/')}`,
            });
            // Step ③ produced a fresh report, so the documentation from step ① is now backed
            // by a completed regression check — record the baseline that was held back.
            // Read through the getter so TS doesn't narrow this to `null` from the
            // `= null` above — the value is assigned inside chatRunFullValidation.
            const held = this.takePendingGuardBaseline();
            if (held) this.writeScanState(held.dir, held.state);
        } else {
            this.postChat({
                command: 'chatNote',
                text:
                    '⚠ Impact pass produced no report file — the baseline was NOT advanced, so this ' +
                    'check can be re-run once the cause above is fixed. (Had it advanced, the next ' +
                    '/guard would have compared HEAD against HEAD and reported "no changes".)',
            });
            this.pendingGuardBaseline = null;
        }
        this.submitChatRunReport({ root, head, baseline: state.commit, changed, deleted });
        this.postChat({ command: 'chatStreamEnd' });
    }

    /**
     * Keep only the AI validator's SEMANTIC findings for the chat review.
     * The backend also returns linter (ESLint) issues tagged 'error'/'warning'
     * (unused var, nested ternary, console statement, …) — that's noise for a
     * Villa Code review, which speaks in critical/major/minor/info. Drop the
     * lint severities so the chat shows only the real review issues.
     */
    private filterReviewIssues(issues: any[]): any[] {
        const keep = new Set(['critical', 'major', 'minor', 'info']);
        return (issues || []).filter((it) => keep.has(String(it?.severity ?? 'info').toLowerCase()));
    }

    /** Map a file extension to a language id for the validation request. */
    private languageForFile(rel: string): string {
        const ext = path.extname(rel).toLowerCase();
        const map: Record<string, string> = {
            '.ts': 'typescript', '.tsx': 'typescriptreact', '.js': 'javascript', '.jsx': 'javascriptreact',
            '.mjs': 'javascript', '.cjs': 'javascript', '.py': 'python', '.java': 'java', '.go': 'go',
            '.rs': 'rust', '.rb': 'ruby', '.php': 'php', '.cs': 'csharp', '.cpp': 'cpp', '.c': 'c', '.h': 'c',
        };
        return map[ext] || 'plaintext';
    }

    /**
     * Render the results of a (possibly multi-file) chat review inline, and store
     * them so "fix" / "summary" work — mirrors the CLI's per-file render + totals.
     */
    private renderMultiReviewToChat(perFile: Array<{ fileName: string; issues: any[] }>): void {
        this.chatLastReview = perFile;
        // Mark the start of a review block so the webview stops auto-scrolling and
        // lands at the TOP of these results instead of jumping to the last message.
        this.postChat({ command: 'chatBlockStart' });
        // Count by WHATEVER severities the validator returns (warning, error, etc.),
        // not a fixed 4-bucket list — otherwise real issues show as 0 everywhere.
        const totals: Record<string, number> = {};
        let totalIssues = 0;

        // Number issues continuously across files so "explain issue 5" is unambiguous.
        let n = 0;
        for (const { fileName, issues } of perFile) {
            if (issues.length === 0) {
                this.postChat({ command: 'chatNote', text: `✓ ${fileName} — no issues found.` });
                continue;
            }
            this.postChat({ command: 'chatNote', text: `📋 ${fileName} — ${issues.length} issue(s)` });

            const contextLines: string[] = [];
            issues.forEach((it) => {
                const sev = String(it.severity || 'info').toLowerCase();
                totals[sev] = (totals[sev] || 0) + 1;
                totalIssues++;
                n++;
                // Type the FULL issue out so the user can read it and ask about it,
                // before any "fix" prompt — title, location, explanation, suggestion.
                const block = this.formatIssueBlock(n, it);
                this.postChat({ command: 'chatAssistantText', text: block });
                contextLines.push(block);
            });

            // Feed the full findings into the Cline chat context so "explain issue N"
            // / "why is issue 3 a bug" works with real detail, not a truncated line.
            this.rememberChat({ role: 'User', text: `(context) Review of ${fileName} found ${issues.length} issues:\n${contextLines.join('\n\n')}` });
            this.rememberChat({ role: 'Assistant', text: 'Noted the review findings.' });
        }

        if (totalIssues === 0) {
            this.postChat({ command: 'chatStreamEnd' });
            this.postChat({ command: 'chatBlockEnd' });
            return;
        }
        const sevOrder = ['critical', 'error', 'major', 'warning', 'minor', 'info'];
        const summaryParts = Object.keys(totals)
            .sort((a, b) => {
                const ia = sevOrder.indexOf(a), ib = sevOrder.indexOf(b);
                return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
            })
            .map((k) => `${totals[k]} ${k}`);
        const summary = `Total: ${totalIssues} issue(s) — ${summaryParts.join(' · ')}`;
        this.postChat({ command: 'chatNote', text: summary });
        this.postChat({ command: 'chatAssistantText', text: 'Ask me about any issue (e.g. "explain issue 3", "why is issue 1 a bug"), or say "fix" to apply fixes.' });
        this.postChat({ command: 'chatStreamEnd' });
        this.postChat({ command: 'chatBlockEnd' });
    }

    /**
     * Format one issue exactly like the AI response the user expects:
     *   N. [severity] (source) Line N: <full message>
     * The FULL explanation is shown (never truncated), plus a suggested fix if
     * the validator returned one.
     */
    private formatIssueBlock(n: number, it: any): string {
        const sev = String(it.severity || 'info').toLowerCase();
        const source = String(it.source || it.ruleId || 'validator').trim() || 'validator';
        const startLn = it.range?.startLine ?? it.line ?? it.startLine ?? '?';
        const endLn = it.range?.endLine ?? it.endLine;
        const loc = endLn && endLn !== startLn ? `Lines ${startLn}-${endLn}` : `Line ${startLn}`;
        // Prefer the rich explanation; fall back to message/title. Never truncate.
        const message = String(it.explanation || it.message || it.title || '').trim() || 'Unknown issue';
        const fix = String(it.fix || it.suggestedFix?.description || it.suggestion || '').trim();

        let out = `${n}. [${sev}] (${source}) ${loc}: ${message}`;
        if (fix) out += `\n   💡 Suggested fix: ${fix}`;
        return out;
    }

    /** Show a summary of the last review (replica of the CLI's /summary). */
    private chatShowSummary(): void {
        const all = this.chatLastReview.flatMap((r) => r.issues);
        if (all.length === 0) {
            this.postChat({ command: 'chatNote', text: 'Nothing reviewed yet — try "review this file" first.' });
            return;
        }
        const counts = { critical: 0, major: 0, minor: 0, info: 0 } as Record<string, number>;
        for (const it of all) { const s = String(it.severity || 'info').toLowerCase(); if (counts[s] !== undefined) counts[s]++; }
        this.postChat({ command: 'chatNote', text: `📋 Last review: ${all.length} issue(s) — ${counts.critical} critical · ${counts.major} major · ${counts.minor} minor · ${counts.info} info` });
    }

    /**
     * Full system validation — replica of the CLI's /validate-full: feed Cline the
     * master scan prompt + templates and let it produce the docs pack.
     */
    /**
     * Deep full-validation as MAP/REDUCE, not one shot.
     *
     * The old flow handed the ENTIRE repo to ONE Cline task in ONE context window —
     * on a multi-service app that forces a shallow "surface scan" because nothing fits.
     * Now we behave like a validator, not an agent that decides how deep to go:
     *   1. enumerate the repo into units (one service/app/package each)
     *   2. run a POOL of per-unit deep scans — each its own Cline process, fresh context,
     *      driven by the MAP prompt (04-map-prompt-per-service.md) that forbids skimming
     *   3. re-run any unit that came back without a UNIT-COMPLETE marker (thin/checkpointed)
     *   4. run ONE REDUCE pass (05-reduce-prompt-synthesis.md) to build the cross-service
     *      docs, master bug register, and a depth-aware manifest
     * Depth is now structural (the loop guarantees it), not left to the model's judgment.
     */
    private async chatRunFullValidation(opts?: { fresh?: boolean; asSubStep?: boolean; deferBaseline?: boolean }): Promise<ScanOutcome> {
        const root = this.chatWorkspaceRoot();
        const docsSystem = this.findChatDocsSystem(root);
        if (!docsSystem) {
            this.postChat({ command: 'chatNote', text: '✖ docs-system framework not found (system-validation/docs-system). Cannot run full validation.' });
            return { documented: false, reason: 'the docs-system framework was not found' };
        }

        const reverseDir = path.join(docsSystem, 'reverse-scan');
        const mapBody = this.loadPromptBody(path.join(reverseDir, '04-map-prompt-per-service.md'));
        // A unit that only needs amending uses a separate, much smaller prompt. Appending an
        // "INCREMENTAL MODE" block to the full-scan prompt did NOT cancel the completeness
        // obligations above it ("every source file must appear in the ledger…"), so the agent
        // kept sweeping the whole unit to prove those invariants still held. Two files, no bleed.
        const mapIncBody = this.loadPromptBody(path.join(reverseDir, '04b-map-incremental.md'));
        const reduceBody = this.loadPromptBody(path.join(reverseDir, '05-reduce-prompt-synthesis.md'));
        // Incremental runs that DO have something to merge use a register-and-tasks-only
        // prompt instead of the full synthesis — see the REDUCE branch below.
        const mergeBody = this.loadPromptBody(path.join(reverseDir, '05b-reduce-incremental.md'));
        if (!mapBody || !reduceBody) {
            this.postChat({ command: 'chatNote', text: '✖ MAP/REDUCE prompts not found (reverse-scan/04-*, 05-*). Cannot run deep validation.' });
            return { documented: false, reason: 'the MAP/REDUCE scan prompts were not found' };
        }

        // The workspace-level home. Not created up front: in a single-service repo it IS the
        // service's home and its first unit creates it; in a multi-service repo only the
        // cross-service synthesis (REDUCE) and the shared state file live here. Creating it
        // eagerly left an empty folder next to docs that had been written somewhere else.
        const scanRoot = path.join(root, 'scan-results', 'full-validation');
        // Services are where dependencies are declared (composer.json, package.json, go.mod…),
        // not top-level folders. See serviceDiscovery.ts.
        const excludes = this.scanExcludes(root);
        const discovery = discoverServices(root, { skip: excludes });
        const services = discovery.services;
        if (services.length === 0) {
            // Distinguish "this workspace has no code" from "your excludes removed it all" —
            // excluding a container like `apps` silently eliminates every unit under it.
            const excl = [...excludes];
            this.postChat({
                command: 'chatNote',
                text: excl.length
                    ? `✖ No scan units found. ${excl.length} exclude(s) are active (${excl.join(', ')}) — if one of these names a directory that CONTAINS your code (e.g. "apps"), everything under it was skipped. Check .validationignore / aiValidator.scanExclude.`
                    : '✖ No scan units found in this workspace.',
            });
            return { documented: false, reason: 'no scan units were found in this workspace' };
        }
        // Split each service into layers so several agents work inside it at once. One agent
        // per 300+ file service cannot fit that in a context window — which is exactly why
        // backend died writing nothing. See splitServiceIntoLayers.
        // A layer never crosses into a nested service (discovery.boundaries).
        const units = services.flatMap((s) => splitServiceIntoLayers(s, {
            skip: excludes, boundaries: discovery.boundaries, maxFiles: LAYER_MAX_FILES, maxDepth: LAYER_MAX_DEPTH,
        }));
        {
            // Say what was detected BEFORE any money is spent, so a wrong split is visible.
            const perService = new Map<string, number>();
            for (const u of units) {
                const svc = u.name.split('/')[0];
                perService.set(svc, (perService.get(svc) || 0) + 1);
            }
            const SHOW = 20;
            const lines = services.slice(0, SHOW).map((s) =>
                `  • ${s.name}${s.rel && s.rel !== s.name ? ` (${s.rel})` : ''} — ${s.manifests.join(' + ') || 'no manifest'}, ` +
                `${s.sourceFiles} source file(s) → ${perService.get(s.name) || 0} layer(s)`);
            if (services.length > SHOW) lines.push(`  • …and ${services.length - SHOW} more`);
            const unowned = discovery.unowned;
            this.postChat({
                command: 'chatNote',
                text: `⛶ ${services.length} service(s), ${units.length} layer(s) — up to ${scanConcurrency()} agents in parallel.\n` +
                      lines.join('\n') +
                      (discovery.fallback ? '\n  (no dependency manifest found — the workspace is scanned as one service)' : '') +
                      (unowned.files
                          ? `\n  ⚠ ${unowned.files} source file(s) belong to no service (no package.json / composer.json / go.mod … above them) ` +
                            `and are NOT scanned: ${unowned.where.slice(0, 6).join(', ')}${unowned.where.length > 6 ? ', …' : ''}.`
                          : ''),
            });
        }

        // ── Per-unit scan homes ───────────────────────────────────────────────────────
        // A unit's documentation lives INSIDE that unit (frontend/scan-results/…), so each
        // service carries its own docs: they commit with that service's code, travel with
        // its repo, and its team reviews them in that repo's PRs instead of in a shared
        // folder none of them owns. Each home keeps its own .validation-state.json, so
        // frontend and backend track independent baselines and one can be re-validated
        // without touching the other.
        //
        // A unit that IS the workspace root (single-service repo) keeps the root layout,
        // so nothing changes for the simple case.
        // A layer's docs belong to its SERVICE (its manifest root), not to the layer folder —
        // otherwise app/Http would grow its own scan-results/ deep inside the source tree.
        // Service names are unique and slash-free, so the service is the first segment of
        // the layer name (`core-service/app/Http` → the core-service directory); every layer
        // of one service shares one home and one baseline, and its docs commit together.
        const serviceDirOf = new Map<string, string>();
        for (const s of services) serviceDirOf.set(s.name, s.path);
        const unitServiceDir = (u: { name: string; path: string }): string =>
            serviceDirOf.get(u.name.split('/')[0]) || u.path;
        const homeOfDir = (svcDir: string): string =>
            path.resolve(svcDir) === path.resolve(root) ? scanRoot : path.join(svcDir, 'scan-results', 'full-validation');
        const unitHome = (u: { name: string; path: string }): string => homeOfDir(unitServiceDir(u));
        // Docs a previous build wrote under the folder-as-service layout move to their
        // service's home before anything reads baselines, so that work is kept.
        this.adoptMisplacedScanDocs(services, (s) => homeOfDir(s.path), discovery.boundaries, excludes, root);
        // Layer names carry '/' (backend/app/Http) — that is deliberate: it mirrors the
        // source tree under services/, so the docs are laid out the way the code is.
        const unitOutDir = (u: { name: string; path: string }): string =>
            path.join(unitHome(u), 'services', ...u.name.split('/'));
        // Which git repo each unit answers to. In a polyrepo (frontend/.git + backend/.git)
        // these differ, and each unit's baseline must be a commit from ITS OWN repo.
        const unitRepo = new Map<string, string>();
        for (const u of units) unitRepo.set(u.name, (await this.gitRootFor(unitServiceDir(u))) || root);

        // ── The completeness check: what each layer MUST cover, and what is really done ──
        // Expected = the layer's actual source files today (same walker the split sized it
        // with), as repo-relative ledger paths. Done = a real entry exists for that file
        // (ledgerEntryFilled). This, not a marker file and not a ratio, decides whether a
        // layer is finished — an agent's UNIT-COMPLETE.md or an old baseline cannot hide
        // files that were never documented.
        const expectedCache = new Map<string, string[]>();
        const expectedFilesOf = (u: { name: string; path: string }): string[] => {
            let hit = expectedCache.get(u.name);
            if (!hit) {
                const base = unitRepo.get(u.name) || root;
                hit = listSourceFiles(u.path, {
                    skip: excludes, boundaries: discovery.boundaries, recursive: !/\/\(root\)$/.test(u.name), cap: 2000,
                })
                    .map((f) => path.relative(base, f).replace(/\\/g, '/'))
                    .filter((f) => f && !f.startsWith('..'));
                expectedCache.set(u.name, hit);
            }
            return hit;
        };
        const ledgerTodo = (u: { name: string; path: string }): string[] => {
            const out = unitOutDir(u);
            return expectedFilesOf(u).filter((f) => !this.ledgerEntryFilled(out, f));
        };
        const unitDone = (u: { name: string; path: string }): boolean => ledgerTodo(u).length === 0;

        // ── Ground truth on disk ──
        // Anyone reading scan-results (a person, another tool) sees ledger FILES, and "no
        // PENDING stubs" looks like "done". So after every pass the orchestrator rewrites,
        // per service home, a COVERAGE.md computed against the real source files, and keeps
        // each layer's marker honest: UNIT-COMPLETE.md only while nothing is missing (with
        // the counts), REMAINING.md only while something is (the real list, never stale).
        const refreshCoverage = (home: string): void => {
            try {
                const mine = units.filter((u) => unitHome(u) === home);
                if (mine.length === 0) return;
                let totalSrc = 0, totalDone = 0;
                const rows: string[] = [];
                const gaps: string[] = [];
                for (const u of mine) {
                    const out = unitOutDir(u);
                    const exp = expectedFilesOf(u);
                    const todo = exp.filter((f) => !this.ledgerEntryFilled(out, f));
                    totalSrc += exp.length; totalDone += exp.length - todo.length;
                    const pct = exp.length ? Math.round(((exp.length - todo.length) / exp.length) * 100) : 100;
                    rows.push(`| ${u.name} | ${exp.length} | ${exp.length - todo.length} | ${pct}% | ${todo.length === 0 ? 'complete' : `${todo.length} missing`} |`);
                    if (todo.length) gaps.push(`### ${u.name} — ${todo.length} missing\n\n` + todo.map((f) => `- ${f}`).join('\n'));
                    const completeP = path.join(out, 'UNIT-COMPLETE.md');
                    const remainP = path.join(out, 'REMAINING.md');
                    if (todo.length === 0) {
                        if (fs.existsSync(out)) {
                            let cur = ''; try { cur = fs.readFileSync(completeP, 'utf-8'); } catch { /* none */ }
                            if (!cur.includes(`All ${exp.length} source file(s)`)) {
                                fs.writeFileSync(completeP, `# UNIT-COMPLETE (written by the orchestrator)\n\nAll ${exp.length} source file(s) of ${u.name} have a real ledger entry.\n`, 'utf-8');
                            }
                            fs.rmSync(remainP, { force: true });
                        }
                    } else if (fs.existsSync(out)) {
                        fs.rmSync(completeP, { force: true });
                        fs.writeFileSync(remainP,
                            `# REMAINING (written by the orchestrator)\n\n${exp.length - todo.length} of ${exp.length} source file(s) have a real ledger entry. Still missing:\n\n` +
                            todo.map((f) => `- ${f}`).join('\n') + '\n', 'utf-8');
                    }
                }
                fs.mkdirSync(home, { recursive: true });
                const pctAll = totalSrc ? Math.round((totalDone / totalSrc) * 100) : 100;
                fs.writeFileSync(path.join(home, 'COVERAGE.md'),
                    `# COVERAGE (written by the orchestrator — ${new Date().toISOString()})\n\n` +
                    `Computed from the real source files, not from ledger file counts. A file counts only if its ledger entry exists and is a real, filled entry (not PENDING, DELETED, a placeholder or empty).\n\n` +
                    `**${totalDone} of ${totalSrc} source files documented (${pctAll}%)**${totalDone === totalSrc ? ' — complete' : ' — INCOMPLETE'}\n\n` +
                    `| Layer | Source files | Documented | Coverage | Status |\n|---|---|---|---|---|\n${rows.join('\n')}\n\n` +
                    (gaps.length ? `## Missing\n\n${gaps.join('\n\n')}\n` : ''), 'utf-8');
            } catch { /* coverage is a report; never break a scan for it */ }
        };
        const refreshAllCoverage = (): void => { for (const h of new Set(units.map((u) => unitHome(u)))) refreshCoverage(h); };
        refreshAllCoverage();   // fixes stale markers left by an earlier run before anything reads them

        // ── Billing gate: deep validation draws down the dollar validation wallet.
        // If the balance is empty, offer the pay form ($2–$8) and wait for payment.
        const bal = await this.getValidationBalance();
        if (bal && !bal.hasBalance) {
            this.postChat({ command: 'chatNote', text: `💳 Validate Full runs on validation credit. Your balance is $${bal.displayBalanceUsd.toFixed(2)}. Add credit to start.` });
            this.postShowValidationPay(bal.displayBalanceUsd);
            return { documented: false, reason: 'the validation wallet is empty — add credit and run again' };
        } else if (bal) {
            this.postChat({ command: 'chatNote', text: `💳 Validation balance: $${bal.displayBalanceUsd.toFixed(2)}.` });
        }

        // When /guard drives this as its first step, the CALLER owns the run lifecycle —
        // otherwise an early return here (nothing to re-scan, uncommitted-only, no findings
        // to merge) posts chatStreamEnd and clears chatBusy while guard is still going on to
        // review and impact, so the composer flips back to Send mid-run.
        const asSubStep = !!opts?.asSubStep;
        // When /guard drives this as step ①, the baseline must NOT move until step ③ has
        // produced a fresh impact report. Otherwise a failed impact pass (engine missing,
        // provider timeout, rate limit) leaves the baseline already at HEAD, so the next
        // /guard diffs HEAD..HEAD, finds nothing, and reports "✓ No changes since the last
        // validated commit" — the regression check becomes unrepeatable until someone
        // hand-edits the state file. Guard writes it itself once ③ succeeds.
        const deferBaseline = !!opts?.deferBaseline;
        const writeBaseline = (dir: string, st: { commit?: string; timestamp?: string; pendingUnits?: string[] }) => {
            if (deferBaseline) { this.pendingGuardBaseline = { dir, state: st }; return; }
            this.writeScanState(dir, st);
        };
        const endRun = (aborted?: boolean) => {
            if (asSubStep) return;
            this.postChat(aborted ? { command: 'chatStreamEnd', aborted: true } : { command: 'chatStreamEnd' });
            this.chatBusy = false;
        };

        this.scanCancelled = false;
        if (!asSubStep) {
            this.chatBusy = true;
            this.postChat({ command: 'chatStreamStart' });
            this.startChatRunCapture('validate-full');
        }

        // ── Incremental mode: after the first full scan we record the validated commit
        // as a baseline. On later runs we diff baseline..HEAD (+ working-tree changes)
        // and re-scan ONLY the units whose files changed, merging into the existing
        // ledgers instead of starting from zero. `fresh` forces a full re-scan.
        const head = await this.gitHead(root);
        const prevState = this.readScanState(scanRoot);
        const incrementalByUnit = new Map<string, { changed: string[]; deleted: string[]; ranges: Map<string, string[]> }>();
        let unitsToRun = units;
        let incremental = false;
        // Diff summary for the run report (the commit this run validated).
        let runChanged: string[] = [];
        let runDeleted: string[] = [];

        // Each unit that owns its own scan home also owns its own baseline, so ask that
        // unit's state file — not the shared one — whether it has been validated before.
        // A unit whose own baseline is missing is simply not incremental: it gets a full
        // pass while its sibling does a small incremental one, which is exactly right the
        // first time a service is added to an already-validated project.
        const unitBaseline = new Map<string, string | undefined>();
        let adopted = 0;
        for (const u of units) {
            const home = unitHome(u);
            let commit = home === scanRoot ? prevState.commit : this.readScanState(home).commit;
            // A home's baseline is written when ANY of its layers completes, so by itself it
            // does not prove THIS layer was ever finished. A run cut off mid-way (reload,
            // expired session, Stop) left the unfinished sibling layers looking validated:
            // the next run diffed baseline..HEAD, saw no change, and never documented them.
            // A layer is validated only when EVERY one of its source files has a real ledger
            // entry — whatever marker or baseline says otherwise. A layer with gaps runs again
            // (resuming: what is documented is kept), even if a run already called it finished.
            if (commit && !unitDone(u)) commit = undefined;
            // MIGRATION: per-unit homes are newer than the root state file. A unit whose own
            // home has no state yet, but which HAS documentation on disk from the old
            // root-level layout, has genuinely been validated before — it just predates the
            // per-unit split. Treating it as brand new forced a full re-scan of every unit on
            // every run, no matter how small the diff. Adopt the root baseline once; the
            // unit writes its own from then on.
            if (!commit && home !== scanRoot && prevState.commit) {
                const legacyDir = path.join(scanRoot, 'services', ...u.name.split('/'));
                // Partial evidence in the unit's own dir is an unfinished layer, not a
                // validated one — only a completed layer may adopt the baseline.
                if (this.unitHasLedgerEvidence(legacyDir) || unitDone(u)) {
                    commit = prevState.commit;
                    adopted++;
                }
            }
            unitBaseline.set(u.name, commit);
        }
        if (adopted) {
            this.postChat({
                command: 'chatNote',
                text: `↺ Adopted the existing baseline (${(prevState.commit || '').slice(0, 7)}) for ${adopted} unit(s) already documented under the old layout — they amend instead of re-scanning from scratch.`,
            });
        }

        // Incremental is possible when the shared baseline exists OR any unit carries its
        // own — a multi-service project keeps its baselines per unit, so requiring only the
        // shared one would force a full re-scan of every service on every run.
        const anyBaseline = prevState.commit || [...unitBaseline.values()].find(Boolean);
        if (!opts?.fresh && anyBaseline && head) {
            const diff = await this.gitChangedFiles(root, prevState.commit || anyBaseline);
            if (diff) {
                incremental = true;
                runChanged = diff.changed;
                runDeleted = diff.deleted;
                const affected = new Set<string>();
                for (const u of units) {
                    const rel = path.relative(root, u.path).replace(/\\/g, '/');
                    // A `<x>/(root)` layer owns ONLY the files sitting DIRECTLY in <x> — its
                    // sibling layers own the subdirectories. Its `path` is the parent dir, so
                    // a plain prefix test made it claim the entire subtree: one changed file
                    // was assigned to the layer that really owns it AND to every (root) layer
                    // above it (measured: 4 owners for one file). Each then seeded its own
                    // ledger entry and ran its own concurrent agent over the same file —
                    // duplicated cost, duplicated documentation, and the (root) agents
                    // re-scanning a whole service is the context exhaustion the layer split
                    // exists to prevent.
                    const isRootLayer = /\/\(root\)$/.test(u.name);
                    const inUnit = (f: string) => {
                        // A unit AT the workspace root (an unsplit single-service repo, or
                        // its (root) layer) has rel '' — `rel + '/'` matched nothing, so no
                        // change was ever attributed to it.
                        if (rel === '') return isRootLayer ? !f.includes('/') : true;
                        if (f === rel) return true;
                        if (!f.startsWith(rel + '/')) return false;
                        return isRootLayer ? !f.slice(rel.length + 1).includes('/') : true;
                    };
                    // Paths stay REPO-relative. Stripping the unit prefix turned
                    // `src/pages/OrderDetails.js` into `pages/OrderDetails.js`, which git does
                    // not recognise — the agent burned 7 commands on empty results and a
                    // `fatal: path does not exist` before reverse-engineering the real path via
                    // `git ls-files`. It also mismatched the ledger layout, which mirrors the
                    // repo-relative path (`file-ledger/src/pages/OrderDetails.js.md`).
                    const changed = diff.changed.filter(inUnit);
                    const deleted = diff.deleted.filter(inUnit);
                    // A unit that has never been validated must do a FULL pass even if only
                    // two of its files appear in this diff — there is no existing ledger to
                    // amend, so an incremental pass would document those two files and leave
                    // the rest of the service permanently undocumented.
                    const neverValidated = !unitBaseline.get(u.name);
                    if (neverValidated) {
                        affected.add(u.name);
                        continue;
                    }
                    if (changed.length || deleted.length) {
                        const ranges = new Map<string, string[]>();
                        for (const f of changed) {
                            const spans = diff.ranges.get(f);
                            if (spans?.length) ranges.set(f, spans);
                        }
                        incrementalByUnit.set(u.name, { changed, deleted, ranges });
                        affected.add(u.name);
                    }
                }
                unitsToRun = units.filter((u) => affected.has(u.name));
                // A unit that failed a previous run still owes work, but the baseline moved on
                // without it — so this diff can never list its files again. Carry it forward
                // explicitly. It gets no incrementalByUnit entry, so it runs the FULL map
                // prompt, which is right: an unfinished unit needs a real pass, not an amend.
                const pending = new Set(prevState.pendingUnits || []);
                if (pending.size) {
                    const extra = units.filter((u) => pending.has(u.name) && !affected.has(u.name));
                    if (extra.length) {
                        unitsToRun = [...unitsToRun, ...extra];
                        for (const u of extra) affected.add(u.name);
                        this.postChat({
                            command: 'chatNote',
                            text: `↻ Re-queuing ${extra.length} unit(s) that did not finish last run: ${extra.map((u) => u.name).join(', ')}`,
                        });
                    }
                }
                // May be a per-unit baseline rather than the shared one — with per-unit
                // scan homes the shared state file can legitimately be absent.
                const shortPrev = (prevState.commit || anyBaseline || '').slice(0, 7) || '(none)';
                const shortHead = head.slice(0, 7);
                const dirty = diff.uncommitted;
                const dirtyList = dirty.slice(0, 8).map((f) => `  • ${f}`).join('\n') + (dirty.length > 8 ? `\n  • …and ${dirty.length - 8} more` : '');

                if (unitsToRun.length === 0) {
                    if (dirty.length) {
                        // Uncommitted-only: nothing to validate yet. Say so plainly rather than
                        // "no changes", which would read as a lie to someone who just edited code.
                        this.postChat({
                            command: 'chatNote',
                            text:
                                `✋ I can see ${dirty.length} file(s) with edits, but they are NOT committed yet:\n${dirtyList}\n\n` +
                                `Validation works from commits — the baseline it compares against is a commit, so ` +
                                `uncommitted work can't be tracked or re-checked later. Commit these and run /validate-full again.`
                        });
                    } else {
                        this.postChat({ command: 'chatNote', text: `✓ No source changes since last validation (${shortPrev} → ${shortHead}). Nothing to re-scan.` });
                    }
                    // Only advance the baseline when there is genuinely nothing outstanding —
                    // moving it past uncommitted work would make those edits invisible forever.
                    //
                    // AND only when documentation actually exists on disk. "No changes since
                    // the last validation" is only true if that previous validation really
                    // produced something. If every ledger is empty, the baseline was advanced
                    // by a run that documented nothing, and re-stamping it here would keep
                    // that lie alive forever — each run diffing X→X, finding nothing, and
                    // confirming a validation that never happened.
                    const haveEvidence = units.some((u) => this.unitHasLedgerEvidence(unitOutDir(u)));
                    if (!dirty.length && haveEvidence) {
                        writeBaseline(scanRoot, { commit: head, timestamp: new Date().toISOString() });
                    } else if (!dirty.length && !haveEvidence) {
                        this.postChat({
                            command: 'chatNote',
                            text:
                                `⚠ The baseline says ${shortPrev} is validated, but there is NO documentation on disk ` +
                                `for any unit — the run that set it wrote nothing. Not re-confirming it. ` +
                                `Run \`/validate-full fresh\` to document the repo from scratch.`,
                        });
                    }
                    endRun();
                    return { documented: false, reason: 'nothing to re-scan (no committed changes since the baseline)' };
                }
                // Count only files that actually reach a unit. The raw git diff also
                // contains generated scan output, docs and root-level files that belong to
                // no unit — reporting that number made a 5-file edit look like 40.
                let scanned = 0;
                for (const v of incrementalByUnit.values()) scanned += v.changed.length + v.deleted.length;
                this.postChat({ command: 'chatNote', text: `⟲ Incremental validation (${shortPrev} → ${shortHead}) — ${scanned} changed file(s) in ${unitsToRun.length} unit(s). Adding to your last scan, not starting over.` });
                if (dirty.length) {
                    // Both exist: validate the committed work, skip the rest, and be explicit
                    // that the skipped files are not lost — they're queued for the next run.
                    this.postChat({
                        command: 'chatNote',
                        text:
                            `⚠ Skipping ${dirty.length} file(s) with uncommitted edits — they will be validated once committed:\n${dirtyList}`
                    });
                }
            }
        }
        if (!incremental) {
            const why = opts?.fresh ? 'fresh full re-scan' : (prevState.commit ? 'full re-scan' : (head ? 'first full validation — baseline' : 'full validation (not a git repo)'));
            // Must match the real pool size — it said "one at a time" while four agents ran,
            // which is the kind of small lie that makes the rest of the output untrustworthy.
            const pace = `up to ${scanConcurrency()} at a time (one streams live)`;
            this.postChat({ command: 'chatNote', text: `⟶ Deep validation [${SCAN_BUILD_ID}] — ${why}: ${units.length} unit(s), ${pace}. Thorough, not fast; this runs long.` });
            // A full scan reads the working tree, so it necessarily includes uncommitted
            // edits — it can't do otherwise without checking out a commit. Say so, because
            // the baseline recorded afterwards is HEAD, which does not contain them.
            if (head) {
                const dirty = await this.gitUncommittedFiles(root);
                if (dirty.length) {
                    this.postChat({
                        command: 'chatNote',
                        text: `⚠ ${dirty.length} file(s) have uncommitted edits. A full scan documents the code as it is on disk, so those edits ARE included — but the baseline recorded is the current commit, so committing them later will queue them for re-validation. Commit first if you want the docs to match a commit exactly.`
                    });
                }
            }
        }
        if (scanVerboseStreaming()) {
            this.postChat({ command: 'chatNote', text: '🔎 Verbose mode also ON — after each pass, the full contents of every file the AI wrote will be printed too.' });
        }

        // ── MAP: per-unit deep scan, pooled. Each unit LOOPS until it writes
        // UNIT-COMPLETE.md, resuming surgically from its own REMAINING.md between
        // passes — so a 600-file unit reaches 100% instead of stopping at one
        // checkpoint. Small units finish in a single pass. A stall guard bails if
        // resume stops advancing, and MAX_UNIT_PASSES bounds the loop.
        // Set when the provider says the account is out of quota/credit. Every further request
        // would fail the same way, so no new layer starts (one message instead of one per layer).
        let providerHalt = '';
        const runUnitToCompletion = async (u: { name: string; path: string }) => {
            if (providerHalt) return { u, done: false };
            const outDir = unitOutDir(u);
            const home = unitHome(u);
            try { fs.mkdirSync(path.join(outDir, 'file-ledger'), { recursive: true }); } catch { /* ignore */ }
            const completePath = path.join(outDir, 'UNIT-COMPLETE.md');
            const remainingPath = path.join(outDir, 'REMAINING.md');
            let lastRemaining = '';
            let stall = 0;
            // Incremental note: only the changed/deleted files for this unit, so the
            // agent UPDATES those ledger entries instead of re-scanning the whole unit.
            const inc = incrementalByUnit.get(u.name);
            // With the dedicated incremental prompt the body already explains the mode, so
            // this block is now just the payload: which files changed.
            const incNote = inc
                ? `\n\n===== CHANGED FILES (this pass) =====\n` +
                  `REPO_ROOT: ${root.replace(/\\/g, '/')}\n` +
                  `BASELINE:  ${prevState.commit || '(unknown)'}\n` +
                  `Paths below are REPO-relative — use them verbatim with git and to locate ` +
                  `ledger entries (file-ledger/<path>.md). Do not add or remove a path prefix.\n\n` +
                  `For a path that was documented before, its ledger entry exists and now ends with a ` +
                  `"Changed lines:" block and the line "Documented: NO": replace that line with your ` +
                  `findings for the listed line ranges. For a NEW file (no entry yet), write a full ` +
                  `entry at file-ledger/<path>.md. Tick each file's box in SCAN-MANIFEST.md. Do NOT ` +
                  `re-read whole files you are amending: the line ranges below are the only regions that changed.\n\n` +
                  `CHANGED (${inc.changed.length}):\n${inc.changed.map((f) => {
                      const spans = inc.ranges.get(f) || [];
                      return `- ${f}${spans.length ? ` — changed lines: ${spans.join(', ')}` : ''}`;
                  }).join('\n') || '- (none)'}\n\n` +
                  `DELETED (${inc.deleted.length}):\n${inc.deleted.map((f) => `- ${f}`).join('\n') || '- (none)'}\n`
                : '';
            // Fall back to the full prompt only if the incremental one is missing from disk.
            const bodyForUnit = inc && mapIncBody ? mapIncBody : mapBody;

            // Stamp the stub with THIS unit's own repo/baseline, so a polyrepo service's
            // ledger cites a commit that exists in the repo the docs are committed to.
            const seedRepo = unitRepo.get(u.name) || root;
            const seedHead = (seedRepo === root ? head : await this.gitHead(seedRepo)) || head || '';
            // RESUME ACROSS RUNS. A full pass of a layer that already has real entries — a run
            // cut off by a reload, an expired session, a provider outage, Stop, or one that
            // wrongly called itself finished — keeps them and documents only what is missing.
            // Entries written at an older commit are kept too, except for the files that
            // changed since then (those are re-documented). Only `fresh`, or an older commit
            // git cannot diff against, starts the layer from zero.
            let resume = false;
            let changedSinceLedger: string[] = [];
            if (!inc && !opts?.fresh && seedHead && this.unitHasLedgerEvidence(outDir)) {
                const ledgerHead = this.ledgerSeededAt(outDir);
                if (ledgerHead === seedHead) resume = true;
                else if (ledgerHead) {
                    const d = await this.gitChangedFiles(seedRepo, ledgerHead);
                    if (d) { resume = true; changedSinceLedger = [...d.changed, ...d.deleted]; }
                }
            }
            for (const f of changedSinceLedger) {
                try { fs.rmSync(path.join(outDir, 'file-ledger', `${f}.md`), { force: true }); } catch { /* ignore */ }
            }

            // Full/fresh run (not incremental): clear STALE output from a previous scan so
            // "complete" reflects THIS run. Otherwise a leftover UNIT-COMPLETE.md from an
            // earlier run makes the loop declare the unit done WITHOUT re-scanning it — the
            // stale-reuse bug (old Aug-2 ledgers being trusted on a new run).
            if (resume) {
                // Same commit: keep the filled entries, drop only the old run's markers.
                try { fs.rmSync(completePath, { force: true }); } catch { /* ignore */ }
                try { fs.rmSync(remainingPath, { force: true }); } catch { /* ignore */ }
            } else if (!inc) {
                try { fs.rmSync(completePath, { force: true }); } catch { /* ignore */ }
                try { fs.rmSync(remainingPath, { force: true }); } catch { /* ignore */ }
                for (const d of ['file-ledger', 'discovery']) {
                    try { fs.rmSync(path.join(outDir, d), { recursive: true, force: true }); } catch { /* ignore */ }
                }
                try { fs.mkdirSync(path.join(outDir, 'file-ledger'), { recursive: true }); } catch { /* ignore */ }
            } else {
                // Incremental keeps the unit's docs (that's the point) but the CHECKPOINT is
                // per-run bookkeeping: a REMAINING.md left behind by a previous run's failure
                // would be read back as this run's progress and burn a resume pass re-doing
                // paths that are not even in this diff.
                try { fs.rmSync(remainingPath, { force: true }); } catch { /* ignore */ }
            }

            // ── SEED THE LEDGER FIRST ─────────────────────────────────────────────────
            // Before the agent is asked to track anything, write the thing it tracks. A
            // full run seeds a stub per source file in the unit; an incremental run seeds
            // only the changed files, each carrying its git hunk line spans. Without this
            // the agent was told to update ledger entries that had never been created —
            // it wrote nothing, no marker appeared, and the run reported "no progress"
            // while the baseline advanced anyway, marking those files validated forever.
            // Ledger paths are relative to the repo the docs will be COMMITTED to. In a
            // polyrepo that is the service's own repo (so `src/App.js`, which git and a
            // reviewer in that repo both understand); in a single repo it stays relative to
            // the workspace root, matching the existing incremental diff paths.
            const seedPathBase = (unitRepo.get(u.name) || root);
            // A `<service>/(root)` layer owns ONLY the loose files sitting directly in the
            // service directory — its sibling layers own the subfolders, so recursing here
            // would seed every file twice and have two agents writing the same ledger entry.
            const rootOnly = /\/\(root\)$/.test(u.name);
            const SEED_FILE_CAP = 2000;
            // Same walker the layer split counted with (same skips, user excludes, and never
            // into a nested service), so a layer seeds exactly the files it was sized by.
            const allUnitFiles = inc ? [] : expectedFilesOf(u);
            // The walk stops silently at its limit. Layers are capped near
            // LAYER_MAX_FILES so this should never trigger, but a silent truncation would
            // seed a partial ledger and then report the unit "complete" over files nobody
            // ever looked at — exactly the class of lie this whole pass is meant to remove.
            if (!inc && !rootOnly && allUnitFiles.length >= SEED_FILE_CAP) {
                this.postChat({
                    command: 'chatNote',
                    text: `⚠ ${u.name} — hit the ${SEED_FILE_CAP}-file seeding cap; files beyond it are NOT documented in this run. Split this area or add an exclude.`,
                });
            }
            // On resume only the files not yet documented are seeded (and preloaded).
            const unitFilesForSeed = resume
                ? allUnitFiles.filter((f) => !this.ledgerEntryFilled(outDir, f))
                : allUnitFiles;
            if (resume) {
                const kept = allUnitFiles.length - unitFilesForSeed.length;
                if (unitFilesForSeed.length === 0) {
                    // Everything was documented before the cut — nothing for an agent to do.
                    try {
                        fs.writeFileSync(completePath,
                            `# UNIT-COMPLETE (written by the orchestrator)\n\n` +
                            `Every source file in this layer was already documented at ${seedHead.slice(0, 7)} ` +
                            `by an earlier run that was cut off before writing this marker.\n`, 'utf-8');
                    } catch { /* ignore */ }
                    try { fs.rmSync(remainingPath, { force: true }); } catch { /* ignore */ }
                    if (home !== scanRoot) {
                        this.writeScanState(home, { commit: seedHead, timestamp: new Date().toISOString() });
                    }
                    this.postChat({ command: 'chatNote', text: `  ✓ ${u.name} — already documented (${kept} entr${kept === 1 ? 'y' : 'ies'} kept)` });
                    return { u, done: true };
                }
                this.postChat({
                    command: 'chatNote',
                    text: `  ↻ ${u.name} — resuming: ${kept} of ${allUnitFiles.length} file(s) already documented are kept` +
                          `${changedSinceLedger.length ? ` (${changedSinceLedger.length} changed since they were written are redone)` : ''}, ${unitFilesForSeed.length} to go`,
                });
            }
            // Anything standing in for a missing entry — an old "PENDING" stub, a placeholder
            // line — is removed, so the agent writes a fresh entry instead of editing a husk.
            if (resume) {
                for (const f of unitFilesForSeed) {
                    try { fs.rmSync(path.join(outDir, 'file-ledger', `${f}.md`), { force: true }); } catch { /* ignore */ }
                }
            }
            const seedBase = unitBaseline.get(u.name) || prevState.commit || '';
            const seededCount = this.seedUnitLedger(outDir, u.name, seedBase, seedHead, inc, unitFilesForSeed);

            // Stylesheet privilege check — done HERE, in code, so the prompt states a result
            // instead of assigning a task (see scanStylesheetPrivilege).
            const cssIncoming = inc ? inc.changed.map((f) => path.relative(u.path, path.resolve(seedPathBase, f)).replace(/\\/g, '/')) : undefined;
            const css = this.scanStylesheetPrivilege(u.path, cssIncoming);
            const cssNote = css.hits.length
                ? `\n\n===== STYLESHEET PRIVILEGE CHECK (already performed for you) =====\n` +
                  `${css.checked} stylesheet(s) were scanned in code. The following selector(s) NAME a\n` +
                  `privileged role and are hidden purely in CSS — report each as a P0 client-side-only\n` +
                  `permission check IF the corresponding API has no server-side guard (verify that in the\n` +
                  `code you are already reading; do NOT open the stylesheet):\n` +
                  css.hits.map((h) => `  - ${h}`).join('\n') + '\n'
                : `\n\n===== STYLESHEET PRIVILEGE CHECK (already performed for you) =====\n` +
                  `${css.checked} stylesheet(s) were scanned in code and are CLEAR — no privileged selector is\n` +
                  `hidden via CSS. This check is DONE. Do not open, read, search or reason about any\n` +
                  `stylesheet, and do not write a ledger entry for one. Record one line: "stylesheets\n` +
                  `checked and clear".\n`;
            if (seededCount) {
                this.postChat({
                    command: 'chatNote',
                    text: `  📝 ${u.name} — seeded ${seededCount} ledger entr${seededCount === 1 ? 'y' : 'ies'}${inc ? ' (changed files + line ranges)' : ''}`,
                });
            }
            // A `(root)` layer's UNIT_PATH is the PARENT directory, because that is where its
            // loose files live — but the MAP prompt's completeness contract then reads as
            // "every source file under <parent> must appear in the ledger", i.e. the whole
            // service. Left unsaid, the agent writes hundreds of unsolicited entries, which
            // also inflates the ledger total so unitIsSufficientlyDocumented can never reach
            // its ratio and the layer is re-queued forever. Override the scope explicitly.
            const rootScopeNote = rootOnly
                ? `\n\n===== SCOPE OVERRIDE FOR THIS LAYER =====\n` +
                  `This layer is "${u.name}". It owns ONLY the source files sitting DIRECTLY in\n` +
                  `${u.path.replace(/\\/g, '/')} — NOT anything in its subdirectories. Every subdirectory is a\n` +
                  `separate layer, already assigned to another agent, and is OUT OF SCOPE for you.\n` +
                  `The completeness contract above applies only to those direct files, which are exactly\n` +
                  `the ones listed in SCAN-MANIFEST.md. Do NOT create ledger entries for files in\n` +
                  `subdirectories; doing so duplicates another agent's work.\n`
                : '';
            // Full runs need the same "the entries already exist" instruction the
            // incremental note carries — otherwise the agent treats a seeded stub as
            // someone else's file and writes its own alongside it.
            const seedNote = (!inc && seededCount)
                ? `\n\n===== FILES YOU MUST DOCUMENT =====\n` +
                  `${seededCount} source file(s) in this unit still need a ledger entry; they are listed in ` +
                  `${path.join(outDir, 'SCAN-MANIFEST.md').replace(/\\/g, '/')}. For EACH one, write the entry with write_file at ` +
                  `${path.join(outDir, 'file-ledger').replace(/\\/g, '/')}/<repo-relative-path>.md (exactly that path, e.g. ` +
                  `file-ledger/${unitFilesForSeed[0] || 'src/example.ts'}.md) containing your real findings for that file, and tick ` +
                  `its box in SCAN-MANIFEST.md. Entries already on disk for other files are finished — leave them. ` +
                  `Do not invent a different ledger layout. The orchestrator checks every listed file for a real entry: ` +
                  `UNIT-COMPLETE.md is ignored while any is missing. If you run out of room, write REMAINING.md listing ` +
                  `the files you did not reach.\n`
                : '';

            for (let pass = 1; pass <= MAX_UNIT_PASSES && !this.scanCancelled && !providerHalt; pass++) {
                // What is still missing BEFORE this pass — measured against the real source
                // files, so progress and completion never depend on what the agent claims.
                const todoBefore = ledgerTodo(u);
                // Surgical resume: after pass 1, hand the agent the exact files still missing.
                let resumeNote = '';
                if (pass > 1) {
                    resumeNote =
                        `\n\n===== RESUME MODE (pass ${pass}) =====\n` +
                        `Earlier passes already wrote real entries for the other files — leave those alone. ` +
                        `These ${todoBefore.length} file(s) still have NO real ledger entry; document ONLY these, ` +
                        `then write UNIT-COMPLETE.md (or REMAINING.md if you run out of room):\n` +
                        todoBefore.map((f) => `- ${f}`).join('\n') + '\n';
                }
                const prompt = bodyForUnit
                    .replace(/\{\{UNIT_NAME\}\}/g, u.name)
                    .replace(/\{\{UNIT_PATH\}\}/g, u.path.replace(/\\/g, '/'))
                    .replace(/\{\{OUTPUT_DIR\}\}/g, outDir.replace(/\\/g, '/'))
                    // Framework files (07-issue-taxonomy.md) live in reverseDir, NOT in the
                    // unit being scanned — without this the agent guesses and never finds them.
                    .replace(/\{\{RULES_DIR\}\}/g, reverseDir.replace(/\\/g, '/')) + rootScopeNote + incNote + seedNote + cssNote + resumeNote;
                const passStart = Date.now();
                // Hand the agent its unit's source up front: one request instead of one round
                // trip per file. Pass 1 gets every file it must document; resume passes only
                // what is still missing.
                const unitFiles = inc ? inc.changed : unitFilesForSeed;
                const undone = pass > 1 ? new Set(todoBefore) : null;
                const preload = [
                    path.join(reverseDir, '07-issue-taxonomy.md'),
                    ...unitFiles.filter((f) => !undone || undone.has(f)).map((f) => path.resolve(seedPathBase, f)),
                ];
                const res = await this.runClineHeadless(prompt, root, `${u.name}${pass > 1 ? ` pass ${pass}` : ''}`, { preload });
                await this.meterScanCost(res.costUsd, u.name);
                // The live token stream shows only a one-line summary of each write; in verbose
                // mode read the real files it just wrote off disk and post their content.
                if (scanVerboseStreaming()) await this.postWrittenFiles(outDir, passStart);

                const writtenThisPass = (p: string): boolean => {
                    try { return fs.statSync(p).mtimeMs >= passStart - 1000; } catch { return false; }
                };
                const expected = expectedFilesOf(u);
                const todo = ledgerTodo(u);
                const documented = expected.length - todo.length;
                // Incremental passes are judged on their changed files having been amended.
                const incTodo = inc ? inc.changed.filter((f) => !this.ledgerEntryFilled(outDir, f)) : [];
                if (!inc) refreshCoverage(home);   // live, honest COVERAGE.md after every pass
                const missing = [...new Set([...todo, ...incTodo])];

                // ── Finished: every source file has a real entry (and, incremental, every
                // changed file was amended). Nothing else counts — not the agent's marker.
                if (todo.length === 0 && incTodo.length === 0) {
                    if (!writtenThisPass(completePath)) {
                        try {
                            fs.writeFileSync(completePath,
                                `# UNIT-COMPLETE (written by the orchestrator)\n\n` +
                                `All ${expected.length} source file(s) of ${u.name} have a real ledger entry.\n`, 'utf-8');
                        } catch { /* ignore */ }
                    }
                    try { fs.rmSync(remainingPath, { force: true }); } catch { /* ignore */ }   // stale checkpoint
                    // Stamp THIS unit's own baseline next to its own docs, using a commit from
                    // the repo that owns it, only on real completion.
                    if (home !== scanRoot) {
                        const unitHead = await this.gitHead(unitRepo.get(u.name) || root);
                        if (unitHead) this.writeScanState(home, { commit: unitHead, timestamp: new Date().toISOString() });
                    }
                    this.postChat({
                        command: 'chatNote',
                        text: `  ✓ ${u.name} complete — ${expected.length}/${expected.length} files documented${pass > 1 ? ` (${pass} passes)` : ''} → ${path.relative(root, outDir).replace(/\\/g, '/')}`,
                    });
                    return { u, done: true, delta: this.parseFlawDelta(res.text) };
                }

                // ── Not finished. An agent that wrote UNIT-COMPLETE.md over missing files does
                // not get to close the layer: drop the marker and carry on with what is missing.
                if (writtenThisPass(completePath)) {
                    try { fs.rmSync(completePath, { force: true }); } catch { /* ignore */ }
                    this.postChat({
                        command: 'chatNote',
                        text: `  ⚠ ${u.name} — the agent marked it complete, but ${missing.length} file(s) have no real entry; not accepted, continuing on those.`,
                    });
                }
                if (res.errorKind === 'quota' && !providerHalt) {
                    providerHalt = res.error;
                    this.postChat({
                        command: 'chatNote',
                        text: `✖ The model provider refused for quota/credit: ${res.error.trim()}\n   No further layers will start — every request would fail the same way. ` +
                              `What is documented is kept; switch the model or key (/byok) and run /validate-full again to continue.`,
                    });
                }
                const progressed = todo.length < todoBefore.length;
                if (!progressed) {
                    if (res.error || documented === 0) {
                        // Nothing written this pass — say WHY (provider error, timeout, …).
                        this.postChat({
                            command: 'chatNote',
                            text: `  ⚠ ${u.name} — the pass documented nothing (${documented}/${expected.length} done) — ${(res.error || '').trim() || 'no error reported; check the unit prompt and output dir'}. It is queued for the next run.`,
                        });
                        return { u, done: false };
                    }
                    if (++stall >= 2) {
                        this.postChat({ command: 'chatNote', text: `  ⚠ ${u.name} — not advancing (${documented}/${expected.length} documented); stopping unit, queued for the next run` });
                        return { u, done: false };
                    }
                } else {
                    stall = 0;
                }
                if (providerHalt) return { u, done: false };
                // The checkpoint is ours, built from what is really missing — not the agent's list.
                try {
                    fs.writeFileSync(remainingPath,
                        `# REMAINING (written by the orchestrator)\n\n` +
                        `${documented} of ${expected.length} source file(s) have a real ledger entry. Still missing:\n\n` +
                        missing.map((p) => `- ${p}`).join('\n') + '\n', 'utf-8');
                } catch { /* ignore */ }
                this.postChat({ command: 'chatNote', text: `  … ${u.name} — ${documented}/${expected.length} documented, resuming on ${missing.length}` });
            }
            if (!providerHalt && !this.scanCancelled) {
                this.postChat({ command: 'chatNote', text: `  ⚠ ${u.name} — hit max passes (${MAX_UNIT_PASSES}), still incomplete` });
            }
            return { u, done: false };
        };

        // Verbose diagnostic mode shows one live stream at a time, so units run
        // sequentially in that mode regardless of SCAN_CONCURRENCY.
        // Four agents at once. With layers this is the whole point: backend/app/Http,
        // backend/app/Models, backend/database and backend/tests are independent slices,
        // so they scan simultaneously instead of one 323-file agent doing everything.
        //
        // Live narration is kept for ONE agent at a time (the others post progress notes),
        // because a chat can only render one stream coherently — four interleaved streams
        // are unreadable. Which agent streams is whichever claims the slot first.
        const mapResults = await this.runScanPool(unitsToRun, scanConcurrency(), runUnitToCompletion);
        if (!incremental) refreshAllCoverage();

        if (this.scanCancelled) {
            this.postChat({ command: 'chatNote', text: '■ Deep validation stopped.' });
            endRun(true);
            return { documented: false, reason: 'stopped' };
        }

        // ── REDUCE: one synthesis pass over the per-unit evidence ──
        // Incremental mode: pass the CHANGED units (not the full list) plus an
        // INCREMENTAL MODE block so REDUCE merges the register/tasks and regenerates
        // only the docs whose inputs changed — instead of rebuilding the whole pack.
        // If any changed unit failed to complete, fall back to full synthesis so a
        // partially-updated ledger can't mark findings resolved incorrectly.
        let reduceIncNote = '';
        const completedUnits = mapResults.filter(
            (r): r is { u: { name: string; path: string }; done: true; delta?: ReturnType<SidebarViewProvider['parseFlawDelta']> } => !!r && r.done
        );

        // ── Incremental short-circuit ──────────────────────────────────────────────
        // A full synthesis exists to build the cross-service picture, reconstruct the
        // project docs and audit completeness. None of that changed because two functions
        // in one unit changed. If every completed unit reported no new findings, no
        // resolved findings and no touched API/auth surfaces, there is nothing to merge —
        // so skip the phase entirely rather than re-reading everything to conclude the same.
        if (incremental && completedUnits.length === unitsToRun.length) {
            const deltas = completedUnits.map((r) => r.delta).filter(Boolean) as Array<ReturnType<SidebarViewProvider['parseFlawDelta']>>;
            const allReported = deltas.length === completedUnits.length && deltas.every((d) => d.parsed);
            const nothingToMerge = allReported && deltas.every((d) => !d.hasNew && !d.hasResolved && !d.surfaces);
            if (nothingToMerge) {
                this.postChat({ command: 'chatNote', text: '✓ No new or resolved findings — bug register already current. Skipping synthesis.' });
                // Same evidence gate as every other baseline advance: a unit can only report
                // "nothing changed" credibly if it has documentation backing that claim.
                if (completedUnits.every((r) => unitDone(r.u))) {
                    writeBaseline(scanRoot, { commit: head || undefined, timestamp: new Date().toISOString() });
                } else {
                    this.postChat({
                        command: 'chatNote',
                        text: '⚠ Baseline NOT advanced — a unit reported no findings but wrote no ledger entries, so there is nothing backing that claim.',
                    });
                }
                if (!asSubStep) this.submitChatRunReport({ root, head, baseline: prevState.commit, changed: runChanged, deleted: runDeleted });
                endRun();
                return { documented: true };
            }
        }
        // ── Nothing completed → refuse to fake a result ────────────────────────────
        // Synthesis reads the per-unit evidence on disk. With zero units done that evidence
        // is whatever the LAST run left there, so REDUCE would re-stamp old documentation as
        // this run's output, and advancing the baseline would mark every changed file in this
        // diff as validated forever — they would never be offered again. Stop, keep the
        // baseline where it is, and say plainly that nothing was captured.
        // Out of quota/credit: synthesis would be refused the same way. Keep everything that
        // was documented; every unfinished layer re-runs (resuming) next time on its own,
        // because completion is checked per file, not by a baseline.
        if (providerHalt && completedUnits.length > 0) {
            const left = unitsToRun.length - completedUnits.length;
            this.postChat({
                command: 'chatNote',
                text: `⚠ Deep validation partial — ${completedUnits.length} of ${unitsToRun.length} layer(s) fully documented; ` +
                      `${left} stopped because the provider is out of quota. Synthesis skipped. Run /validate-full again after switching the model or key — it continues from here.`,
            });
            endRun();
            return { documented: false, reason: 'the model provider is out of quota — partial results kept' };
        }
        if (completedUnits.length === 0) {
            const failed = unitsToRun.map((u) => u.name).join(', ');
            this.postChat({
                command: 'chatNote',
                text:
                    `✖ Deep validation failed — 0 of ${unitsToRun.length} unit(s) completed (${failed}).\n` +
                    `No synthesis was run, because there is no new evidence to synthesise from. The baseline ` +
                    `stays at ${prevState.commit ? prevState.commit.slice(0, 7) : '(none)'}, so these changes are still ` +
                    `queued and will be picked up by the next run rather than being marked validated.`,
            });
            endRun();
            return { documented: false, reason: `0 of ${unitsToRun.length} unit(s) completed` };
        }

        if (incremental && completedUnits.length < unitsToRun.length) {
            this.postChat({ command: 'chatNote', text: `⚠ ${unitsToRun.length - completedUnits.length} unit(s) did not complete; running full synthesis for consistency.` });
        } else if (incremental) {
            const lines = [
                '\n\n===== INCREMENTAL MODE =====',
                'This run re-scanned only the units below (git-baseline diff). You are in INCREMENTAL mode:',
                'merge, do not rebuild. Follow the incremental rules in this prompt and in 08-doc-dependency-map.md.',
                'UNITS RE-SCANNED (completed this run):',
            ];
            for (const r of completedUnits) {
                const inc = incrementalByUnit.get(r.u.name);
                lines.push(`- ${r.u.name} (${path.join('services', r.u.name).replace(/\\/g, '/')}/)`);
                if (inc) {
                    if (inc.changed.length) lines.push(`  CHANGED: ${inc.changed.join(', ')}`);
                    if (inc.deleted.length) lines.push(`  DELETED: ${inc.deleted.join(', ')}`);
                }
                // The unit's own findings delta IS the evidence for the merge prompt — it
                // never opens the ledgers, so anything not stated here is invisible to it.
                if (r.delta?.block) {
                    lines.push('  FLAW DELTA:');
                    for (const l of r.delta.block.split(/\r?\n/)) if (l.trim()) lines.push(`    ${l.trim()}`);
                }
            }
            reduceIncNote = lines.join('\n');
        }
        // There IS something to merge. Use the tiny merge prompt when this is a clean
        // incremental run: it opens only the register and the task index, never the ledgers,
        // docs or manifest. Fall back to the full synthesis when the small prompt is missing
        // or when a unit failed (a partial ledger must not be trusted to resolve findings).
        const useMergeOnly = !!reduceIncNote && !!mergeBody;
        // Where the per-unit docs REALLY are — see existingUnitDocDirs. Without this the
        // synthesis prompt reads empty directories under scanRoot and merges nothing.
        const reduceDocDirs = this.existingUnitDocDirs(root, scanRoot);
        const docDirList = reduceDocDirs.length
            ? reduceDocDirs.map((d) => `- ${d}/`).join('\n')
            : '- (none — no unit documentation exists yet)';
        const reducePrompt = useMergeOnly
            ? mergeBody!
                  .replace(/\{\{SCAN_ROOT\}\}/g, scanRoot.replace(/\\/g, '/'))
                  .replace(/\{\{UNIT_DOC_DIRS\}\}/g, docDirList)
                  .replace(/\{\{RULES_DIR\}\}/g, reverseDir.replace(/\\/g, '/')) + reduceIncNote
            : reduceBody
                  .replace(/\{\{SCAN_ROOT\}\}/g, scanRoot.replace(/\\/g, '/'))
                  .replace(/\{\{UNIT_DOC_DIRS\}\}/g, docDirList)
                  .replace(/\{\{UNIT_LIST\}\}/g,
                      reduceIncNote
                          ? completedUnits.map((r) => r.u.name).join(', ')
                          : units.map((u) => u.name).join(', '))
                  .replace(/\{\{TEMPLATES\}\}/g, path.join(docsSystem, 'templates').replace(/\\/g, '/'))
                  // Framework files (07-issue-taxonomy.md, 08-doc-dependency-map.md) live in
                  // reverseDir, NOT in the scanned project — without this the agent guesses.
                  .replace(/\{\{RULES_DIR\}\}/g, reverseDir.replace(/\\/g, '/'))
                  + reduceIncNote;
        this.postChat({
            command: 'chatNote',
            text: useMergeOnly
                ? '⟶ Merging findings into the master bug register and task list…'
                : '⟶ Synthesizing cross-service docs, master bug register, and manifest…'
        });
        const reduceStart = Date.now();
        const reduceRes = await this.runClineHeadless(reducePrompt, root, 'synthesis (REDUCE)');
        await this.meterScanCost(reduceRes.costUsd, 'synthesis');
        // REDUCE can touch 30+ files (26 docs, tasks, register) — tighter caps than a MAP
        // unit so it doesn't flood the chat, but still shows real content, not just names.
        if (scanVerboseStreaming()) await this.postWrittenFiles(scanRoot, reduceStart, 6, 1200);

        // Advance the baseline to the commit we just validated, so the NEXT run is
        // incremental (diff from here) instead of starting over. Any unit that did NOT finish
        // is recorded as pending: the baseline is about to move past its files, so without
        // this the next diff would never mention them and they would go unvalidated forever.
        const stillPending = unitsToRun
            .filter((u) => !completedUnits.some((r) => r.u.name === u.name))
            .map((u) => u.name);
        if (stillPending.length) {
            this.postChat({
                command: 'chatNote',
                text: `↻ ${stillPending.length} unit(s) still incomplete (${stillPending.join(', ')}) — queued for the next run.`,
            });
        }
        // A unit that "completed" but left no filled ledger entry did not really document
        // anything — carry it forward as pending rather than letting the baseline move past
        // its files, which would make them invisible to every future diff.
        const undocumented = completedUnits
            .filter((r) => !unitDone(r.u))
            .map((r) => r.u.name);
        if (undocumented.length) {
            this.postChat({
                command: 'chatNote',
                text: `⚠ ${undocumented.length} unit(s) finished with source files still undocumented (${undocumented.join(', ')}) — re-queued for the next run.`,
            });
        }
        const carryForward = [...new Set([...stillPending, ...undocumented])];
        if (head) {
            writeBaseline(scanRoot, {
                commit: head,
                timestamp: new Date().toISOString(),
                pendingUnits: carryForward.length ? carryForward : undefined,
            });
        }
        // Name where each service's docs landed. With per-unit homes the output is spread
        // across the services rather than sitting in one folder, so a single path would be
        // misleading — and these are the paths the user is about to `git add`.
        const homes = [...new Set(completedUnits.map((r) => path.relative(root, unitOutDir(r.u)).replace(/\\/g, '/')))];
        this.postChat({
            command: 'chatNote',
            text: carryForward.length
                ? `⚠ Deep validation partial — ${completedUnits.length - undocumented.length} of ${unitsToRun.length} layer(s) fully documented${head ? ` · baseline @ ${head.slice(0, 7)}` : ''}. ` +
                  `${carryForward.length} layer(s) still have undocumented files; run /validate-full again and they continue from where they stopped.`
                : homes.length
                ? `✓ Deep validation complete${head ? ` · baseline @ ${head.slice(0, 7)}` : ''}\n` +
                  homes.map((h) => `   • ${h}`).join('\n') +
                  (homes.length > 1 ? '\n   Each service keeps its own docs and baseline — commit them with that service.' : '')
                : `✓ Deep validation complete → ${path.relative(root, scanRoot).replace(/\\/g, '/')}${head ? ` · baseline @ ${head.slice(0, 7)}` : ''}`,
        });
        // Only report incremental runs — a first/full scan covers the whole system, not a
        // specific commit, so there's nothing commit-focused to evaluate against.
        if (!asSubStep && incremental) this.submitChatRunReport({ root, head, baseline: prevState.commit, changed: runChanged, deleted: runDeleted });
        endRun();
        this.refreshCreditBalance().catch(() => {});
        // Reached only after at least one unit completed and synthesis ran.
        return { documented: true };
    }

    /** Slice the body of a prompt file between its BEGIN/END PROMPT markers. */
    private loadPromptBody(file: string): string | null {
        try {
            const raw = fs.readFileSync(file, 'utf-8');
            const b = raw.search(/BEGIN PROMPT/);
            const e = raw.search(/END PROMPT/);
            if (b === -1 || e === -1 || e <= b) return raw.trim();
            return raw.slice(raw.indexOf('\n', b) + 1, e).replace(/=+\s*$/, '').trim();
        } catch {
            return null;
        }
    }

    /** Run a git command in `cwd`, returning stdout (or null on any failure). */
    private runGit(args: string[], cwd: string): Promise<string | null> {
        return new Promise((resolve) => {
            try {
                execFile('git', args, { cwd, windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (err, stdout) => {
                    resolve(err ? null : String(stdout));
                });
            } catch { resolve(null); }
        });
    }

    /** Current HEAD commit SHA, or null if not a git repo. */
    private async gitHead(root: string): Promise<string | null> {
        const out = await this.runGit(['rev-parse', 'HEAD'], root);
        return out ? out.trim() : null;
    }

    /**
     * The git repo that actually owns `dir`, or null if it is not in one.
     *
     * Per-unit scan output lives inside the unit (frontend/scan-results/…) so a team can
     * commit it with that service. That only works if the baseline recorded beside it is a
     * commit from the SAME repo: a polyrepo layout (project/frontend/.git and
     * project/backend/.git) has two independent commit histories, and stamping the parent's
     * HEAD into a sub-repo's state file would produce a baseline that repo has never heard
     * of — every later `git diff <baseline>` would fail and silently force a full re-scan.
     * With a single repo containing both services this just returns that one root for both.
     */
    private async gitRootFor(dir: string): Promise<string | null> {
        const out = await this.runGit(['rev-parse', '--show-toplevel'], dir);
        const top = out ? out.trim() : '';
        return top ? path.normalize(top) : null;
    }

    /**
     * Files changed since `baseline`: committed diff (baseline..HEAD) PLUS uncommitted
     * working-tree changes, so a validation also covers work not yet committed. Returns
     * repo-relative forward-slashed paths split into changed vs deleted, or null if git
     * failed (caller then treats the run as non-incremental).
     */
    /** Files with working-tree changes (staged or not), excluding generated output. */
    private async gitUncommittedFiles(root: string): Promise<string[]> {
        const status = await this.runGit(['status', '--porcelain'], root);
        if (status === null) return [];
        const out = new Set<string>();
        for (const line of status.split(/\r?\n/)) {
            if (!line.trim()) continue;
            // Porcelain v1: XY <path>, and renames read "old -> new".
            let file = line.slice(3).trim().replace(/^"|"$/g, '');
            const arrow = file.indexOf(' -> ');
            if (arrow >= 0) file = file.slice(arrow + 4).trim().replace(/^"|"$/g, '');
            if (file) out.add(file);
        }
        const GENERATED = /(^|\/)(scan-results|node_modules|dist|build|coverage|\.next|\.nuxt|\.turbo|logs|outputs)(\/|$)/;
        return [...out].filter((f) => !GENERATED.test(f));
    }

    private async gitChangedFiles(root: string, baseline: string): Promise<{ changed: string[]; deleted: string[]; uncommitted: string[]; ranges: Map<string, string[]> } | null> {
        const diff = await this.runGit(['diff', '--name-status', baseline, 'HEAD'], root);
        if (diff === null) return null;
        const changed = new Set<string>();
        const deleted = new Set<string>();
        for (const line of diff.split(/\r?\n/)) {
            const m = line.match(/^([A-Z])\d*\t(.+)$/);
            if (!m) continue;
            const file = m[2].trim();
            if (m[1] === 'D') deleted.add(file); else changed.add(file);
        }
        // Which LINES changed, per file. The agent was previously told only "this file
        // changed", so an incremental pass re-read whole files to find the delta itself.
        // Hunk headers (@@ -a,b +c,d @@) give the post-image spans directly, so the ledger
        // can record "L120-L146" and a re-scan can go straight to the changed region.
        const ranges = await this.gitChangedRanges(root, baseline);
        // Working-tree edits are reported but NEVER validated. The baseline we record is a
        // COMMIT, so documenting uncommitted work would describe code that exists in no
        // commit — and once it is committed the diff would not list it again, so it would
        // silently never be re-validated. They get scanned on the run after they're committed.
        const uncommitted = await this.gitUncommittedFiles(root);
        // A file both edited and (elsewhere) deleted counts as changed.
        for (const f of changed) deleted.delete(f);
        // Never let generated output feed back in as "changed source". When a project
        // commits its scan-results/, every run sees its own documentation in the diff —
        // which inflates the reported count and makes the agent waste passes diffing the
        // docs it just wrote. Excluding here means projects don't have to gitignore it.
        const GENERATED = /(^|\/)(scan-results|node_modules|dist|build|coverage|\.next|\.nuxt|\.turbo|logs|outputs)(\/|$)/;
        const keep = (f: string) => !GENERATED.test(f);
        return { changed: [...changed].filter(keep), deleted: [...deleted].filter(keep), uncommitted, ranges };
    }

    /**
     * Post-image line spans per changed file, parsed from unified-diff hunk headers.
     *
     * `@@ -12,7 +12,9 @@` means the NEW file has 9 lines starting at line 12, so the span
     * is L12-L20. A zero-length count (`+40,0`) is a pure deletion at that point — recorded
     * as a single-line marker so the ledger still points at where content was removed.
     * Returns an empty map (never null) so a git failure degrades to "no ranges known"
     * rather than breaking the run.
     */
    private async gitChangedRanges(root: string, baseline: string): Promise<Map<string, string[]>> {
        const out = new Map<string, string[]>();
        const raw = await this.runGit(['diff', '--unified=0', '--no-color', baseline, 'HEAD'], root);
        if (raw === null) return out;
        let current = '';
        for (const line of raw.split(/\r?\n/)) {
            const fileMatch = line.match(/^\+\+\+ (?:b\/)?(.+)$/);
            if (fileMatch) {
                const f = fileMatch[1].trim();
                current = f === '/dev/null' ? '' : f;
                continue;
            }
            if (!current) continue;
            const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
            if (!hunk) continue;
            const start = parseInt(hunk[1], 10);
            const count = hunk[2] === undefined ? 1 : parseInt(hunk[2], 10);
            const span = count === 0 ? `L${start}` : `L${start}-L${start + count - 1}`;
            const list = out.get(current) || [];
            list.push(span);
            out.set(current, list);
        }
        return out;
    }

    /**
     * Seed the unit's ledger BEFORE the agent runs, so it always has a real file to amend.
     *
     * The tracking bug this fixes: the extension created `file-ledger/` empty (mkdirSync),
     * then handed the agent a prompt saying "update file-ledger/<path>.md" for entries that
     * had never been authored. The agent was asked to amend documents that did not exist —
     * so it wrote nothing, no UNIT-COMPLETE.md/REMAINING.md appeared, and the run reported
     * "no progress marker" while the baseline advanced anyway. The changed-file list lived
     * only inside the prompt string and was never persisted, so nothing on disk ever proved
     * a file had been looked at.
     *
     * Now every changed file gets a stub carrying its path and the exact changed line spans
     * (from git hunk headers). The agent's job becomes "fill in this entry", which is a
     * thing it can actually do, and the seeded stub is itself the durable record of what
     * this run was asked to cover — readable even if the pass dies mid-way.
     *
     * Returns how many entries were seeded/refreshed.
     */
    private seedUnitLedger(
        outDir: string,
        unitName: string,
        baseline: string,
        head: string,
        inc: { changed: string[]; deleted: string[]; ranges: Map<string, string[]> } | undefined,
        allFiles: string[],
    ): number {
        const ledgerDir = path.join(outDir, 'file-ledger');
        try { fs.mkdirSync(ledgerDir, { recursive: true }); } catch { /* ignore */ }

        const stamp = new Date().toISOString();
        const files = inc ? inc.changed : allFiles;
        let seeded = 0;

        for (const rel of files) {
            const entryPath = path.join(ledgerDir, `${rel}.md`);
            const spans = inc?.ranges.get(rel) || [];
            // An entry already filled in by a previous run is evidence we must not destroy —
            // append this run's changed-lines block to it instead of overwriting the findings.
            let existing = '';
            try { existing = fs.readFileSync(entryPath, 'utf-8'); } catch { /* not documented yet */ }
            // No placeholder files. Pre-creating a "PENDING" stub for every source file filled
            // the tree with hundreds of empty-looking entries that read as output, and an
            // interrupted run left whole layers of them behind. The file list lives in
            // SCAN-MANIFEST.md (below); the agent creates each entry, and completeness is
            // checked against the real source files (ledgerTodo), not against stubs.
            if (!inc || !existing) { seeded++; continue; }
            try { fs.mkdirSync(path.dirname(entryPath), { recursive: true }); } catch { /* ignore */ }
            const header = existing.replace(/\n*$/, '\n');
            const block =
                `\n## Changed @ ${head.slice(0, 7)} (baseline ${baseline ? baseline.slice(0, 7) : 'none'})\n` +
                `Recorded: ${stamp}\n` +
                (spans.length ? `Changed lines: ${spans.join(', ')}\n` : `Changed lines: (full file — no hunk data)\n`) +
                `Documented: NO — replace this line with your findings for the lines above.\n`;
            try { fs.writeFileSync(entryPath, header + block, 'utf-8'); seeded++; } catch { /* ignore */ }
        }

        // Deletions get a tombstone rather than a silent disappearance, so the next run can
        // see that a file was removed on purpose instead of treating it as never-documented.
        for (const rel of inc?.deleted || []) {
            const entryPath = path.join(ledgerDir, `${rel}.md`);
            try { fs.mkdirSync(path.dirname(entryPath), { recursive: true }); } catch { /* ignore */ }
            try {
                fs.writeFileSync(
                    entryPath,
                    `# ${rel}\n\nUnit: ${unitName}\nStatus: DELETED @ ${head.slice(0, 7)}\nRecorded: ${stamp}\n\n` +
                    `This file was removed from the repo. Resolve any findings that pointed at it.\n`,
                    'utf-8',
                );
                seeded++;
            } catch { /* ignore */ }
        }

        // A manifest of exactly what this pass was asked to cover — the "what I must track"
        // list, written by US before the agent starts, so completeness can be checked
        // against something we authored rather than something we hoped the agent wrote.
        try {
            fs.writeFileSync(
                path.join(outDir, 'SCAN-MANIFEST.md'),
                `# Scan manifest — ${unitName}\n\n` +
                `Mode: ${inc ? 'INCREMENTAL' : 'FULL'}\n` +
                `Baseline: ${baseline || '(none — first run)'}\n` +
                `Head: ${head || '(not a git repo)'}\n` +
                `Generated: ${stamp}\n\n` +
                `## Files to document (${files.length})\n` +
                (files.length
                    ? files.map((f) => {
                        const spans = inc?.ranges.get(f) || [];
                        return `- [ ] ${f}${spans.length ? ` — ${spans.join(', ')}` : ''}`;
                    }).join('\n')
                    : '- (none)') +
                `\n\n## Deleted (${inc?.deleted.length || 0})\n` +
                ((inc?.deleted.length ? inc.deleted.map((f) => `- ${f}`).join('\n') : '- (none)')) +
                `\n\nEvery box above must be ticked in this file before writing UNIT-COMPLETE.md.\n`,
                'utf-8',
            );
        } catch { /* ignore */ }

        return seeded;
    }

    /**
     * The stylesheet privilege check, done in code instead of asked for in the prompt.
     *
     * The MAP prompt spends ~25 lines on this one check — the rule itself, then six "do NOT"
     * clauses fighting the model's urge to turn it into a CSS audit (don't read stylesheets,
     * don't cross-reference classes, don't report unused rules, don't investigate individual
     * display:none). All of that exists because the instruction is a request, not a
     * guarantee: the model could skip the check, or blow the budget doing far more than it.
     *
     * The check is a single regex over files we can already enumerate, so code does it
     * exactly once, in milliseconds, for zero tokens, with a result that cannot vary. The
     * prompt then carries a stated FACT ("stylesheets were checked; here is the result")
     * rather than a task, and the AI never opens a stylesheet at all.
     *
     * Looks for a selector whose NAME signals privilege that is hidden purely in CSS — the
     * real finding being "permission enforced client-side only", which is a P0 if the
     * matching API has no server guard.
     */
    private scanStylesheetPrivilege(unitPath: string, onlyFiles?: string[]): { checked: number; hits: string[] } {
        const PRIVILEGE = /\b(admin|role|permission|superuser|staff|owner|moderator|internal|debug)\b/i;
        const HIDDEN = /(display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?![.\d]))/i;
        const SHEET = /\.(css|scss|sass|less)$/i;
        const skip = new Set(['node_modules', 'dist', 'build', '.git', 'coverage', '.next', '.nuxt', 'scan-results']);

        const files: string[] = [];
        if (onlyFiles) {
            for (const f of onlyFiles) if (SHEET.test(f)) files.push(path.resolve(unitPath, f));
        } else {
            const walk = (dir: string, depth = 0) => {
                if (depth > 8) return;
                let entries: fs.Dirent[];
                try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
                for (const e of entries) {
                    if (e.name.startsWith('.') || skip.has(e.name)) continue;
                    const p = path.join(dir, e.name);
                    if (e.isDirectory()) walk(p, depth + 1);
                    else if (SHEET.test(e.name)) files.push(p);
                }
            };
            walk(unitPath);
        }

        const hits: string[] = [];
        for (const f of files) {
            let css = '';
            try { css = fs.readFileSync(f, 'utf-8'); } catch { continue; }
            // Split into rule blocks so a privilege NAME only counts when the hiding
            // declaration is in that same block — not merely elsewhere in the file.
            for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
                const selector = m[1].trim().split(/\r?\n/).pop()?.trim() || '';
                if (!PRIVILEGE.test(selector) || !HIDDEN.test(m[2])) continue;
                const line = css.slice(0, m.index ?? 0).split(/\r?\n/).length;
                const rel = path.relative(unitPath, f).replace(/\\/g, '/') || path.basename(f);
                hits.push(`${rel}:${line} — ${selector.replace(/\s+/g, ' ').slice(0, 120)}`);
            }
        }
        return { checked: files.length, hits };
    }

    /**
     * Every per-unit documentation directory that actually EXISTS on disk, as absolute
     * forward-slashed paths.
     *
     * The per-unit-homes refactor moved a unit's docs from
     * `<root>/scan-results/full-validation/services/<unit>/` to
     * `<service>/scan-results/full-validation/services/<unit>/`, but only the MAP prompt was
     * updated (it receives {{OUTPUT_DIR}} per unit). REDUCE and IMPACT are still handed
     * {{SCAN_ROOT}} and told to read `{{SCAN_ROOT}}/services/<unit>/file-ledger/` — which in
     * a multi-service repo now holds empty directories. The impact pass therefore lost its
     * single best input (the reverse-dependency evidence) and silently degraded into a plain
     * code grep. This enumerates where the docs really are so both prompts can be told.
     */
    private existingUnitDocDirs(root: string, scanRoot: string): string[] {
        const seen = new Set<string>();
        const out: string[] = [];
        // The prompt introduces this list as "the REAL ledger directories on disk", so it
        // must contain only directories that (a) the user has not excluded and (b) actually
        // hold documentation. Listing empty folders and vendored units the user excluded
        // sends the impact agent hunting through nothing — it was handed 13 empty dirs and
        // 4 excluded ones on this very repo.
        const excluded = this.scanExcludes(root);
        const collect = (servicesDir: string) => {
            let entries: fs.Dirent[];
            try { entries = fs.readdirSync(servicesDir, { withFileTypes: true }); } catch { return; }
            for (const e of entries) {
                if (!e.isDirectory()) continue;
                if (excluded.has(e.name)) continue;
                const p = path.join(servicesDir, e.name);
                // A unit dir either holds the ledger itself, or nests further (layers).
                if (fs.existsSync(path.join(p, 'file-ledger'))) {
                    if (!this.unitHasLedgerEvidence(p)) continue;   // present but empty
                    const abs = p.replace(/\\/g, '/');
                    if (!seen.has(abs)) { seen.add(abs); out.push(abs); }
                } else {
                    collect(p);
                }
            }
        };
        collect(path.join(scanRoot, 'services'));
        for (const svc of this.enumerateScanUnits(root)) {
            collect(path.join(svc.path, 'scan-results', 'full-validation', 'services'));
        }
        return out;
    }

    /**
     * Ledger entries still carrying the seeded "Documented: NO" marker — i.e. the files the
     * agent has NOT yet documented. Because we seeded the ledger ourselves, this is an exact
     * to-do list, which lets a pass that died without a checkpoint be resumed precisely
     * instead of restarted from zero.
     */
    private unfilledLedgerPaths(outDir: string): string[] {
        const ledgerDir = path.join(outDir, 'file-ledger');
        const out: string[] = [];
        const walk = (dir: string) => {
            let entries: fs.Dirent[];
            try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
            for (const e of entries) {
                const p = path.join(dir, e.name);
                if (e.isDirectory()) { walk(p); continue; }
                if (!e.name.endsWith('.md')) continue;
                let body = '';
                try { body = fs.readFileSync(p, 'utf-8'); } catch { continue; }
                if (/Documented:\s*NO/i.test(body) && !/Status:\s*DELETED/i.test(body)) {
                    out.push(path.relative(ledgerDir, p).replace(/\\/g, '/').replace(/\.md$/, ''));
                }
            }
        };
        walk(ledgerDir);
        return out;
    }

    /**
     * Does this unit have real documentation on disk? Used as the gate before the baseline
     * may advance. An empty `file-ledger/` means nothing was ever documented, so treating
     * the commit as validated would mark every changed file validated forever.
     * Seeded-but-unfilled stubs do NOT count — we look for entries the agent actually filled.
     */
    /**
     * Is this unit documented ENOUGH to advance its baseline?
     *
     * unitHasLedgerEvidence answers "did the agent write anything at all", which is the right
     * question for "should we keep this work / can we resume". It is the WRONG question for
     * advancing a baseline: a unit that seeded 500 stubs and filled 1 passed that check,
     * moved its baseline past all 500 files, and the other 499 were marked validated forever
     * because no future diff would ever mention them again.
     *
     * This requires most of the ledger to be filled in. The threshold is not 100% because a
     * pass may legitimately leave a few entries for the next run (that is what REMAINING.md
     * is for) — but it must be high enough that a near-empty unit cannot claim completion.
     */
    private unitIsSufficientlyDocumented(outDir: string): { ok: boolean; filled: number; total: number } {
        const todo = this.unfilledLedgerPaths(outDir).length;
        let total = 0;
        const walk = (dir: string) => {
            let entries: fs.Dirent[];
            try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
            for (const e of entries) {
                const p = path.join(dir, e.name);
                if (e.isDirectory()) { walk(p); continue; }
                if (e.name.endsWith('.md')) total++;
            }
        };
        walk(path.join(outDir, 'file-ledger'));
        const filled = Math.max(0, total - todo);
        // Nothing to document. This is a legitimate state — a layer whose files were all
        // deleted, or whose only direct files are non-code. Treating it as "not documented"
        // blocked its baseline forever and re-queued it on every run while reporting the
        // nonsense "only 0/0 entries documented". There is no work outstanding, so it passes.
        if (total === 0) return { ok: true, filled: 0, total: 0 };
        return { ok: filled / total >= LEDGER_COMPLETE_RATIO, filled, total };
    }

    private unitHasLedgerEvidence(outDir: string): boolean {
        const ledgerDir = path.join(outDir, 'file-ledger');
        const walk = (dir: string): boolean => {
            let entries: fs.Dirent[];
            try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
            for (const e of entries) {
                const p = path.join(dir, e.name);
                if (e.isDirectory()) { if (walk(p)) return true; continue; }
                if (!e.name.endsWith('.md')) continue;
                let body = '';
                try { body = fs.readFileSync(p, 'utf-8'); } catch { continue; }
                // A stub we seeded still says "Documented: NO". Anything else means the
                // agent wrote into it.
                if (!/Documented:\s*NO/i.test(body) || /Status:\s*DELETED/i.test(body)) return true;
            }
            return false;
        };
        return walk(ledgerDir);
    }

    /** Read the persisted validation baseline (last validated commit). */
    private readScanState(scanRoot: string): { commit?: string; timestamp?: string; pendingUnits?: string[] } {
        try { return JSON.parse(fs.readFileSync(path.join(scanRoot, '.validation-state.json'), 'utf-8')); } catch { return {}; }
    }

    /** Persist the validated commit as the new baseline for the next incremental run. */
    private writeScanState(scanRoot: string, state: { commit?: string; timestamp?: string; pendingUnits?: string[] }): void {
        try { fs.writeFileSync(path.join(scanRoot, '.validation-state.json'), JSON.stringify(state, null, 2), 'utf-8'); } catch { /* ignore */ }
    }

    // ── Validation wallet (deep-scan billing, dollar-denominated) ──

    /** Authenticated fetch against /api/v1/validation-wallet. Returns parsed JSON or null. */
    private async walletFetch(pathSuffix: string, init?: { method?: string; body?: string }): Promise<any | null> {
        if (!this.authManager) return null;
        try {
            const token = await this.authManager.ensureValidToken();
            if (!token) return null;
            let apiUrl = vscode.workspace.getConfiguration('aiValidator').get('apiUrl') as string || 'https://api.villacode.site';
            apiUrl = apiUrl.replace(/\/$/, '');
            const resp = await fetch(`${apiUrl}/api/v1/validation-wallet${pathSuffix}`, {
                method: init?.method || 'GET',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                body: init?.body
            });
            return await resp.json().catch(() => null);
        } catch {
            return null;
        }
    }

    /** Current validation-wallet balance (display dollars), or null if unreachable. */
    private async getValidationBalance(): Promise<{ displayBalanceUsd: number; hasBalance: boolean } | null> {
        const json = await this.walletFetch('');
        if (!json?.success) return null;
        const bal = { displayBalanceUsd: Number(json.data?.displayBalanceUsd) || 0, hasBalance: !!json.data?.hasBalance };
        // Keep the chat status line's live $ display in sync.
        this.chatWalletBalance = bal.displayBalanceUsd;
        this.postChatStatus();
        return bal;
    }

    /** Deduct the REAL OpenRouter dollars a scan run spent (markup applied server-side). */
    private async deductValidationSpend(realUsd: number): Promise<{ displayBalanceUsd: number; exhausted: boolean } | null> {
        if (!(realUsd > 0)) return null;
        const json = await this.walletFetch('/deduct', { method: 'POST', body: JSON.stringify({ realUsd }) });
        if (!json?.success) return null;
        return { displayBalanceUsd: Number(json.data?.displayBalanceUsd) || 0, exhausted: !!json.data?.exhausted };
    }

    /**
     * Prompt for a custom top-up ($2–$8), open the PesaPal page, then poll until the
     * payment confirms. Returns true once the wallet has a positive balance.
     */
    /** Show the in-panel payment form (an overlay in the webview) with the current balance. */
    private postShowValidationPay(balanceUsd: number): void {
        this.view?.webview.postMessage({ command: 'chatShowPay', balanceUsd });
    }

    /** /topup command: fetch balance, then open the payment form. */
    private async openValidationPayForm(): Promise<void> {
        const bal = await this.getValidationBalance();
        this.postShowValidationPay(bal ? bal.displayBalanceUsd : 0);
    }

    /**
     * Form-driven top-up. Called when the webview payment form is submitted with an
     * amount ($2–$8). Runs the PesaPal top-up + poll, streaming status back into the
     * form; on success it closes the form and auto-starts the validation.
     */
    private async handleValidationTopUp(amount: number): Promise<void> {
        const status = (text: string, opts?: { done?: boolean; reenable?: boolean }) =>
            this.view?.webview.postMessage({ command: 'chatPayStatus', text, ...(opts || {}) });

        if (!(Number.isFinite(amount) && amount >= 2 && amount <= 8)) {
            status('Enter an amount between $2 and $8.', { reenable: true });
            return;
        }
        const funded = await this.runValidationTopUp(amount, status);
        if (funded) {
            status('✓ Payment confirmed — starting validation.', { done: true });
            // Re-run: the gate now passes and the scan proceeds.
            this.chatRunFullValidation().catch(() => {});
        } else {
            status('', { reenable: true });
        }
    }

    /**
     * Start a top-up ($2–$8), open the PesaPal page, and poll until the payment
     * confirms. Reports progress via `status`. Returns true once the wallet is funded.
     */
    private async runValidationTopUp(amount: number, status: (t: string, o?: { done?: boolean; reenable?: boolean }) => void): Promise<boolean> {
        status('Starting payment…');
        const init = await this.walletFetch('/topup', { method: 'POST', body: JSON.stringify({ amount }) });
        const paymentUrl = init?.data?.paymentUrl;
        const orderTrackingId = init?.data?.orderTrackingId;
        if (!init?.success || !paymentUrl || !orderTrackingId) {
            status(`✖ Could not start payment${init?.error?.message ? `: ${init.error.message}` : ''}.`, { reenable: true });
            return false;
        }

        await vscode.env.openExternal(vscode.Uri.parse(paymentUrl));
        status('↗ Opened the payment page in your browser. Finish paying there — confirming automatically…');

        // Poll verify for up to ~3 minutes.
        for (let i = 0; i < 36; i++) {
            await new Promise((r) => setTimeout(r, 5000));
            const v = await this.walletFetch(`/topup/verify/${encodeURIComponent(orderTrackingId)}`);
            // The verify response carries the updated balance — reflect it live.
            if (v?.data?.displayBalanceUsd != null) {
                this.chatWalletBalance = Number(v.data.displayBalanceUsd) || 0;
                this.postChatStatus();
            }
            const s = String(v?.data?.status || '').toUpperCase();
            if (v?.data?.hasBalance) return true;
            if (s === 'FAILED' || s === 'INVALID' || s === 'REVERSED') {
                status('✖ Payment failed or was cancelled.', { reenable: true });
                return false;
            }
            status(`Waiting for payment confirmation… (${(i + 1) * 5}s)`);
        }
        status('⌛ Not confirmed yet. If you paid, close this and run /validate-full again.', { reenable: true });
        return false;
    }

    /**
     * Split the repo into scan units — one per LEAF service, so no unit can hide
     * behind another's "complete". Handles three layouts:
     *  - root-level container: services|apps|packages/* → one unit each
     *  - a top-level dir that itself holds a container (e.g. backend/services/* →
     *    one unit PER microservice — this is what a false "backend COMPLETE" masked)
     *  - a plain top-level source dir (e.g. frontend) → one unit
     * Empty/non-source dirs (e.g. an "another" folder with no code) are dropped so
     * junk never becomes a unit; scan-output dirs are excluded by name.
     */
    /**
     * Directory names this workspace must never deep-scan, beyond the built-in build/output
     * list. Sources, in order: the `aiValidator.scanExclude` setting, then a
     * `.validationignore` file at the repo root (one name or glob-ish prefix per line,
     * `#` comments allowed).
     *
     * Why this exists: the built-in skip list only knows about GENERATED output
     * (node_modules, dist, vendor). It has no way to recognise VENDORED SOURCE — a
     * third-party repo checked into yours. In this very workspace that meant `cline-main`
     * (a complete copy of the Cline monorepo, 1225 source files), `deepseek_v4_source_code`,
     * `benchmark-test-files` and `test-full-repo` were each enumerated as units and
     * deep-scanned at full cost, documenting code the user does not own and cannot fix.
     */
    private scanExcludes(root: string): Set<string> {
        const out = new Set<string>();
        const add = (v: string) => {
            const name = v.trim().replace(/^[./]+|[/\\]+$/g, '');
            if (!name || name.startsWith('#')) return;
            // Entries are matched against a single DIRECTORY NAME, never a path. A user who
            // writes `apps/vendored` would otherwise get silence (no directory is ever named
            // "apps/vendored"), while shortening it to `apps` would remove the whole
            // container and leave zero scan units. Take the last segment so a path-shaped
            // entry excludes the thing the user actually named.
            const last = name.split(/[/\\]/).filter(Boolean).pop();
            if (last) out.add(last);
        };
        const configured = vscode.workspace.getConfiguration('aiValidator').get<string[]>('scanExclude');
        if (Array.isArray(configured)) for (const v of configured) add(String(v));
        try {
            const txt = fs.readFileSync(path.join(root, '.validationignore'), 'utf-8');
            for (const line of txt.split(/\r?\n/)) add(line);
        } catch { /* no ignore file — fine */ }
        return out;
    }

    /** Services of this workspace, found by dependency manifest (see serviceDiscovery.ts). */
    private enumerateScanUnits(root: string): ScanService[] {
        return discoverServices(root, { skip: this.scanExcludes(root) }).services;
    }

    /**
     * Did this layer ever finish? Its own UNIT-COMPLETE.md, or a ledger the agent actually
     * filled in to the completion ratio. `unitIsSufficientlyDocumented` alone is not enough:
     * it passes an EMPTY ledger (nothing to do), which would count a never-run layer as done.
     */
    private unitWasCompleted(outDir: string): boolean {
        if (fs.existsSync(path.join(outDir, 'UNIT-COMPLETE.md'))) return true;
        return this.unitHasLedgerEvidence(outDir) && this.unitIsSufficientlyDocumented(outDir).ok;
    }

    /** The commit a layer's ledger was last seeded at (SCAN-MANIFEST.md "Head:"), if any. */
    private ledgerSeededAt(outDir: string): string | undefined {
        try {
            const m = /^Head:\s*([0-9a-f]{7,40})\s*$/im.exec(fs.readFileSync(path.join(outDir, 'SCAN-MANIFEST.md'), 'utf-8'));
            return m ? m[1] : undefined;
        } catch { return undefined; }
    }

    /**
     * Is this file's ledger entry REAL documentation? Not missing, not a "PENDING" stub left
     * by an older build, not an entry still carrying a "Documented: NO" changed-lines block,
     * and not the history placeholder a model once copied back into a file instead of its
     * findings ("[2719 chars — already applied to …]").
     */
    private ledgerEntryFilled(outDir: string, rel: string): boolean {
        let body = '';
        try { body = fs.readFileSync(path.join(outDir, 'file-ledger', `${rel}.md`), 'utf-8'); } catch { return false; }
        if (/Status:\s*DELETED/i.test(body)) return false;
        if (/Documented:\s*NO/i.test(body) || /Status:\s*PENDING/i.test(body)) return false;
        if (isWritePlaceholder(body)) return false;
        return body.replace(/\s+/g, ' ').trim().length >= 80;
    }

    /**
     * Move docs written under the old folder-as-service layout
     * (`<service>/app/scan-results/full-validation/services/app/…`) to the service's own home
     * (`<home>/services/<service>/app/…`). Never overwrites: a unit whose target already
     * exists stays where it is. The stray home's baseline is carried over only when the real
     * home has none (the earliest one, so the next diff covers at least everything since).
     * Per-layer completion is still checked on its own (unitWasCompleted), so carrying a
     * baseline cannot mark an unfinished layer validated.
     */
    private adoptMisplacedScanDocs(
        services: ScanService[],
        homeOf: (s: ScanService) => string,
        boundaries: string[],
        skip: Set<string>,
        root: string,
    ): void {
        let moved = 0;
        const homes: string[] = [];
        for (const s of services) {
            const home = homeOf(s);
            const plan = planMisplacedDocMoves(s, home, { skip, boundaries });
            if (!plan.strayHomes.length) continue;
            let movedHere = 0;
            for (const m of plan.moves) {
                try {
                    fs.mkdirSync(path.dirname(m.to), { recursive: true });
                    fs.renameSync(m.from, m.to);
                    movedHere++;
                } catch { /* locked or cross-device — leave it; the layer simply re-runs */ }
            }
            if (!this.readScanState(home).commit) {
                const carried = plan.strayHomes
                    .map((h) => this.readScanState(h))
                    .filter((st) => st.commit)
                    .sort((a, b) => String(a.timestamp || '').localeCompare(String(b.timestamp || '')))[0];
                if (carried && movedHere) {
                    try { fs.mkdirSync(home, { recursive: true }); } catch { /* ignore */ }
                    this.writeScanState(home, { commit: carried.commit, timestamp: carried.timestamp });
                }
            }
            // Tidy what is now empty. Anything else left there (a stray note, a unit whose
            // target already existed) stays put — it is the user's to look at.
            for (const h of plan.strayHomes) {
                const svcDir = path.join(h, 'services');
                this.removeEmptyDirs(svcDir);
                if (!fs.existsSync(svcDir)) {
                    try { fs.rmSync(path.join(h, '.validation-state.json'), { force: true }); } catch { /* ignore */ }
                    this.removeEmptyDirs(h);
                    this.removeEmptyDirs(path.dirname(h));   // …/scan-results
                }
            }
            if (movedHere) { moved += movedHere; homes.push(path.relative(root, home).replace(/\\/g, '/') || '.'); }
        }
        if (moved) {
            this.postChat({
                command: 'chatNote',
                text: `↪ Moved ${moved} layer doc folder(s) that an earlier build wrote inside source folders into their service's home: ${homes.join(', ')}. Work already done there is kept.`,
            });
        }
    }

    /** Remove `dir` and its subdirectories if they contain no files. Returns true if removed. */
    private removeEmptyDirs(dir: string): boolean {
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
        let empty = true;
        for (const e of entries) {
            if (e.isDirectory() && this.removeEmptyDirs(path.join(dir, e.name))) continue;
            empty = false;
        }
        if (!empty) return false;
        try { fs.rmdirSync(dir); return true; } catch { return false; }
    }

    /** Run worker(item) over all items, at most `limit` in flight. Never rejects. */
    private async runScanPool<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
        const out: R[] = new Array(items.length);
        let next = 0;
        const runners = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
            while (next < items.length && !this.scanCancelled) {
                const i = next++;
                try { out[i] = await worker(items[i], i); }
                catch (err: any) { out[i] = undefined as unknown as R; }
            }
        });
        await Promise.all(runners);
        return out;
    }

    /**
     * Run ONE Cline pass to completion for a scan (MAP unit, REDUCE, or /guard impact).
     * Pool-safe: tracked in scanChildren (not the single chatChild). Large scan prompts
     * are always passed via a temp file (same trick as streamChatCline).
     *
     * ALWAYS runs --json and ALWAYS streams the engine's narration into the chat
     * (chatStreamStart/Token/End), rendered from the JSON events by renderScanEvent.
     * Cost is extracted from the same stdout, so live output and wallet metering are no
     * longer mutually exclusive — the old plain-mode "verbose" path traded one for the
     * other and in fact showed nothing, because plain mode narrates on stderr.
     */
    /**
     * Parse the `===== FLAW DELTA =====` block an incremental MAP pass is required to emit.
     * It tells us whether ANY synthesis work is needed: with no new findings, no resolved
     * findings and no touched API/auth surfaces there is literally nothing to merge, so the
     * whole REDUCE phase can be skipped instead of re-reading the world to conclude the same.
     *
     * Fails OPEN: if the block is missing or unparseable we assume there IS something to
     * merge. Losing a finding from the register is far worse than one unnecessary pass.
     */
    private parseFlawDelta(text: string): { hasNew: boolean; hasResolved: boolean; surfaces: boolean; parsed: boolean; block: string } {
        // Scanned line by line rather than with one big regex: a lazy `[\s\S]*?` with an
        // end-of-line lookahead backtracks to the key line and silently returns an empty
        // value for multi-line lists — i.e. it reports "no findings" when findings exist,
        // which would drop them from the register.
        const FAIL_OPEN = { hasNew: true, hasResolved: true, surfaces: true, parsed: false, block: '' };
        const lines = String(text || '').split(/\r?\n/);
        const start = lines.findIndex((l) => /FLAW\s*DELTA/i.test(l));
        if (start < 0) return FAIL_OPEN;

        const vals: Record<string, string> = {};
        let key: string | null = null;
        for (let i = start + 1; i < lines.length; i++) {
            const line = lines[i];
            if (/^\s*`{3,}\s*$/.test(line)) continue;   // ignore markdown code fences
            if (/^\s*={3,}\s*$/.test(line)) break;      // a following ===== section ends the block
            const m = /^\s*(NEW|RESOLVED|SURFACES)\s*:\s*(.*)$/i.exec(line);
            if (m) { key = m[1].toUpperCase(); vals[key] = (m[2] || '').trim(); continue; }
            if (key && line.trim()) vals[key] = (vals[key] ? vals[key] + '\n' : '') + line.trim();
        }
        if (vals.NEW === undefined && vals.RESOLVED === undefined) return FAIL_OPEN;

        const filled = (v: string | undefined) => !!v && !/^none$/i.test(v.trim());
        return {
            hasNew: filled(vals.NEW),
            hasResolved: filled(vals.RESOLVED),
            surfaces: /changed/i.test(vals.SURFACES || ''),
            parsed: true,
            block: ['NEW', 'RESOLVED', 'SURFACES']
                .filter((k) => vals[k] !== undefined)
                .map((k) => `${k}: ${vals[k]}`)
                .join('\n')
        };
    }

    /**
     * Write a PreToolUse hook that REFUSES the commands a validator must never run, and
     * return its directory for `--hooks-dir`.
     *
     * Why this is code and not prompt text: the MAP prompt carries a 15-line "FORBIDDEN"
     * table (npm/jest/tsc/rm/git-write/curl/…) that merely *asks* the model not to run
     * them. Scans spawn with `--yolo`, which auto-approves every command — so a model that
     * ignores that table can `npm install`, start a dev server that never exits, or
     * `git reset --hard` the repo being documented. A request is not an enforcement
     * mechanism. This hook is: Cline runs it before each tool call, and `{"cancel":true}`
     * blocks the call outright, whatever the model intended.
     *
     * Returns null if the hook could not be written (then the run proceeds as before —
     * degraded to prompt-only, never blocked by our own safety net failing).
     */
    private ensureScanGuardHooks(): string | null {
        try {
            const dir = path.join(os.tmpdir(), 'villa-scan-guard');
            fs.mkdirSync(dir, { recursive: true });
            // Cline resolves a hook by exact filename (PreToolUse) and runs it via the
            // shell, so a Node shebang keeps this portable across Windows/macOS/Linux
            // without depending on bash or jq being present.
            // Reads both engine generations' payloads — see scanGuardHookScript. Written in
            // both layouts: <dir>/PreToolUse for 2.x (--hooks-dir) and
            // <dir>/hooks/PreToolUse for 3.x (--config) — see buildScanEngineArgs.
            const script = scanGuardHookScript();
            fs.mkdirSync(path.join(dir, V3_HOOKS_SUBDIR), { recursive: true });
            for (const file of [path.join(dir, 'PreToolUse'), path.join(dir, V3_HOOKS_SUBDIR, 'PreToolUse')]) {
                fs.writeFileSync(file, script, 'utf-8');
                // POSIX needs the executable bit; on Windows chmod is a no-op and is ignored.
                try { fs.chmodSync(file, 0o755); } catch { /* ignore */ }
            }
            return dir;
        } catch {
            return null;
        }
    }

    /**
     * Run one scan pass (guard impact, a validate-full MAP unit, or REDUCE) with Villa's own
     * agent: it lists, reads and searches the repository and writes its docs itself. Writes are
     * confined to scan-results/ — a scan can never touch source files. Same result shape the
     * old engine path returned, so every caller works unchanged.
     */
    private async runClineHeadless(prompt: string, cwd: string, label?: string, opts?: { preload?: string[] }): Promise<{ ok: boolean; text: string; error: string; costUsd: number; errorKind?: 'quota' | 'throttle' | 'other' }> {
        const model = await this.agentModelFor('scan');
        if ('error' in model) return { ok: false, text: '', error: model.error, costUsd: 0 };

        // Only ONE concurrent pass may stream — interleaved streams render as nonsense.
        const streaming = !this.scanStreamBusy;
        if (streaming) {
            this.scanStreamBusy = true;
            this.postChat({ command: 'chatStreamStart' });
            if (label) this.postChat({ command: 'chatNote', text: `  ▸ ${label} — live` });
        } else if (label) {
            this.postChat({ command: 'chatNote', text: `  ▸ ${label} — running` });
        }
        if (scanVerboseStreaming()) {
            let host = model.baseUrl;
            try { host = new URL(model.baseUrl).host; } catch { /* keep raw */ }
            this.postChat({ command: 'chatNote', text: `  ⚙ agent: ${model.model} @ ${host} · prompt ${prompt.length} chars` });
        }

        const ctrl = new AbortController();
        this.agentControllers.add(ctrl);
        let timedOut = false;
        const hardTimer = setTimeout(() => { timedOut = true; ctrl.abort(); }, SCAN_MAX_PASS_MS);
        const docsSystem = this.findChatDocsSystem(cwd);
        const verbose = scanVerboseStreaming();
        try {
            const res = await runAgent({
                model,
                task: prompt,
                instructions:
                    'You are running a validation scan. Read the repository with list_files, read_file and ' +
                    'search_files, and write every output document with write_file under scan-results/ ' +
                    '(exactly the paths the task names). Source files are read-only. ' +
                    (docsSystem ? `Villa's rule and template files are readable at ${docsSystem.replace(/\\/g, '/')} (use that absolute path). ` : ''),
                policy: {
                    root: cwd,
                    canWrite: (rel) => /(^|\/)scan-results\//.test(rel),
                    writeDeniedHint: 'This is a validation scan: write only under scan-results/. Source files are read-only.',
                    readRoots: docsSystem ? [docsSystem] : [],
                },
                allowTextAnswer: false,
                maxTurns: 160,
                signal: ctrl.signal,
                reasoning: agentReasoning('scan'),
                preload: opts?.preload,
                onEvent: (e) => {
                    if (!streaming) return;
                    let token = '';
                    if (e.type === 'tool') token = `▸ ${e.summary}${e.ok ? '' : ' ✖'}\n`;
                    else if (e.type === 'text' && verbose) token = `${e.text.trim()}\n`;
                    else if (e.type === 'note') token = `  · ${e.text}\n`;
                    if (token) this.postChat({ command: 'chatStreamToken', token: scrubBrand(token) });
                },
            });
            const error = timedOut
                ? `pass exceeded ${Math.round(SCAN_MAX_PASS_MS / 60000)} min — stopped (work already written is kept)`
                : res.error;
            return { ok: res.ok && !timedOut, text: res.transcript, error, costUsd: res.costUsd, errorKind: res.errorKind };
        } catch (err: any) {
            return { ok: false, text: '', error: String(err?.message || err), costUsd: 0 };
        } finally {
            clearTimeout(hardTimer);
            this.agentControllers.delete(ctrl);
            if (streaming) {
                this.scanStreamBusy = false;
                this.postChat({ command: 'chatStreamEnd' });
            }
        }
    }

    /** Endpoint, key and model for the agent — see ../agent/agentModel for the order. */
    private async agentModelFor(kind: 'scan' | 'chat'): Promise<AgentModel | { error: string }> {
        const cfg = vscode.workspace.getConfiguration('aiValidator');
        // Signed-in users ALWAYS go through the Villa server's OpenAI-compatible proxy, with their
        // session token as the key. The server uses the user's own BYOK key (stored encrypted at
        // /byok time) or, without one, the platform key billed to their credits. The extension's
        // local copy of the key is not trusted for this: the dashboard sync used to overwrite it
        // with the server's MASKED form ("...9c10"), which broke every call with a 401.
        // Direct mode (local key straight to the provider) remains for signed-out use, an
        // explicit aiValidator.agentBaseUrl, or the VILLA_AGENT_API_KEY dev override.
        const ownKey = secretsManager.getByokApiKey();
        const direct = !!process.env.VILLA_AGENT_API_KEY || !!(cfg.get<string>('agentBaseUrl') || '').trim();
        if (!direct && this.authManager) {
            const token = await this.authManager.ensureValidToken().catch(() => null);
            if (token) {
                const apiUrl = (cfg.get<string>('apiUrl') || 'https://extention-4ky7.onrender.com').replace(/\/+$/, '');
                const auth = this.authManager;
                return {
                    baseUrl: `${apiUrl}/api/v1/agent/v1`, apiKey: token, model: 'villa-platform',
                    // Session tokens last 30 min; a scan pass can run longer. Re-read per request.
                    getApiKey: async (force) => (force ? await auth.refreshAccessToken() : null) || await auth.ensureValidToken(),
                };
            }
        }
        // chatModel ships with an OpenRouter-only default; honour it only when the user set it.
        const chat = cfg.inspect<string>('chatModel');
        const chatExplicit = String(chat?.workspaceFolderValue ?? chat?.workspaceValue ?? chat?.globalValue ?? '');
        return resolveAgentModel({
            kind,
            byokKey: isMaskedKey(ownKey) ? '' : ownKey,
            provider: cfg.get<string>('provider') || '',
            agentBaseUrl: cfg.get<string>('agentBaseUrl') || (cfg.get<string>('provider') === 'custom' ? cfg.get<string>('byokBaseUrl') || '' : ''),
            scanModel: cfg.get<string>('scanModel') || '',
            chatModel: chatExplicit,
            model: cfg.get<string>('model') || '',
            env: process.env,
        });
    }

    /**
     * Sum the REAL OpenRouter dollars a scan run spent, from Cline's --json event
     * stream. Each API request surfaces as an 'api_req_started' event whose payload
     * carries the provider `cost`; dedupe by event timestamp so an updated event for
     * the same request isn't counted twice.
     */
    /**
     * Turn ONE `--json` event line from the engine into the human sentence to show in chat,
     * or '' for events the user should not see.
     *
     * Why this exists: the engine's narration ("I'll start by analyzing…", "read 1 file:
     * package.json") is REAL output we were throwing away. In plain mode it goes to stderr,
     * which the scan path discards — which is why verbose mode showed a spinner and nothing
     * else. In `--json` mode all of it arrives on stdout as structured events, alongside the
     * `api_req_started` events that carry cost. So we parse stdout once: the user sees the
     * narration, and billing keeps working. No more plain/JSON tradeoff.
     *
     * Deliberately hidden: `api_req_started` (its text is the ENTIRE prompt — thousands of
     * chars of system instructions and environment dumps, which is what made raw output
     * unreadable) and internal bookkeeping events.
     */
    private renderScanEvent(line: string): string {
        // Both engine generations' --json dialects — see ../chat/engineOutput.
        return renderEngineEvent(line);
    }

    /**
     * Feed a raw stdout chunk through the event renderer, keeping any partial trailing line
     * in `carry` for the next chunk. Returns the text to stream into chat.
     * Streaming arrives split at arbitrary byte boundaries, so a half-received JSON line
     * must never be parsed (or dropped) — it is completed by the following chunk.
     */
    private renderScanChunk(chunk: string, carry: { buf: string }): string {
        carry.buf += chunk;
        const lines = carry.buf.split(/\r?\n/);
        carry.buf = lines.pop() ?? '';
        let out = '';
        for (const line of lines) out += this.renderScanEvent(line);
        return out;
    }

    private extractCostUsd(jsonStdout: string): number {
        // 3.x reports cost in run_result / usage events, 2.x in api_req_started — reading
        // only the 2.x form billed every 3.x scan at $0. See ../chat/engineOutput.
        return extractEngineCostUsd(jsonStdout);
    }

    /**
     * Deduct a scan run's REAL OpenRouter spend from the dollar validation wallet
     * (server applies the 2× markup). If the wallet is exhausted, cancel the scan.
     */
    private async meterScanCost(costUsd: number, label: string): Promise<void> {
        if (!(costUsd > 0)) return;
        const d = await this.deductValidationSpend(costUsd);
        if (!d) return;
        this.chatWalletBalance = d.displayBalanceUsd;
        this.postChatStatus();
        this.postChat({ command: 'chatNote', text: `  💵 ${label}: $${costUsd.toFixed(4)} AI used → validation balance $${d.displayBalanceUsd.toFixed(2)}` });
        if (d.exhausted) {
            this.scanCancelled = true;
            this.postChat({ command: 'chatNote', text: '💳 Validation credit exhausted — stopping scan. Top up with /topup to continue.' });
        }
    }

    /**
     * Verbose-mode content viewer: recursively find files under `dir` modified at or
     * after `sinceMs` and post their REAL content into the chat. Cline's own live-token
     * echo of a write tool call is a truncated one-line summary of the arguments
     * ("{"path":"...LRE...") — never the content — so that view alone can't answer
     * "what did it actually document". Reading the files back off disk always shows the
     * truth, regardless of how Cline chose to summarize the tool call.
     * Caps total files and per-file length so one unit can't flood the chat.
     */
    private async postWrittenFiles(dir: string, sinceMs: number, maxFiles = 40, maxCharsPerFile = 20000): Promise<void> {
        const found: string[] = [];
        const walk = (d: string) => {
            let entries: fs.Dirent[];
            try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
            for (const e of entries) {
                const full = path.join(d, e.name);
                if (e.isDirectory()) { walk(full); continue; }
                if (!e.name.endsWith('.md') && !e.name.endsWith('.json')) continue;
                try { if (fs.statSync(full).mtimeMs < sinceMs) continue; } catch { continue; }
                // Skip our own seeded-but-unfilled stubs. We write them immediately before
                // the pass starts, so they all look "written this pass" — without this the
                // verbose log opens with a wall of identical placeholders and buries the
                // actual work the agent did.
                if (e.name.endsWith('.md')) {
                    try {
                        const head = fs.readFileSync(full, 'utf-8');
                        if (/Documented:\s*NO/i.test(head)) continue;
                    } catch { /* unreadable — fall through and show it */ }
                }
                found.push(full);
            }
        };
        walk(dir);
        if (found.length === 0) return;

        found.sort((a, b) => { try { return fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs; } catch { return 0; } });
        const shown = found.slice(0, maxFiles);
        this.postChat({ command: 'chatNote', text: `  📄 ${found.length} file(s) written this pass${found.length > shown.length ? ` — showing first ${shown.length}` : ''}:` });
        for (const f of shown) {
            let content = '';
            try { content = fs.readFileSync(f, 'utf-8'); } catch { continue; }
            const rel = path.relative(dir, f).replace(/\\/g, '/');
            const truncated = content.length > maxCharsPerFile;
            const body = truncated ? `${content.slice(0, maxCharsPerFile)}\n… (truncated, ${content.length} chars total — full file is on disk at ${rel})` : content;
            this.postChat({ command: 'chatAssistantText', text: `**${rel}**\n\n${body}` });
        }
    }

    private findChatDocsSystem(root: string): string | null {
        // The docs-system framework (scan prompts + templates) ships with the EXTENSION,
        // not with the project being validated. Search the extension's own location FIRST
        // so "validate-full" works on ANY open workspace (openclaw, an HMIS, anything);
        // only fall back to the workspace for the legacy case where the framework happens
        // to live inside the repo being scanned. Scan OUTPUT still goes to the workspace.
        const starts = [this._extensionUri.fsPath, root];
        for (const start of starts) {
            let dir = start;
            for (let i = 0; i < 8; i++) {
                for (const c of [
                    path.join(dir, 'docs-system'),                          // bundled inside the extension
                    path.join(dir, 'system-validation', 'docs-system'),     // repo-root layout (dev host)
                ]) {
                    if (fs.existsSync(path.join(c, 'reverse-scan', '01-master-scan-prompt.md'))) return c;
                }
                const parent = path.dirname(dir);
                if (parent === dir) break;
                dir = parent;
            }
        }
        return null;
    }

    /**
     * Render a Panel-button review into the chat. Delegates to the same rich
     * renderer the chat-driven review uses, so issues are typed out in full
     * (title, location, explanation, suggested fix) and you can ask about them
     * before any "fix" — identical output whichever way the review was started.
     */
    private renderReviewToChat(result: ValidationResult): void {
        const issues = (result?.issues ?? []) as any[];
        const fileName = (result?.metadata?.fileName as string) || 'file';
        if (issues.length === 0) {
            this.chatLastReview = [{ fileName, issues }];
            this.postChat({ command: 'chatNote', text: '✓ Review complete — no issues found.' });
            this.postChat({ command: 'chatStreamEnd' });
            return;
        }
        this.renderMultiReviewToChat([{ fileName, issues }]);
    }

    /**
     * /fix — hand the last review's findings to the engine as a work order (act mode, it
     * edits the files). The prompt text is buildFixPrompt in ../chat/villaProtocol.
     *
     * allowHandOff:false matters: this run goes through the same chat prompt that tells
     * the engine to answer "fix" with @@VILLA:fix, so a marker honoured here would loop
     * /fix straight back into itself.
     */
    private async chatRunFix(userText: string): Promise<void> {
        void userText; // what to fix comes from the last review, not from the message
        const reviews = this.chatLastReview.filter((r) => r.issues.length > 0);
        const count = reviews.reduce((n, r) => n + r.issues.length, 0);
        if (count === 0) {
            this.postChat({ command: 'chatNote', text: 'Nothing to fix yet — review a file first ("review this file").' });
            return;
        }
        this.postChat({ command: 'chatNote', text: `⟶ Fixing ${count} issue(s) with Villa Code…` });
        // Snapshot the files before the engine edits them, so each change can be reviewed inline.
        const before = this.snapshotFiles(reviews.map((r) => r.fileName));
        await this.streamChatCline(buildFixPrompt(reviews), { allowHandOff: false });
        await this.reviewEngineEdits(before);
    }

    /** Current disk contents of these files (relative to the workspace, or absolute), by absolute path. */
    private snapshotFiles(fileNames: string[]): Map<string, string> {
        const root = this.chatWorkspaceRoot();
        const out = new Map<string, string>();
        for (const name of fileNames) {
            const abs = path.isAbsolute(name) ? name : path.join(root, name);
            try {
                out.set(abs, fs.readFileSync(abs, 'utf8'));
            } catch {
                // Not readable (moved, deleted, not a file): nothing to compare it with later.
            }
        }
        return out;
    }

    /**
     * After a /fix run: open every file the engine changed with its changes marked, Cursor-style,
     * so each one can be accepted or rejected. Files it did not touch are left alone.
     */
    private async reviewEngineEdits(before: Map<string, string>): Promise<void> {
        const inline = this.inlineDiff();
        // Also after Stop: a half-finished fix is exactly what you want to look over.
        if (!inline) return;
        const changed: vscode.Uri[] = [];
        for (const [abs, original] of before) {
            let now: string;
            try {
                now = fs.readFileSync(abs, 'utf8');
            } catch {
                continue; // deleted by the engine: there is no file to mark up
            }
            const uri = vscode.Uri.file(abs);
            if (await inline.review(uri, original, now)) changed.push(uri);
        }
        if (changed.length === 0) return;
        await vscode.window.showTextDocument(changed[0], { preview: false });
        const names = changed.map((u) => path.basename(u.fsPath)).join(', ');
        this.postChat({
            command: 'chatNote',
            text: `Review the changes in ${names}: the green lines are new. Accept or Reject each one in the editor ` +
                '(Ctrl+Alt+Y / Ctrl+Alt+N), or all at once (Ctrl+Shift+Enter / Ctrl+Shift+Backspace).',
        });
    }

    /** The file open in the editor, workspace-relative — the engine cannot see the editor. */
    private activeEditorRelPath(): string | null {
        const editor = vscode.window.activeTextEditor
            || vscode.window.visibleTextEditors.find((e) => e.document && e.document.uri.scheme === 'file');
        if (!editor || !editor.document || editor.document.uri.scheme !== 'file') return null;
        const abs = editor.document.uri.fsPath;
        return (path.relative(this.chatWorkspaceRoot(), abs) || path.basename(abs)).replace(/\\/g, '/');
    }

    /**
     * One chat turn's prompt: the master prompt, what Villa knows that the engine cannot
     * see (the open file, the last review), and the session memory — each engine run is a
     * fresh, stateless process, so Villa's own past reads/edits are replayed every time.
     * Built by buildChatPrompt in ../chat/villaProtocol.
     */
    private buildChatPrompt(latest: string): string {
        const reviewed = this.chatLastReview.filter((r) => r.issues.length > 0);
        return buildVillaChatPrompt(latest, this.chatTranscript, {
            activeFile: this.activeEditorRelPath(),
            lastReview: reviewed.length
                ? { files: reviewed.map((r) => r.fileName), issues: reviewed.reduce((n, r) => n + r.issues.length, 0) }
                : null,
            nestedRepos: findNestedRepos(this.chatWorkspaceRoot()),
            platform: process.platform,
            gitUser: this.gitUserFor(this.chatWorkspaceRoot()),
        });
    }

    /** Cached `git config user.name` per workspace root — one git call, not one per turn. */
    private gitUserCache = new Map<string, string | null>();
    private gitUserFor(root: string): string | null {
        if (!this.gitUserCache.has(root)) this.gitUserCache.set(root, readGitUser(root));
        return this.gitUserCache.get(root) ?? null;
    }

    /**
     * Parse Cline's plain stdout into a compact record of the files it READ and
     * the edits it MADE this turn. Cline prints each tool call as
     * "[tool_name] <args>" followed by an indented "⎿ <result>" line. We turn
     * that into Villa's own memory so the next turn (and "explain what you did")
     * has real detail — which files, which edits — not just the final reply.
     */
    private extractClineActions(raw: string): { read: string[]; edited: string[]; ran: string[] } {
        const read = new Set<string>();
        const edited = new Set<string>();
        const ran: string[] = [];
        if (!raw) return { read: [], edited: [], ran: [] };

        // Pull file paths out of a tool-arg blob (JSON-ish or bare paths).
        const grabPaths = (s: string): string[] => {
            const out: string[] = [];
            const re = /"path"\s*:\s*"([^"]+)"/g;
            let m: RegExpExecArray | null;
            while ((m = re.exec(s)) !== null) out.push(this.shortPath(m[1]));
            // Fallback: bare path-looking tokens with an extension.
            if (out.length === 0) {
                const bare = s.match(/[A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,6}/g);
                if (bare) for (const b of bare) out.push(this.shortPath(b));
            }
            return out;
        };

        const lines = stripAnsi(raw).split(/\r?\n/);
        for (const line of lines) {
            const m = line.match(/^\s*\[([a-z_]+)\]\s*(.*)$/i);
            if (!m) continue;
            const tool = m[1].toLowerCase();
            const argStr = m[2] || '';
            if (/read_file|read_files|list_files|view_file/.test(tool)) {
                grabPaths(argStr).forEach((p) => read.add(p));
            // `editor` / `apply_patch` are the v3 engine's edit tools; the rest are 2.x names.
            } else if (/write_to_file|replace_in_file|edit_file|edit_files|apply_diff|insert_content|create_file|^editor$|apply_patch/.test(tool)) {
                grabPaths(argStr).forEach((p) => edited.add(p));
            } else if (/run_command|run_commands|execute_command/.test(tool)) {
                const cmd = argStr.replace(/\s+/g, ' ').trim().slice(0, 80);
                if (cmd) ran.push(cmd);
            } else if (/search_codebase|search_files|grep/.test(tool)) {
                // Searches aren't reads/edits but are useful "I looked for X" memory.
                const q = argStr.replace(/\s+/g, ' ').trim().slice(0, 60);
                if (q) ran.push(`searched: ${q}`);
            }
        }
        return { read: [...read], edited: [...edited], ran: ran.slice(0, 8) };
    }

    /** Trim an absolute path to a workspace-relative, forward-slashed short form. */
    private shortPath(p: string): string {
        const root = this.chatWorkspaceRoot();
        let s = p.replace(/\\/g, '/');
        const r = root.replace(/\\/g, '/');
        if (s.toLowerCase().startsWith(r.toLowerCase())) s = s.slice(r.length).replace(/^\/+/, '');
        return s;
    }

    /** Build a one-block "(actions)" memory string from parsed Cline actions. */
    private formatActionsMemory(a: { read: string[]; edited: string[]; ran: string[] }): string {
        const parts: string[] = [];
        if (a.edited.length) parts.push(`Edited: ${a.edited.join(', ')}`);
        if (a.read.length) parts.push(`Read: ${a.read.slice(0, 12).join(', ')}`);
        if (a.ran.length) parts.push(`Ran/searched: ${a.ran.join(' | ')}`);
        return parts.join('. ');
    }

    // ───────────────────────── Chat history (saved conversations) ─────────────────────────
    // Conversations live in globalState, so they survive window reloads and follow the user
    // across workspaces. Only the turns are stored (role + text) — the same data the agent
    // already keeps for context — so restoring a chat re-renders it exactly.

    private loadSessions(): ChatSession[] {
        try {
            const raw = this.storage?.get<ChatSession[]>(CHAT_SESSIONS_KEY);
            return Array.isArray(raw) ? raw : [];
        } catch { return []; }
    }

    private async saveSessions(list: ChatSession[]): Promise<void> {
        if (!this.storage) return;
        // Newest first, and bounded so a long-running install can't grow without limit.
        const trimmed = [...list].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, CHAT_MAX_SESSIONS);
        try { await this.storage.update(CHAT_SESSIONS_KEY, trimmed); } catch { /* non-fatal */ }
    }

    /** First user line, trimmed — what the drawer shows instead of an opaque id. */
    private deriveChatTitle(turns: ChatTurn[]): string {
        const first = turns.find((t) => t.role === 'User' && t.text.trim());
        if (!first) return 'New chat';
        const one = first.text.trim().replace(/\s+/g, ' ');
        return one.length > 48 ? one.slice(0, 47) + '…' : one;
    }

    /**
     * Upsert the in-progress conversation. Called after every turn, so closing the window
     * mid-chat still leaves the conversation recoverable.
     */
    private async persistCurrentChat(): Promise<void> {
        if (!this.storage || this.chatTranscript.length === 0) return;
        const list = this.loadSessions();
        const now = Date.now();
        const existing = list.find((s) => s.id === this.chatSessionId);
        if (existing) {
            existing.turns = [...this.chatTranscript];
            existing.title = this.deriveChatTitle(existing.turns);
            existing.updatedAt = now;
        } else {
            list.push({
                id: this.chatSessionId,
                title: this.deriveChatTitle(this.chatTranscript),
                createdAt: now,
                updatedAt: now,
                turns: [...this.chatTranscript]
            });
        }
        await this.saveSessions(list);
    }

    private postChatHistory(): void {
        const list = this.loadSessions().map((s) => ({
            id: s.id,
            title: s.title,
            updatedAt: s.updatedAt,
            turns: s.turns.length,
            active: s.id === this.chatSessionId
        }));
        this.postChat({ command: 'chatHistoryList', sessions: list, enabled: !!this.storage });
    }

    /** Save what's open, then start a blank conversation. */
    private async startNewChat(): Promise<void> {
        await this.persistCurrentChat();
        this.chatTranscript = [];
        this.chatLastReview = [];
        this.chatSessionId = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        this.postChat({ command: 'chatCleared' });
        this.postChatHistory();
    }

    private async openChatSession(id: string): Promise<void> {
        const target = this.loadSessions().find((s) => s.id === id);
        if (!target) { this.postChatHistory(); return; }
        // Don't lose the conversation currently on screen.
        await this.persistCurrentChat();
        this.chatSessionId = target.id;
        this.chatTranscript = [...target.turns];
        this.chatLastReview = [];
        this.postChat({ command: 'chatRestore', title: target.title, turns: target.turns });
        this.postChatHistory();
    }

    private async deleteChatSession(id: string): Promise<void> {
        await this.saveSessions(this.loadSessions().filter((s) => s.id !== id));
        // Deleting the conversation on screen leaves it orphaned — start a fresh one so the
        // view never shows a chat that no longer exists anywhere.
        if (id === this.chatSessionId) {
            this.chatTranscript = [];
            this.chatLastReview = [];
            this.chatSessionId = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
            this.postChat({ command: 'chatCleared' });
        }
        this.postChatHistory();
    }

    private rememberChat(turn: ChatTurn): void {
        this.chatTranscript.push(turn);
        if (this.chatTranscript.length > CHAT_MAX_TURNS) this.chatTranscript = this.chatTranscript.slice(-CHAT_MAX_TURNS);
        // Save after every turn — a crash or window reload mid-conversation should never
        // lose it. Fire-and-forget: persistence must not block the chat.
        void this.persistCurrentChat();
    }

    /**
     * One chat / file-editing turn with Villa's own agent. It reads, searches, writes and
     * edits files in the workspace itself (never .git or node_modules). A @@VILLA line in its
     * reply hands the turn to Villa's real command machinery, exactly as before.
     */
    private async streamChatCline(userText: string, opts?: { allowHandOff?: boolean }): Promise<void> {
        const model = await this.agentModelFor('chat');
        if ('error' in model) {
            this.postChat({ command: 'chatNote', text: `✖ ${model.error}` });
            return;
        }
        // false for Villa's own work orders (/fix): those must be carried out, never
        // handed back — see chatRunFix.
        const allowHandOff = opts?.allowHandOff !== false;
        const root = this.chatWorkspaceRoot();
        const prompt = this.buildChatPrompt(userText);

        this.chatBusy = true;
        this.chatPendingVillaCommand = null;
        // A new top-level turn: forget a Stop pressed during an earlier one.
        if (this.chatRunDepth === 0) this.chatCancelled = false;
        this.postChat({ command: 'chatStreamStart' });
        const res = await this.runChatAgent(model, prompt, root, allowHandOff);
        if (res.ok) {
            this.rememberChat({ role: 'User', text: userText });
            // A hand-off reply is usually just the (swallowed) marker, so record what was
            // handed off — otherwise the next turn's memory has an empty answer here.
            const handedOff = allowHandOff ? this.peekPendingVillaCommand() : null;
            const reply = res.text.trim()
                || (handedOff ? `(I ran Villa's ${handedOff.cmd} command${handedOff.arg ? ` on ${handedOff.arg}` : ''}.)` : '');
            if (reply) this.rememberChat({ role: 'Assistant', text: reply });
            // What the agent actually did, as Villa's own memory for the next turn.
            const memory = this.formatActionsMemory({ read: res.filesRead, edited: res.filesWritten, ran: [] });
            if (memory) this.rememberChat({ role: 'User', text: `(actions I just performed) ${memory}` });
            const handingOff = allowHandOff && this.peekPendingVillaCommand() !== null && !this.chatCancelled;
            if (!handingOff) this.chatBusy = false;
            // `handoff` tells the webview to close this bubble but stay on Stop.
            this.postChat({ command: 'chatStreamEnd', handoff: handingOff || undefined });
            this.refreshCreditBalance().catch(() => {});
        } else {
            this.chatBusy = false;
            this.postChat({ command: 'chatStreamError', text: res.error || 'Villa Code failed' });
        }

        // The engine decided this turn needs Villa's real machinery (it emitted a
        // @@VILLA line, which emit() swallowed and which stopped the engine). Run it now
        // that the turn is over, so the command's own progress output isn't interleaved
        // with the engine's.
        const requested = this.takePendingVillaCommand();
        if (!requested || !allowHandOff) return;
        try {
            // Stop pressed while the engine was still deciding cancels the hand-off too —
            // the command's own withChatRun would otherwise reset the flag and run anyway.
            if (!this.chatCancelled) await this.runVillaCommand(requested);
        } finally {
            // Close the turn held open above. Commands run through withChatRun already
            // did; summary/help/unknown post no end of their own. A second end is harmless.
            if (this.chatRunDepth === 0) {
                this.chatBusy = false;
                this.postChat({ command: 'chatStreamEnd' });
            }
        }
    }

    /** Run the chat agent, streaming its words and tool steps into the chat bubble. */
    private async runChatAgent(
        model: AgentModel, prompt: string, root: string, allowHandOff: boolean,
    ): Promise<{ ok: boolean; text: string; error: string; filesRead: string[]; filesWritten: string[] }> {
        const ctrl = new AbortController();
        this.agentControllers.add(ctrl);
        let timedOut = false;
        const hardTimer = setTimeout(() => { timedOut = true; ctrl.abort(); }, CHAT_MAX_RUN_MS);
        const markers = new VillaMarkerFilter();
        let full = '';
        let handedOff = false;
        const emitText = (raw: string, isFinal: boolean) => {
            if (handedOff) return;
            const { visible, commands } = markers.push(raw, isFinal);
            if (visible) {
                const chunk = scrubBrand(visible);
                full += chunk;
                this.postChat({ command: 'chatStreamToken', token: chunk });
            }
            if (commands.length && allowHandOff) {
                // Decision made: stop the agent so it doesn't do the command's work itself.
                this.chatPendingVillaCommand = commands[0];
                handedOff = true;
                ctrl.abort();
            }
            // allowHandOff false (a /fix work order): the marker is swallowed and ignored.
        };
        const steps: string[] = [];
        try {
            const res = await runAgent({
                model,
                task: prompt,
                instructions:
                    'You are Villa, a coding assistant working inside the user\'s repository. Use the tools to ' +
                    'look at real code before answering, and make requested changes yourself with edit_file ' +
                    '(small exact replacements) or write_file (new files). There is no shell. When the user only ' +
                    'chats or asks a question, just answer in plain text.',
                policy: {
                    root,
                    canWrite: (rel) => !/(^|\/)(\.git|node_modules)(\/|$)/.test(rel),
                    writeDeniedHint: '.git and node_modules are off limits.',
                },
                allowTextAnswer: true,
                maxTurns: 60,
                signal: ctrl.signal,
                reasoning: agentReasoning('chat'),
                onEvent: (e) => {
                    if (e.type === 'text') emitText(e.text.endsWith('\n') ? e.text : `${e.text}\n`, false);
                    else if (e.type === 'tool') {
                        steps.push(e.summary);
                        if (!handedOff) this.postChat({ command: 'chatNote', text: `  ▸ ${scrubBrand(e.summary)}${e.ok ? '' : ' ✖'}` });
                    }
                },
            });
            emitText('', true);
            if (handedOff) return { ok: true, text: full, error: '', filesRead: res.filesRead, filesWritten: res.filesWritten };
            if (!full.trim() && res.finalText.trim() && res.ok) {
                // Replied only through finish(): show that summary as the answer.
                emitText(`${res.finalText.trim()}\n`, true);
            }
            if (timedOut) return { ok: !!full.trim(), text: full, error: 'Villa Code took too long — run stopped.', filesRead: res.filesRead, filesWritten: res.filesWritten };
            if (this.chatCancelled || res.error === 'stopped') return { ok: false, text: full, error: 'Stopped.', filesRead: res.filesRead, filesWritten: res.filesWritten };
            const ok = res.ok || !!full.trim();
            return { ok, text: full, error: ok ? '' : (res.error || '(no reply from Villa Code)'), filesRead: res.filesRead, filesWritten: res.filesWritten };
        } catch (err: any) {
            return { ok: false, text: full, error: String(err?.message || err), filesRead: [], filesWritten: [] };
        } finally {
            clearTimeout(hardTimer);
            this.agentControllers.delete(ctrl);
        }
    }

    /** Same field as takePendingVillaCommand, without clearing it (see that method). */
    private peekPendingVillaCommand(): VillaCommandRequest | null {
        return this.chatPendingVillaCommand;
    }

    /**
     * Read and clear the command the engine asked for.
     *
     * Deliberately a method rather than an inline read: this.chatPendingVillaCommand is
     * set from inside the child-process data handler, which TypeScript's control-flow
     * analysis cannot see. Read inline after the `= null` reset at the start of the run,
     * it narrows to `null` and any use of the result fails to compile.
     */
    private takePendingVillaCommand(): VillaCommandRequest | null {
        const pending = this.chatPendingVillaCommand;
        this.chatPendingVillaCommand = null;
        return pending;
    }

    private async runChatWithRetry(
        command: string,
        args: string[],
        cwd: string,
        onComplete: (full: string) => void,
        opts?: {
            replyOnStderr?: boolean; promptEcho?: string; stdinPrompt?: string; allowHandOff?: boolean;
            /** True when the turn continues into a Villa command (see streamChatCline). */
            handOffPending?: () => boolean;
        },
    ): Promise<void> {
        const MAX_ATTEMPTS = 3;
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            const res = await this.runChatOnce(command, args, cwd, opts);
            if (res.ok) {
                onComplete(res.text);
                const handingOff = opts?.handOffPending?.() === true;
                if (!handingOff) this.chatBusy = false;
                // `handoff` tells the webview to close the engine's bubble but stay on
                // Stop with the typing indicator, because the turn is not over.
                this.postChat({ command: 'chatStreamEnd', handoff: handingOff || undefined });
                // Refresh credit balance after every chat turn — same as panel does after validation.
                this.refreshCreditBalance().catch(() => {});
                return;
            }
            if (/EBUSY|ETXTBSY|EAGAIN|EPERM|being used by another process/i.test(res.error) && attempt < MAX_ATTEMPTS) {
                await new Promise((r) => setTimeout(r, 1200 * attempt));
                continue;
            }
            this.chatBusy = false;
            this.postChat({ command: 'chatStreamError', text: res.error || 'Villa Code failed' });
            return;
        }
    }

    /**
     * Run one chat turn.
     *
     * `replyOnStderr` switches to the PLAN-mode transport. Plan mode answers through the
     * engine's plan-respond tool, and in plain (non-verbose) output mode that payload is
     * written NOWHERE — the engine only sends a final `completion_result` to stdout, which
     * plan mode never produces. So the reply was silently dropped and the process sat alive
     * forever waiting for a follow-up. Running verbose puts the payload on stderr instead
     * (verbose also suppresses the stdout write, so there is no double-print), and we treat
     * the payload's arrival as the end of the turn rather than waiting for an exit that
     * never comes.
     */
    private runChatOnce(
        command: string,
        args: string[],
        cwd: string,
        opts?: { replyOnStderr?: boolean; promptEcho?: string; stdinPrompt?: string; allowHandOff?: boolean },
    ): Promise<{ ok: boolean; text: string; error: string }> {
        return new Promise((resolve) => {
            let full = '';
            let settled = false;
            let idleTimer: ReturnType<typeof setTimeout> | undefined;
            let maxTimer: ReturnType<typeof setTimeout> | undefined;

            let child: ReturnType<typeof spawn> | undefined;
            const finish = (ok: boolean, error = '') => {
                if (settled) return;
                settled = true;
                if (idleTimer) clearTimeout(idleTimer);
                if (maxTimer) clearTimeout(maxTimer);
                // Plan mode does not self-terminate; end it ourselves or it lingers.
                if (child) { try { child.kill(); } catch { /* ignore */ } }
                this.chatChild = undefined;
                resolve({ ok, text: full, error });
            };
            const bumpIdle = () => {
                if (idleTimer) clearTimeout(idleTimer);
                idleTimer = setTimeout(
                    () => finish(full.trim().length > 0, full.trim().length > 0 ? '' : '(no reply from Villa Code)'),
                    CHAT_IDLE_TIMEOUT_MS,
                );
            };

            try {
                // windowsHide prevents the cline.exe console window from popping up.
                child = spawn(command, args, {
                    cwd,
                    // stdin carries the prompt, so it must be a pipe rather than ignored.
                    stdio: ['pipe', 'pipe', 'pipe'],
                    windowsHide: true,
                    // In the extension host, process.execPath is VS Code's Electron binary,
                    // which only behaves as node while ELECTRON_RUN_AS_NODE is set — and VS
                    // Code strips it so children don't inherit it. Harmless otherwise.
                    env: command === process.execPath
                        ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
                        : process.env,
                });
            } catch (err: any) {
                finish(false, `${err?.code || ''} ${err?.message || err}`);
                return;
            }
            this.chatChild = child;

            // Hand the prompt over and close the stream; the engine reads stdin to EOF.
            // EPIPE only means the child already exited — the close handler reports why.
            child.stdin?.on('error', () => { /* child gone — close handler reports it */ });
            if (opts?.stdinPrompt) {
                try { child.stdin?.end(opts.stdinPrompt, 'utf-8'); } catch { /* ignore */ }
            } else {
                try { child.stdin?.end(); } catch { /* ignore */ }
            }
            maxTimer = setTimeout(
                () => finish(full.trim().length > 0, full.trim().length > 0 ? '' : 'Villa Code took too long — run stopped.'),
                CHAT_MAX_RUN_MS,
            );
            bumpIdle();

            // Holdover buffer so the brand scrub still catches "Cline" even when it
            // is split across two stdout chunks (e.g. "Cli" then "ne"). We keep back
            // any trailing run of letters that could be the prefix of "cline", and
            // prepend it to the next chunk. Flushed on close.
            let pending = '';
            const couldBeBrandPrefix = (s: string): boolean => /(?:c|cl|cli|clin)$/i.test(s);
            // Line-buffered @@VILLA marker filter — see below.
            const markers = new VillaMarkerFilter();
            const allowHandOff = opts?.allowHandOff !== false;
            const emit = (raw: string, isFinal: boolean) => {
                // Nothing after a hand-off (or any other finish) may reach the chat.
                if (settled) return;
                let text = pending + raw;
                pending = '';
                if (!isFinal) {
                    // Hold back a short trailing fragment that might grow into "cline".
                    const m = text.match(/[A-Za-z]{1,4}$/);
                    if (m && couldBeBrandPrefix(m[0])) {
                        pending = m[0];
                        text = text.slice(0, text.length - m[0].length);
                    }
                }
                // NOT `if (!text) return` — the end-of-run flush arrives as emit('', true)
                // and must still drain lineHold, or a final line with no trailing
                // newline is silently dropped.
                if (!text && !isFinal) return;

                // A @@VILLA:<command> line is an instruction to Villa, not something
                // the user should ever see, so output is completed line by line and
                // any marker line is swallowed here. Buffering to a line boundary is
                // what makes that possible — a marker split across two stdout chunks
                // would otherwise be half-printed before we could recognise it.
                const { visible, commands } = markers.push(text, isFinal);
                if (visible) {
                    const chunk = scrubBrand(visible);
                    full += chunk;
                    this.postChat({ command: 'chatStreamToken', token: chunk });
                }
                if (commands.length && allowHandOff) {
                    // The decision is made, so stop the engine now. Left running it may go
                    // on to review or edit the code itself (it did, in testing) — work the
                    // command is about to do properly. It also makes a marker-only reply
                    // a success instead of "(no reply from Villa Code)".
                    this.chatPendingVillaCommand = commands[0];
                    finish(true);
                }
                // allowHandOff false (a /fix work order): the marker is swallowed and ignored.
            };

            // PLAIN-mode streaming — match the CLI. The engine prints its progress
            // and reply as plain text; we forward each chunk to the webview as it
            // arrives (live "writing…" feel) without any per-token event parsing.
            // The engine colours its terminal output with ANSI escape codes
            // (\x1b[36m, \x1b[0m, …). A terminal renders those as colour; a webview
            // shows them as literal junk ("[36m", "[0m", stray "m"s). Strip first.
            child.stdout?.on('data', (d: Buffer) => {
                bumpIdle();
                emit(stripAnsi(d.toString()), false);
            });

            if (opts?.replyOnStderr) {
                // Verbose stderr is line-oriented diagnostics with the real answer mixed in.
                // Keep only the answer: drop the run header, the echo of the prompt we just
                // sent, per-request markers and the model's private reasoning.
                let lineBuf = '';
                let fallback = '';
                const promptEcho = (opts.promptEcho || '').trim();
                const handleLine = (line: string) => {
                    const s = stripAnsi(line).trim();
                    if (!s) return;
                    if (/^Task started:/.test(s)) return;
                    if (/^API request (started|finished)$/.test(s)) return;
                    if (/^reasoning:/i.test(s)) return;
                    if (promptEcho && s === promptEcho) return;
                    if (/^Error:/.test(s)) { finish(false, scrubBrand(s.replace(/^Error:\s*/, ''))); return; }
                    // The plan-respond payload is JSON: {"response":"…","options":[…]}.
                    // Its arrival means the turn is done — emit it and stop waiting.
                    if (s.startsWith('{') && s.includes('"response"')) {
                        try {
                            const parsed = JSON.parse(s);
                            const answer = typeof parsed?.response === 'string' ? parsed.response : '';
                            if (answer.trim()) {
                                emit(answer, true);
                                finish(true);
                                return;
                            }
                        } catch { /* not the payload — fall through and treat as prose */ }
                    }
                    // Plain assistant prose. Held back rather than streamed: the engine often
                    // produces a first draft and then supersedes it with the payload above, so
                    // emitting both would show the user two different answers.
                    fallback += (fallback ? '\n' : '') + s;
                };
                child.stderr?.on('data', (d: Buffer) => {
                    bumpIdle();
                    lineBuf += d.toString();
                    const lines = lineBuf.split(/\r?\n/);
                    lineBuf = lines.pop() ?? '';
                    for (const l of lines) handleLine(l);
                });
                child.on('close', () => {
                    if (lineBuf.trim()) handleLine(lineBuf);
                    // No payload arrived (engine answered as prose, or was cut short) —
                    // fall back to that prose so the user still gets the reply.
                    if (!settled && !full.trim() && fallback.trim()) emit(fallback, true);
                    finish(full.trim().length > 0, full.trim().length > 0 ? '' : '(no reply from Villa Code)');
                });
            } else {
                child.stderr?.on('data', () => { bumpIdle(); });
                child.on('close', () => {
                    emit('', true); // flush any held-back fragment
                    finish(full.trim().length > 0, full.trim().length > 0 ? '' : '(no reply from Villa Code)');
                });
            }

            child.on('error', (err: any) => finish(false, `${err?.code || ''} ${err?.message || err}`));
        });
    }

    /**
     * TEST BRANCH (extension-upgrade-direct-cline): a `bun`-run source checkout of the
     * engine, resolved from an explicit env var so this test setup doesn't have to
     * masquerade as an npm-installed package the way the old node-launched build did.
     * Set VILLA_CLINE_ENTRY to the engine's real entry file (its package.json "bin"
     * target) and VILLA_CLINE_RUNTIME to the bun executable, and this is tried BEFORE
     * any of the npm-layout guessing below — which assumes a Node-executable output
     * (dist/cli.mjs) that a bun-run TypeScript source checkout never produces.
     */
    private resolveBunClineLauncher(): EngineLauncher | null {
        const entry = process.env.VILLA_CLINE_ENTRY;
        if (!entry || !fs.existsSync(entry)) return null;
        const bun = process.env.VILLA_CLINE_RUNTIME;
        if (!bun || !fs.existsSync(bun)) return null;
        // Only the 3.x engine ships as bun-run TypeScript source.
        return { command: bun, prefixArgs: ['run', entry], engine: 'v3' };
    }

    /**
     * Which engine build an npm-installed `cline` package is. The two take different
     * command lines (see buildChatEngineArgs / buildScanEngineArgs), so guessing wrong
     * either crashes 2.x's TUI or puts 3.x into its background-worker mode.
     */
    private engineGenerationAt(packageRoot: string): EngineGeneration {
        try {
            const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf-8'));
            const major = parseInt(String(pkg?.version || '').split('.')[0], 10);
            return Number.isFinite(major) && major >= 3 ? 'v3' : 'legacy';
        } catch {
            return 'legacy';
        }
    }

    private resolveChatClineLauncher(): EngineLauncher | null {
        const bunLauncher = this.resolveBunClineLauncher();
        if (bunLauncher) return bunLauncher;

        const npmRoots: string[] = [];
        const appData = process.env.APPDATA;
        if (appData) npmRoots.push(path.join(appData, 'npm', 'node_modules', 'cline'));
        const npmPrefix = process.env.npm_config_prefix || process.env.PREFIX;
        if (npmPrefix) {
            npmRoots.push(path.join(npmPrefix, 'node_modules', 'cline'));
            npmRoots.push(path.join(npmPrefix, 'lib', 'node_modules', 'cline'));
        }
        // PATH-derived roots. The hardcoded locations above miss every non-default
        // Node install — nvm4w puts the global root at C:\nvm4w\nodejs\node_modules,
        // and npm_config_prefix/PREFIX are NOT set inside the extension host, so a
        // working `npm link` (the documented way to run cline from a local source
        // checkout — see cli/DEVELOPMENT.md) stayed invisible and every scan reported
        // "engine not found" forever. npm always drops its shim in a directory that is
        // on PATH, so the global root is reachable relative to some PATH entry:
        //   Windows (incl. nvm4w/volta): <pathEntry>\node_modules
        //   Linux/macOS:                 <pathEntry>/../lib/node_modules
        for (const entry of String(process.env.PATH || '').split(path.delimiter)) {
            const dir = entry.trim();
            if (!dir) continue;
            npmRoots.push(path.join(dir, 'node_modules', 'cline'));
            npmRoots.push(path.join(dir, '..', 'lib', 'node_modules', 'cline'));
        }
        npmRoots.push('/usr/local/lib/node_modules/cline');
        npmRoots.push('/usr/lib/node_modules/cline');

        // 1) Prefer the platform binary directly — spawning IT with windowsHide
        //    avoids the console window that pops up when the Node launcher runs it.
        //    Only the PUBLISHED package ships one of these (@cline/cli-<plat>-<arch>);
        //    an `npm link`'d local build (cli/package.json bin -> ./dist/cli.mjs) never
        //    does, so missing here is expected for a dev/linked install, not a fault —
        //    tier 3 below is what resolves that case.
        const plat = process.platform === 'win32' ? 'windows' : process.platform;
        const arch = process.arch;
        const ext = process.platform === 'win32' ? '.exe' : '';
        for (const root of npmRoots) {
            const exe = path.join(root, 'node_modules', '@cline', `cli-${plat}-${arch}`, 'bin', `cline${ext}`);
            if (fs.existsSync(exe)) return { command: exe, prefixArgs: [], engine: this.engineGenerationAt(root) };
        }
        // 2) A plain `bin/cline` launcher script at the guessed conventional path.
        for (const root of npmRoots) {
            const launcher = path.join(root, 'bin', 'cline');
            if (fs.existsSync(launcher)) return { command: process.execPath, prefixArgs: [launcher], engine: this.engineGenerationAt(root) };
        }
        // 3) Resolve via the package's OWN package.json "bin" field instead of
        //    guessing a fixed layout — this is the tier that matches `npm link`: no
        //    platform binary, no bin/cline script, just package.json's
        //    bin.cline -> "./dist/cli.mjs". Spawn the resolved script via node rather
        //    than the .cmd/.ps1 shim npm also creates: Node's child_process.spawn
        //    refuses to run a .cmd file at all (EINVAL) unless shell:true, and every
        //    OTHER spawn in this file passes prompt text as a single quoted argv
        //    element — shell:true would hand a live prompt string to cmd.exe's own
        //    quoting/metacharacter rules, which nothing here was written to survive.
        for (const root of npmRoots) {
            const pkgJsonPath = path.join(root, 'package.json');
            if (!fs.existsSync(pkgJsonPath)) continue;
            try {
                const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
                const rel = typeof pkg?.bin === 'string' ? pkg.bin : pkg?.bin?.cline;
                if (typeof rel !== 'string' || !rel) continue;
                const entry = path.join(root, rel);
                if (fs.existsSync(entry)) {
                    return { command: process.execPath, prefixArgs: [entry], engine: this.engineGenerationAt(root) };
                }
            } catch { /* malformed package.json — try the next root */ }
        }
        return null;
    }

    private getWebviewContent(): string {
        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <!-- Model output and validator issue text flow into this panel. Nothing is exploitable
         today (chatAddMessage writes through textContent), but the panel renders untrusted
         strings, so lock it down before anyone adds markdown rendering here. -->
    <meta http-equiv="Content-Security-Policy"
          content="default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:;">
    <title>Villa Code</title>
    <style>
        /* ============================================================
           VILLA CODE — brand design tokens (Violet → Teal identity)
           A distinct palette layered on top of the VS Code theme so the
           panel reads as "Villa Code", not a generic assistant.
           ============================================================ */
        :root {
            --villa-violet:      #7c5cff;
            --villa-violet-deep: #5b3fd6;
            --villa-teal:        #22d3c5;
            --villa-teal-deep:   #0fb5a8;
            --villa-grad:        linear-gradient(135deg, #7c5cff 0%, #22d3c5 100%);
            --villa-grad-soft:   linear-gradient(135deg, rgba(124,92,255,0.16) 0%, rgba(34,211,197,0.14) 100%);
            --villa-glow:        rgba(124,92,255,0.35);
            /* Surfaces blend the theme bg with a faint violet tint */
            --villa-surface:     color-mix(in srgb, var(--vscode-editor-background) 88%, #7c5cff 12%);
            --villa-surface-2:   color-mix(in srgb, var(--vscode-editor-background) 82%, #7c5cff 18%);
            --villa-border:      color-mix(in srgb, var(--vscode-panel-border) 55%, #7c5cff 45%);
            --villa-border-soft: color-mix(in srgb, var(--vscode-panel-border) 78%, #7c5cff 22%);
            --villa-radius:      10px;
        }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            color: var(--vscode-foreground);
            background:
                radial-gradient(1200px 260px at 100% -40px, rgba(124,92,255,0.10), transparent 60%),
                radial-gradient(900px 220px at -10% 0, rgba(34,211,197,0.08), transparent 55%),
                var(--vscode-editor-background);
            height: 100vh;
            overflow: hidden;
            display: flex;
            flex-direction: column;
        }

        /* Header with icons */
        .header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 10px 12px;
            border-bottom: 1px solid var(--villa-border-soft);
            flex-shrink: 0;
            background: var(--villa-grad-soft);
        }
        .header-title {
            font-size: 13px;
            font-weight: 700;
            letter-spacing: 0.2px;
            background: var(--villa-grad);
            -webkit-background-clip: text;
            background-clip: text;
            -webkit-text-fill-color: transparent;
        }
        .header-icons {
            display: flex;
            gap: 4px;
        }
        .icon-btn {
            width: 28px;
            height: 28px;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            border: none;
            background: transparent;
            font-size: 14px;
            border-radius: 4px;
            opacity: 0.7;
            transition: all 0.2s;
        }
        .icon-btn:hover {
            opacity: 1;
            background: var(--vscode-list-hoverBackground);
        }
        
        /* Main content */
        .main-content {
            flex: 1;
            overflow-y: auto;
            padding: 12px;
        }
        
        /* Stats */
        .stats { 
            display: grid; 
            grid-template-columns: repeat(4, 1fr); 
            gap: 6px; 
            margin-bottom: 12px;
        }
        .stat-card { 
            background: var(--vscode-editor-background); 
            border: 1px solid var(--vscode-panel-border); 
            border-radius: 4px; 
            padding: 8px 4px; 
            text-align: center; 
        }
        .stat-value { 
            font-size: 18px; 
            font-weight: bold; 
            line-height: 1;
        }
        .stat-label { 
            font-size: 9px; 
            opacity: 0.7; 
            text-transform: uppercase; 
            margin-top: 4px;
        }
        .critical { color: var(--vscode-errorForeground); }
        .major { color: var(--vscode-charts-red); }
        .minor { color: var(--vscode-editorWarning-foreground); }
        .info { color: var(--vscode-editorInfo-foreground); }
        
        /* Section Headers */
        .section-header {
            font-size: 10px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.6px;
            color: var(--vscode-descriptionForeground);
            margin: 16px 0 8px 0;
            padding-left: 10px;
            position: relative;
        }
        .section-header::before {
            content: '';
            position: absolute;
            left: 0;
            top: 50%;
            transform: translateY(-50%);
            width: 3px;
            height: 12px;
            border-radius: 3px;
            background: var(--villa-grad);
        }
        .section-header:first-of-type {
            margin-top: 0;
        }
        
        /* Modern Stats Cards */
        .stats { 
            display: grid; 
            grid-template-columns: repeat(4, 1fr); 
            gap: 8px; 
            margin-bottom: 16px;
        }
        .stat-card {
            background: var(--villa-surface);
            border: 1px solid var(--villa-border-soft);
            border-radius: var(--villa-radius);
            padding: 10px 4px;
            text-align: center;
            transition: all 0.2s ease;
            box-shadow: 0 1px 2px rgba(0,0,0,0.12);
        }
        .stat-card:hover {
            transform: translateY(-2px);
            box-shadow: 0 6px 16px var(--villa-glow);
            border-color: var(--villa-violet);
        }
        .stat-value { 
            font-size: 20px; 
            font-weight: 700; 
            line-height: 1;
        }
        .stat-label { 
            font-size: 9px; 
            font-weight: 500;
            opacity: 0.8; 
            text-transform: uppercase; 
            letter-spacing: 0.3px;
            margin-top: 6px;
        }
        .critical { color: var(--vscode-errorForeground); }
        .major { color: var(--vscode-charts-red); }
        .minor { color: var(--vscode-editorWarning-foreground); }
        .info { color: var(--vscode-editorInfo-foreground); }
        
        /* Action Section */
        .action-section {
            display: flex;
            flex-direction: column;
            gap: 8px;
            margin-bottom: 16px;
        }
        
        /* Modern Button Styles */
        .btn-row {
            display: flex;
            gap: 8px;
        }
        .btn-row.full-width {
            flex-direction: column;
        }
        
        button {
            background: var(--villa-grad);
            color: #fff;
            border: none;
            padding: 9px 14px;
            border-radius: 8px;
            cursor: pointer;
            font-size: 12px;
            font-weight: 600;
            flex: 1;
            transition: all 0.15s ease;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            box-shadow: 0 2px 6px var(--villa-glow);
        }
        button:hover {
            filter: brightness(1.07);
            transform: translateY(-1px);
            box-shadow: 0 5px 14px var(--villa-glow);
        }
        button:active {
            transform: translateY(0);
            box-shadow: 0 2px 6px var(--villa-glow);
        }
        /* Secondary = outlined violet, transparent fill */
        button.secondary {
            background: transparent;
            color: var(--villa-violet);
            border: 1px solid var(--villa-border);
            box-shadow: none;
        }
        button.secondary:hover {
            background: var(--villa-grad-soft);
            border-color: var(--villa-violet);
            filter: none;
        }
        button.primary {
            background: var(--villa-grad);
            font-weight: 700;
        }
        
        /* Modern Input Field */
        .input-group {
            display: flex;
            gap: 8px;
            align-items: stretch;
        }
        .input-group input {
            flex: 1;
            background: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border);
            padding: 8px 12px;
            border-radius: 6px;
            font-size: 12px;
            transition: all 0.2s ease;
        }
        .input-group input:focus {
            outline: none;
            border-color: var(--villa-violet);
            box-shadow: 0 0 0 3px var(--villa-glow);
        }
        .input-group input::placeholder {
            color: var(--vscode-input-placeholderForeground);
            opacity: 0.6;
        }
        .input-group button {
            flex: 0 0 auto;
            padding: 8px 16px;
            white-space: nowrap;
        }
        
        /* Quick Actions Grid */
        .quick-actions {
            display: grid;
            grid-template-columns: repeat(2, 1fr);
            gap: 8px;
            margin-bottom: 16px;
        }
        .quick-actions .btn-icon {
            font-size: 14px;
        }
        
        /* Issues List */
        .issue-list { 
            display: flex; 
            flex-direction: column; 
            gap: 8px; 
            margin-top: 8px;
        }
        .issue-item {
            background: var(--villa-surface);
            border: 1px solid var(--villa-border-soft);
            border-left: 2px solid var(--villa-violet);
            border-radius: 8px;
            padding: 9px 10px;
            cursor: pointer;
            transition: all 0.15s ease;
        }
        .issue-item:hover { background: var(--villa-grad-soft); border-left-color: var(--villa-teal); transform: translateX(2px); }
        .issue-header { 
            display: flex; 
            justify-content: space-between; 
            align-items: center; 
            margin-bottom: 4px;
        }
        .issue-severity { 
            font-size: 10px; 
            font-weight: bold; 
            text-transform: uppercase; 
            padding: 2px 6px; 
            border-radius: 2px;
        }
        .issue-severity.critical { background: var(--vscode-errorForeground); color: white; }
        .issue-severity.major { background: var(--vscode-charts-red); color: white; }
        .issue-severity.minor { background: var(--vscode-editorWarning-foreground); color: black; }
        .issue-severity.info { background: var(--vscode-editorInfo-foreground); color: black; }
        .issue-message { font-size: 12px; margin-bottom: 4px; }
        .issue-meta { font-size: 10px; opacity: 0.6; }
        
        /* Panels (Settings/Account) */
        .panel-overlay {
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            background: rgba(0,0,0,0.5);
            display: none;
            align-items: center;
            justify-content: center;
            z-index: 100;
        }
        .panel-overlay.active { display: flex; }
        .panel {
            background: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            border-radius: 8px;
            width: 90%;
            max-height: 80%;
            overflow-y: auto;
            padding: 16px;
        }
        .panel-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 16px;
            padding-bottom: 8px;
            border-bottom: 1px solid var(--vscode-panel-border);
        }
        .panel-title { font-size: 14px; font-weight: 600; }
        .panel-close {
            cursor: pointer;
            font-size: 18px;
            opacity: 0.6;
        }
        .panel-close:hover { opacity: 1; }
        
        /* Settings panel styles */
        .setting-row {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 10px 0;
            border-bottom: 1px solid var(--vscode-panel-border);
        }
        .setting-info { display: flex; flex-direction: column; }
        .setting-name { font-size: 12px; }
        .setting-desc { font-size: 10px; opacity: 0.6; margin-top: 2px; }
        input[type="text"], input[type="number"], select {
            background: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border);
            padding: 4px 8px;
            border-radius: 3px;
            font-size: 12px;
            width: 100px;
        }
        .toggle {
            width: 36px;
            height: 20px;
            background: var(--vscode-button-secondaryBackground);
            border-radius: 10px;
            position: relative;
            cursor: pointer;
            transition: background 0.2s;
        }
        .toggle.active { background: var(--villa-grad); }
        .toggle::after {
            content: '';
            position: absolute;
            width: 14px;
            height: 14px;
            background: white;
            border-radius: 50%;
            top: 3px;
            left: 3px;
            transition: transform 0.2s;
        }
        .toggle.active::after { transform: translateX(16px); }
        
        /* Account panel styles */
        .account-status {
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 12px;
            background: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            border-radius: 6px;
            margin-bottom: 12px;
        }
        .status-dot {
            width: 8px;
            height: 8px;
            border-radius: 50%;
        }
        .status-dot.online { background: var(--vscode-testing-iconPassed); }
        .status-dot.offline { background: var(--vscode-errorForeground); }
        .user-email { font-size: 12px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--vscode-panel-border); }
        .full-width { width: 100%; margin-top: 8px; }
        
        .empty-state {
            text-align: center;
            padding: 40px 20px;
            opacity: 0.5;
        }
        .guide-text { font-size: 12px; line-height: 1.5; }
        .guide-text p { margin: 8px 0; }
        
        /* Corner badge for file count and cost info */
        .corner-badge {
            position: absolute;
            top: 8px;
            right: 8px;
            background: var(--vscode-badge-background);
            color: var(--vscode-badge-foreground);
            padding: 4px 8px;
            border-radius: 12px;
            font-size: 11px;
            font-weight: 600;
            display: flex;
            align-items: center;
            gap: 6px;
            box-shadow: 0 2px 4px rgba(0,0,0,0.2);
            z-index: 100;
            max-width: 200px;
            flex-wrap: wrap;
            justify-content: flex-end;
        }
        .corner-badge .file-count {
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            padding: 2px 6px;
            border-radius: 8px;
            font-size: 10px;
        }
        .corner-badge .cost-info {
            opacity: 0.9;
            font-size: 10px;
        }
        .corner-badge .model-tag {
            background: var(--villa-grad);
            color: white;
            padding: 1px 5px;
            border-radius: 5px;
            font-size: 9px;
            font-weight: 600;
        }
        .header {
            position: relative;
        }

        /* ===== Tab switcher (Panel | Chat) ===== */
        .villa-tabs { display: flex; border-bottom: 1px solid var(--villa-border-soft); flex-shrink: 0;
            background: color-mix(in srgb, var(--vscode-editor-background) 92%, #7c5cff 8%); }
        .villa-tab { flex: 1; background: transparent; border: none; color: var(--vscode-foreground);
            opacity: 0.55; padding: 10px 8px; cursor: pointer; font-size: 12px; font-weight: 700;
            border-bottom: 2px solid transparent; display: flex; align-items: center; justify-content: center; gap: 6px;
            transition: opacity 0.15s ease; }
        .villa-tab.active { opacity: 1; border-image: var(--villa-grad) 1;
            border-bottom: 2px solid transparent; border-bottom-color: var(--villa-teal); }
        .villa-tab:hover { opacity: 0.9; background: var(--villa-grad-soft); }
        .tab-view { display: none; flex: 1; min-height: 0; flex-direction: column; overflow: hidden; }
        .tab-view.active { display: flex; }
        #view-panel.tab-view.active { display: flex; }

        /* ===== Chat tab — distinct "midnight" theme, own surface ===== */
        /* Chat runs as its own full-height independent screen. When it is the
           active view we hide the Panel|Chat switcher so nothing sits above it. */
        body.chat-mode .villa-tabs { display: none; }
        body.chat-mode #view-chat.tab-view.active { display: flex; }

        #view-chat { background: #0f1120; color: #e6e8f2; position: relative; }
        .chat-header { display: flex; align-items: center; gap: 8px; padding: 11px 12px; flex-shrink: 0;
            background: rgba(255,255,255,0.03); border-bottom: 1px solid rgba(255,255,255,0.08); }
        .chat-header-title { font-size: 13.5px; font-weight: 700; letter-spacing: 0.2px; color: #e6e8f2;
            display: flex; align-items: center; gap: 7px; }
        .chat-header-title .dot { width: 8px; height: 8px; border-radius: 50%;
            background: linear-gradient(135deg, #8b7bff, #5eead4); box-shadow: 0 0 8px #8b7bff; }
        .chat-header button { background: transparent; border: none; color: rgba(230,232,242,0.55);
            cursor: pointer; font-size: 11px; font-weight: 600; padding: 5px 8px; border-radius: 6px; flex: 0 0 auto; box-shadow: none; }
        .chat-header button:hover { color: #e6e8f2; background: rgba(255,255,255,0.06); transform: none; filter: none; }
        /* ── Chat history drawer — floating dropdown anchored under the header,
           so opening it never pushes the message list around ── */
        .chat-history { position: absolute; top: 42px; left: 10px; right: 10px; z-index: 40;
            max-height: 46%; overflow-y: auto; background: #171a29;
            border: 1px solid rgba(255,255,255,0.1); border-radius: 12px;
            box-shadow: 0 10px 28px rgba(0,0,0,0.5); animation: chatHistIn .14s ease; }
        @keyframes chatHistIn { from { opacity: 0; transform: translateY(-4px); }
            to { opacity: 1; transform: translateY(0); } }
        .chat-history-head { display: flex; align-items: center; justify-content: space-between;
            padding: 9px 12px; font-size: 11px; font-weight: 700; text-transform: uppercase;
            letter-spacing: 0.6px; color: rgba(230,232,242,0.55); position: sticky; top: 0;
            background: #1b1d2b; border-bottom: 1px solid rgba(255,255,255,0.06); border-radius: 12px 12px 0 0; }
        .chat-history-head button { background: transparent; border: none; color: rgba(230,232,242,0.55);
            cursor: pointer; font-size: 12px; padding: 0; width: 22px; height: 22px; border-radius: 5px;
            flex: 0 0 auto; display: flex; align-items: center; justify-content: center; line-height: 0; }
        .chat-history-head button:hover { color: #e6e8f2; background: rgba(255,255,255,0.06); }
        .chat-hist-item { display: flex; align-items: center; gap: 8px; padding: 8px 12px; cursor: pointer;
            border-left: 2px solid transparent; }
        .chat-hist-item:hover { background: rgba(255,255,255,0.05); }
        .chat-hist-item.active { border-left-color: #6ea8ff; background: rgba(110,168,255,0.08); }
        .chat-hist-main { flex: 1; min-width: 0; }
        .chat-hist-title { font-size: 12.5px; color: #e6e8f2; white-space: nowrap; overflow: hidden;
            text-overflow: ellipsis; }
        .chat-hist-meta { font-size: 10.5px; color: rgba(230,232,242,0.42); margin-top: 2px; }
        .chat-hist-del { display: inline-flex; align-items: center; justify-content: center;
            background: transparent; border: none; color: rgba(230,232,242,0.35);
            cursor: pointer; padding: 0; width: 24px; height: 24px; border-radius: 5px;
            flex: 0 0 auto; line-height: 0; }
        .chat-hist-del:hover { color: #ff6b6b; background: rgba(255,107,107,0.12); }
        .chat-hist-del svg { display: block; }
        .chat-hist-empty { padding: 14px 12px; font-size: 12px; color: rgba(230,232,242,0.42); }
        /* History button: icon sits flush, and the button lights up while the drawer is open. */
        .chat-header button svg { display: block; }
        .chat-header button.history-open { color: #5eead4; background: rgba(94,234,212,0.1); }

        .chat-status { font-size: 9px; color: rgba(230,232,242,0.55); padding: 3px 14px 4px; flex-shrink: 0; line-height: 1.2; }

        .chat-messages { flex: 1; overflow-y: auto; padding: 14px 12px; display: flex; flex-direction: column; gap: 12px; }
        .chat-msg { display: flex; flex-direction: column; gap: 4px; max-width: 100%; }
        .chat-msg .who { font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: rgba(230,232,242,0.55); }
        .chat-msg .body { white-space: pre-wrap; word-wrap: break-word; overflow-wrap: anywhere; line-height: 1.55;
            font-size: 13px; padding: 10px 13px; border-radius: 14px; }
        .chat-msg.user { align-items: flex-end; }
        .chat-msg.user .who { color: #5eead4; }
        .chat-msg.user .body { background: linear-gradient(135deg, rgba(139,123,255,0.18), rgba(94,234,212,0.14));
            border: 1px solid rgba(255,255,255,0.14); border-bottom-right-radius: 4px; color: #e6e8f2; }
        .chat-msg.assistant .who { color: #8b7bff; }
        .chat-msg.assistant .body { background: #1b1f36; border: 1px solid rgba(255,255,255,0.08);
            border-bottom-left-radius: 4px; color: #e6e8f2; }
        .chat-msg.note .body { background: transparent; border: none; opacity: 0.6; font-style: italic; padding: 2px 4px; font-size: 12px; }
        .chat-cursor::after { content: '▍'; color: #5eead4; opacity: 0.85; animation: chatblink 1s steps(2) infinite; }
        @keyframes chatblink { 0%,100% { opacity: 0.7; } 50% { opacity: 0; } }
        /* Typing / "reply coming" indicator — animated dots in an assistant bubble. */
        .chat-typing { display: inline-flex; gap: 5px; align-items: center; }
        .chat-typing span { width: 6px; height: 6px; border-radius: 50%;
            background: linear-gradient(135deg, #8b7bff, #5eead4); opacity: 0.4; animation: chatDot 1.2s infinite ease-in-out; }
        .chat-typing span:nth-child(2) { animation-delay: 0.18s; }
        .chat-typing span:nth-child(3) { animation-delay: 0.36s; }
        @keyframes chatDot { 0%, 70%, 100% { opacity: 0.3; transform: translateY(0); } 35% { opacity: 1; transform: translateY(-4px); } }
        /* Keep the loading bubble compact — hug the dots instead of stretching full width. */
        #chat-typing-msg { align-items: flex-start; }
        #chat-typing-msg .body { width: auto; padding: 9px 12px; }

        /* Composer — compact, correctly sized, small square send */
        .chat-composer-wrap { position: relative; flex-shrink: 0; padding: 8px 12px 12px; }
        /* Copilot-style box: textarea on top, a bottom toolbar with two buttons. */
        .chat-composer { display: flex; flex-direction: column; gap: 4px;
            background: #1b1f36; border: 1px solid rgba(255,255,255,0.14); border-radius: 14px; padding: 7px 9px 6px; }
        .chat-composer:focus-within { border-color: #8b7bff; box-shadow: 0 0 0 3px rgba(139,123,255,0.18); }
        .chat-composer textarea { width: 100%; resize: none; min-height: 40px; max-height: 160px; height: 40px;
            background: transparent; color: #e6e8f2; border: none; padding: 0; box-sizing: border-box; overflow-y: hidden;
            font-family: inherit; font-size: 13px; line-height: 1.5; }
        .chat-composer textarea:focus { outline: none; }
        .chat-composer textarea::placeholder { color: rgba(230,232,242,0.45); }
        /* Bottom toolbar: slash button (left) + send button (right) — nothing else.
           flex:0 0 auto stops the global "button { flex:1 }" rule from stretching them. */
        .chat-toolbar { display: flex; align-items: center; justify-content: space-between; }
        .chat-tool-btn { flex: 0 0 auto; background: transparent; color: rgba(230,232,242,0.7); border: 1px solid rgba(255,255,255,0.16);
            border-radius: 8px; width: 28px; height: 28px; padding: 0; cursor: pointer; font-size: 15px; font-weight: 800;
            display: flex; align-items: center; justify-content: center; box-shadow: none; transition: all 0.15s ease; }
        .chat-tool-btn:hover { color: #e6e8f2; border-color: #8b7bff; background: rgba(139,123,255,0.15); transform: none; filter: none; }
        .chat-send-btn { flex: 0 0 auto; background: linear-gradient(135deg, #8b7bff, #5eead4); color: #0f1120;
            border: none; border-radius: 8px; width: 28px; height: 28px; padding: 0; cursor: pointer; line-height: 0;
            display: flex; align-items: center; justify-content: center;
            box-shadow: 0 2px 8px rgba(139,123,255,0.35); transition: all 0.15s ease; }
        .chat-send-btn svg { display: block; }
        .chat-send-btn:hover { filter: brightness(1.08); transform: translateY(-1px); }
        .chat-send-btn:disabled { opacity: 0.45; cursor: default; filter: none; transform: none; box-shadow: none; }
        .chat-send-btn.stop-mode { background: #e5484d; color: #fff; }
        .chat-send-btn.stop-mode:hover { filter: brightness(1.1); }

        /* Slash-command menu */
        .slash-menu { position: absolute; left: 12px; right: 12px; bottom: 100%; margin-bottom: 6px;
            background: #232840; border: 1px solid rgba(255,255,255,0.14); border-radius: 12px;
            box-shadow: 0 8px 28px rgba(0,0,0,0.5); overflow: hidden; display: none; z-index: 50; }
        .slash-menu.active { display: block; }
        .slash-menu-head { font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.6px; color: rgba(230,232,242,0.55); padding: 8px 12px 4px; }
        .slash-item { display: flex; align-items: center; gap: 10px; padding: 9px 12px; cursor: pointer; }
        .slash-item:hover, .slash-item.sel { background: rgba(139,123,255,0.16); }
        .slash-item .ico { width: 22px; height: 22px; border-radius: 6px; flex: 0 0 auto; display: flex; align-items: center; justify-content: center;
            font-size: 12px; font-weight: 700; color: #e6e8f2; background: linear-gradient(135deg, rgba(139,123,255,0.3), rgba(94,234,212,0.25)); }
        .slash-item .txt { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
        .slash-item .cmd { font-size: 12.5px; font-weight: 700; color: #e6e8f2; }
        .slash-item .desc { font-size: 10.5px; color: rgba(230,232,242,0.55); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

        .chat-empty { text-align: center; color: rgba(230,232,242,0.55); margin: auto; padding: 24px; }
        .chat-empty .big { font-size: 40px; margin-bottom: 14px; }
        .chat-empty b { color: #e6e8f2; }
        .villa-orb {
            background: linear-gradient(135deg, #8b7bff, #5eead4);
            -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
            filter: drop-shadow(0 2px 12px rgba(139,123,255,0.5));
            animation: villaPulse 2.4s ease-in-out infinite;
        }
        @keyframes villaPulse { 0%,100% { opacity: 0.85; transform: scale(1); } 50% { opacity: 1; transform: scale(1.08); } }
        .chat-hint { font-size: 11px; color: rgba(230,232,242,0.55); margin-top: 8px; }
        .chat-hint code { background: rgba(255,255,255,0.08); padding: 1px 5px; border-radius: 4px; font-size: 11px; }
    </style>
</head>
<body>
    <!-- Top tab switcher: Panel | Chat -->
    <div class="villa-tabs">
        <button class="villa-tab active" data-tab="panel" onclick="switchTab('panel')">📊 Panel</button>
        <button class="villa-tab" data-tab="chat" onclick="switchTab('chat')">💬 Chat</button>
    </div>

    <!-- ===================== PANEL TAB ===================== -->
    <div id="view-panel" class="tab-view active">
    <!-- Header with title and icons -->
    <div class="header">
        <span class="header-title">◆ Villa Code</span>
        <div class="header-icons">
            <button class="icon-btn" onclick="toggleSettings()" title="Settings">⚙️</button>
            <button class="icon-btn" onclick="toggleAccount()" title="Account">👤</button>
        </div>
        <!-- Corner badge for file count and cost estimate -->
        <div id="corner-badge" class="corner-badge" style="display: none;">
            <span id="badge-file-count" class="file-count">0 files</span>
            <span id="badge-cost" class="cost-info">$0.00</span>
            <span id="badge-model" class="model-tag">Default</span>
        </div>
    </div>
    
    <!-- Main Results Content -->
    <div class="main-content">
        <div class="section-header" style="display:flex;justify-content:space-between;align-items:center;">
            <span>📊 Summary</span>
            <span id="summary-token-balance" style="display:none;font-size:10px;font-weight:600;padding:1px 7px;border-radius:10px;background:var(--vscode-badge-background);color:var(--vscode-badge-foreground);letter-spacing:0;text-transform:none;"></span>
        </div>
        <div class="stats">
            <div class="stat-card"><div class="stat-value critical" id="count-critical">0</div><div class="stat-label">Critical</div></div>
            <div class="stat-card"><div class="stat-value major" id="count-major">0</div><div class="stat-label">Major</div></div>
            <div class="stat-card"><div class="stat-value minor" id="count-minor">0</div><div class="stat-label">Minor</div></div>
            <div class="stat-card"><div class="stat-value info" id="count-info">0</div><div class="stat-label">Info</div></div>
        </div>
        
        <div class="section-header">⚡ Quick Actions</div>
        <div class="quick-actions">
            <button class="primary" onclick="validateFile()">
                <span class="btn-icon">▶</span> Validate File
            </button>
            <button class="secondary" onclick="validateWorkspace()">
                <span class="btn-icon">📁</span> Validate Project
            </button>
        </div>
        
        <div class="section-header">🎯 Custom Validation</div>
        <div class="input-group">
            <input type="text" id="custom-files-input" placeholder="path/to/file.ts, another/file.js..." onkeypress="if(event.key==='Enter') validateCustomFiles()">
            <button onclick="validateCustomFiles()">Validate</button>
        </div>
        
        <div class="section-header">📋 Results</div>
        <div class="btn-row" style="margin-bottom: 12px;">
            <button class="secondary" onclick="copyAll()">📋 Copy All Issues</button>
        </div>
        <div id="issue-list" class="issue-list">
            <div class="empty-state">
                <div style="font-size: 32px; margin-bottom: 12px;">🔍</div>
                <div>No validation results yet</div>
                <div style="font-size: 11px; margin-top: 8px;">Open a file and click Validate</div>
            </div>
        </div>
        
        <!-- Inline Auth Required State -->
        <div id="main-auth-required" style="display: none; margin-top: 20px; padding: 16px; background: var(--vscode-input-background); border: 1px solid var(--vscode-panel-border); border-radius: 8px; text-align: center; position: relative;">
            <div style="position: absolute; top: 8px; right: 8px; cursor: pointer; font-size: 16px; opacity: 0.6;" onclick="hideInlineAuthRequired()" title="Close">✕</div>
            
            <!-- Side 1: Not Logged In -->
            <div id="main-auth-login-side" style="display: block;">
                <div style="font-size: 24px; margin-bottom: 8px;">🔒</div>
                <div style="font-size: 14px; font-weight: 600; margin-bottom: 4px;">Authentication Required</div>
                <div style="font-size: 11px; opacity: 0.7; margin-bottom: 12px;">Please login to perform AI validation</div>
                <div class="btn-row">
                    <button class="primary" onclick="login()">🔑 Login</button>
                    <button class="secondary" onclick="signup()">✨ Sign Up</button>
                </div>
            </div>
            
            <!-- Side 2: Logged In But No API Key -->
            <div id="main-auth-apikey-side" style="display: none;">
                <div style="font-size: 24px; margin-bottom: 8px;">🔑</div>
                <div style="font-size: 14px; font-weight: 600; margin-bottom: 4px;">API Key Required</div>
                <div style="font-size: 11px; opacity: 0.7; margin-bottom: 12px;">Add an API key to perform validations</div>
                
                <div style="margin-top: 12px; text-align: left;">
                    <select id="inline-api-provider" style="width: 100%; margin-bottom: 8px; padding: 6px; background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border); border-radius: 4px; font-size: 12px;" onchange="onInlineProviderChange()">
                        <option value="openai">OpenAI</option>
                        <option value="anthropic">Anthropic</option>
                        <option value="openrouter">OpenRouter</option>
                        <option value="google">Google</option>
                        <option value="azure">Azure</option>
                    </select>
                    
                    <input type="password" id="inline-api-key-input" placeholder="Enter your API key" style="width: 100%; margin-bottom: 8px; padding: 6px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); border-radius: 4px; font-size: 12px;">
                    
                    <button class="primary full-width" onclick="fetchInlineModels()" style="margin-bottom: 8px; width: 100%;">
                        🔍 Fetch Models
                    </button>
                    
                    <div id="inline-model-selection" style="display: none; margin-top: 8px;">
                        <select id="inline-model-select" style="width: 100%; margin-bottom: 8px; padding: 6px; background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border); border-radius: 4px; font-size: 12px;">
                            <option value="">Select a model...</option>
                        </select>
                        <button class="primary full-width" onclick="saveInlineApiKey()" style="width: 100%;">💾 Save & Continue</button>
                    </div>
                    
                    <div id="inline-api-key-error" style="display: none; color: var(--vscode-errorForeground); font-size: 11px; margin-top: 8px;"></div>
                    <div id="inline-api-key-loading" style="display: none; color: var(--vscode-descriptionForeground); font-size: 11px; margin-top: 8px;">⏳ Loading...</div>
                </div>
                
                <div style="margin-top: 12px; font-size: 11px; opacity: 0.7;">
                    Or <a href="#" onclick="openApiKeyPage(); return false;" style="color: var(--vscode-textLink-foreground);">open dashboard</a> to configure
                </div>
            </div>

            <!-- Side 3: Out of Credits -->
            <div id="main-auth-nocredits-side" style="display: none;">
                <div style="font-size: 24px; margin-bottom: 8px;">💳</div>
                <div style="font-size: 14px; font-weight: 600; margin-bottom: 4px;">Credits Exhausted</div>
                <div style="font-size: 11px; opacity: 0.7; margin-bottom: 16px;">You have no credits remaining. Subscribe to Pro or use your own API key to keep validating.</div>
                <div class="btn-row" style="flex-direction: column; gap: 8px;">
                    <button class="primary full-width" onclick="openSubscribePage()" style="width: 100%;">⬆️ Subscribe to Pro</button>
                    <button class="secondary full-width" onclick="showByokFromCredits()" style="width: 100%;">🔑 Bring Your Own Key</button>
                </div>
            </div>
        </div>
    </div>
    </div><!-- /#view-panel -->

    <!-- ===================== CHAT TAB ===================== -->
    <div id="view-chat" class="tab-view">
        <div class="chat-header">
            <button onclick="switchTab('panel')" title="Back to Panel">‹ Panel</button>
            <span class="chat-header-title" style="flex:1;"><span class="dot"></span>Villa Chat</span>
            <button onclick="chatNew()" title="New chat">＋</button>
            <button id="chat-history-btn" onclick="chatHistoryToggle()" title="Chat history" aria-label="Chat history"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg></button>
            <button onclick="chatClear()" title="Clear this view">Clear</button>
        </div>
        <!-- Saved conversations. Hidden until the clock icon is pressed. -->
        <div class="chat-history" id="chat-history" style="display:none;">
            <div class="chat-history-head">
                <span>Chat history</span>
                <button onclick="chatHistoryToggle()" title="Close">✕</button>
            </div>
            <div id="chat-history-list"></div>
        </div>
        <div class="chat-status" id="chat-status">…</div>
        <div class="chat-messages" id="chat-messages">
            <div class="chat-empty" id="chat-empty">
                <div class="big villa-orb">◆</div>
                <div>Talk to <b>Villa Code</b> — I can read, explain, and fix your code.</div>
                <div class="chat-hint">Type <code>/</code> for commands, or just ask. Try "review this file" or "scan the project".</div>
            </div>
        </div>
        <!-- Auth gate notice — mirrors the panel's gate, shown inside the chat tab. -->
        <div id="chat-auth-gate" style="display:none; margin:8px 12px; padding:12px; background:#1b1f36; border:1px solid rgba(255,255,255,0.14); border-radius:12px; text-align:center;">
            <div id="chat-auth-icon" style="font-size:22px; margin-bottom:6px;">🔒</div>
            <div id="chat-auth-text" style="font-size:12.5px; color:#e6e8f2; margin-bottom:12px;">Please log in to use Villa Chat.</div>
            <div style="display:flex; gap:8px; justify-content:center;">
                <button id="chat-auth-primary" onclick="chatAuthPrimary()" style="background:linear-gradient(135deg,#8b7bff,#5eead4); color:#0f1120; border:none; border-radius:8px; padding:7px 16px; font-weight:700; cursor:pointer;">Login</button>
                <button id="chat-auth-secondary" onclick="chatAuthSecondary()" style="background:transparent; color:#e6e8f2; border:1px solid rgba(255,255,255,0.14); border-radius:8px; padding:7px 16px; font-weight:600; cursor:pointer;">Sign Up</button>
            </div>
        </div>
        <div class="chat-composer-wrap">
            <div class="slash-menu" id="slash-menu">
                <div class="slash-menu-head">Villa Commands</div>
                <div id="slash-list"></div>
            </div>
            <div class="chat-composer">
                <textarea id="chat-input" rows="1" placeholder="Message Villa..."></textarea>
                <div class="chat-toolbar">
                    <button id="chat-slash" class="chat-tool-btn" onclick="slashToggle()" title="Commands">/</button>
                    <button id="chat-send" class="chat-send-btn" onclick="chatSend()" title="Send"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7z"/></svg></button>
                </div>
            </div>
        </div>
    </div>

    <!-- Settings Panel Overlay -->
    <div id="settings-panel" class="panel-overlay" onclick="closePanel(event, 'settings-panel')">
        <div class="panel" onclick="event.stopPropagation()">
            <div class="panel-header">
                <span class="panel-title">⚙️ Settings</span>
                <span class="panel-close" onclick="hidePanel('settings-panel')">✕</span>
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Auto Validate</span>
                    <span class="setting-desc">Validate on file save</span>
                </div>
                <div class="toggle" id="toggle-autoValidate" onclick="toggleSetting('autoValidate')"></div>
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Max Issues</span>
                    <span class="setting-desc">Limit displayed issues</span>
                </div>
                <input type="number" id="input-maxIssues" value="-1" onchange="updateNumber('maxIssues', this.value)">
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Max Files 💰</span>
                    <span class="setting-desc">Workspace limit (save tokens)</span>
                </div>
                <input type="number" id="input-workspaceMaxFiles" value="5" min="1" max="50" onchange="updateNumber('workspaceMaxFiles', this.value)">
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Local Only Mode</span>
                    <span class="setting-desc">Skip AI in workspace</span>
                </div>
                <div class="toggle" id="toggle-workspaceLocalOnly" onclick="toggleSetting('workspaceLocalOnly')"></div>
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Privacy Mode</span>
                </div>
                <select id="select-privacyMode" onchange="updateString('privacyMode', this.value)">
                    <option value="third-party-allowed">Third Party</option>
                    <option value="local-only">Local Only</option>
                    <option value="enterprise">Enterprise</option>
                </select>
            </div>
            <button class="secondary full-width" onclick="openFullSettings()">Open Full Settings</button>
        </div>
    </div>
    
    <!-- Account Panel Overlay -->
    <div id="account-panel" class="panel-overlay" onclick="closePanel(event, 'account-panel')">
        <div class="panel" onclick="event.stopPropagation()">
            <div class="panel-header">
                <span class="panel-title">👤 Account</span>
                <span class="panel-close" onclick="hidePanel('account-panel')">✕</span>
            </div>

            <!-- State 1: Not logged in -->
            <div id="auth-not-logged-in" style="display: block;">
                <div class="account-status">
                    <div class="status-dot offline"></div>
                    <span>Not logged in</span>
                </div>
                <div style="text-align: center; padding: 12px 0; opacity: 0.7; font-size: 11px;">
                    Login or create an account to use AI validation
                </div>
                <div class="btn-row" style="margin-bottom: 8px;">
                    <button class="primary" onclick="login()">🔑 Login</button>
                    <button class="secondary" onclick="signup()">✨ Sign Up</button>
                </div>
            </div>

            <!-- State 2: Logged in but no API key -->
            <div id="auth-no-api-key" style="display: none;">
                <div class="account-status">
                    <div class="status-dot online"></div>
                    <span>Logged in</span>
                </div>
                <div id="account-email-no-key" class="user-email"></div>
                <div style="text-align: center; padding: 12px 0; margin-top: 8px; background: var(--vscode-input-background); border: 1px solid var(--vscode-editorWarning-foreground); border-radius: 6px;">
                    <div style="font-size: 14px; margin-bottom: 4px;">🔑</div>
                    <div style="font-size: 12px; font-weight: 600;">API Key Required</div>
                    <div style="font-size: 10px; opacity: 0.7; margin-top: 4px;">Add an API key to perform validations</div>
                </div>
                
                <!-- Inline API Key Entry Form -->
                <div style="margin-top: 12px; padding: 12px; background: var(--vscode-input-background); border-radius: 6px;">
                    <div style="font-size: 11px; font-weight: 600; margin-bottom: 8px;">Configure Provider</div>
                    
                    <select id="api-provider" style="width: 100%; margin-bottom: 8px; padding: 6px; background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border); border-radius: 4px; font-size: 12px;" onchange="onProviderChange()">
                        <option value="openai">OpenAI</option>
                        <option value="anthropic">Anthropic</option>
                        <option value="openrouter">OpenRouter</option>
                        <option value="google">Google</option>
                        <option value="azure">Azure</option>
                    </select>
                    
                    <input type="password" id="api-key-input" placeholder="Enter your API key" style="width: 100%; margin-bottom: 8px; padding: 6px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); border-radius: 4px; font-size: 12px;">
                    
                    <button class="primary full-width" onclick="fetchModels()" style="margin-bottom: 8px;">
                        🔍 Fetch Models
                    </button>
                    
                    <div id="model-selection" style="display: none; margin-top: 8px;">
                        <select id="model-select" style="width: 100%; margin-bottom: 8px; padding: 6px; background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border); border-radius: 4px; font-size: 12px;">
                            <option value="">Select a model...</option>
                        </select>
                        <button class="primary full-width" onclick="saveApiKey()">💾 Save & Continue</button>
                    </div>
                    
                    <div id="api-key-error" style="display: none; color: var(--vscode-errorForeground); font-size: 11px; margin-top: 8px;"></div>
                    <div id="api-key-loading" style="display: none; color: var(--vscode-descriptionForeground); font-size: 11px; margin-top: 8px;">⏳ Loading...</div>
                </div>
                
                <button class="secondary full-width" onclick="openApiKeyPage()" style="margin-top: 8px;">🔑 Open Dashboard</button>
                <button class="secondary full-width" onclick="logout()" style="margin-top: 8px;">Logout</button>
            </div>

            <!-- State 3: Fully authenticated -->
            <div id="auth-authenticated" style="display: none;">
                <div class="account-status">
                    <div class="status-dot online"></div>
                    <span>Logged in</span>
                </div>
                <div id="account-email" class="user-email"></div>
                <div id="credit-balance-box" style="display:none; margin: 10px 0; padding: 10px 12px; background: var(--vscode-input-background); border: 1px solid var(--vscode-panel-border); border-radius: 6px;">
                    <div style="font-size: 10px; opacity: 0.6; margin-bottom: 2px; text-transform: uppercase; letter-spacing: 0.5px;">Credits</div>
                    <div style="display: flex; align-items: baseline; gap: 6px;">
                        <span id="credit-balance-value" style="font-size: 18px; font-weight: 700; color: var(--vscode-terminal-ansiGreen);">—</span>
                        <span style="font-size: 10px; opacity: 0.6;">credits</span>
                    </div>
                    <div id="credit-plan-label" style="font-size: 10px; opacity: 0.5; margin-top: 2px;"></div>
                </div>
                <button class="secondary full-width" onclick="logout()">Logout</button>
            </div>

            <button class="secondary full-width" onclick="refreshAuth()" style="margin-top: 8px;">Refresh</button>

            <div style="margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--vscode-panel-border);">
                <div class="guide-text">
                    <p><strong>🔍 Smart Validation</strong><br>AI-powered code analysis</p>
                    <p><strong>⚡ Auto-Fix</strong><br>One-click suggestions</p>
                    <p><strong>📊 Workspace</strong><br>Full project analysis</p>
                </div>
            </div>
        </div>
    </div>

    <script>
        const vscode = acquireVsCodeApi();
        let currentResults = null;
        let runs = [];

        // ===================== TAB SWITCHER (Panel | Chat) =====================
        function switchTab(name) {
            document.querySelectorAll('.villa-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
            document.getElementById('view-panel').classList.toggle('active', name === 'panel');
            document.getElementById('view-chat').classList.toggle('active', name === 'chat');
            // Chat runs as its own full-height screen — chat-mode hides the top
            // Panel|Chat switcher so nothing sits above the chat header.
            document.body.classList.toggle('chat-mode', name === 'chat');
            if (name === 'chat') {
                try { vscode.postMessage({ command: 'chatReady' }); } catch (e) {}
                const ci = document.getElementById('chat-input');
                if (ci) setTimeout(() => ci.focus(), 50);
            }
        }

        // ===================== CHAT TAB LOGIC =====================
        let chatStreamingBody = null, chatStreaming = false;
        // Chat auth gate — driven by the host's 'chatAuth' message, which carries
        // the SAME isAuthenticated/hasApiKey/outOfCredits the panel gate uses.
        let chatGate = { isAuthenticated: false, hasApiKey: false, outOfCredits: false, allowed: false };
        function chatApplyGate(g) {
            chatGate = {
                isAuthenticated: !!g.isAuthenticated,
                hasApiKey: !!g.hasApiKey,
                outOfCredits: !!g.outOfCredits,
                allowed: !!g.isAuthenticated && !!g.hasApiKey && !g.outOfCredits
            };
            const gate = document.getElementById('chat-auth-gate');
            const input = document.getElementById('chat-input');
            const sendBtn = document.getElementById('chat-send');
            const icon = document.getElementById('chat-auth-icon');
            const txt = document.getElementById('chat-auth-text');
            const primary = document.getElementById('chat-auth-primary');
            const secondary = document.getElementById('chat-auth-secondary');
            if (chatGate.allowed) {
                if (gate) gate.style.display = 'none';
                if (input) { input.disabled = false; input.placeholder = 'Message Villa...'; }
                if (sendBtn && !chatStreaming) sendBtn.disabled = false;
                return;
            }
            // Gated — show the matching notice and lock the composer. The send/stop
            // button stays enabled if something is already running — stopping a run
            // must always be possible, even if the gate changed mid-run (e.g. balance
            // ran out while scanning).
            if (gate) gate.style.display = 'block';
            if (input) { input.disabled = true; input.placeholder = 'Sign in to chat…'; }
            if (sendBtn && !chatStreaming) sendBtn.disabled = true;
            if (!chatGate.isAuthenticated) {
                if (icon) icon.textContent = '🔒';
                if (txt) txt.textContent = 'Please log in to use Villa Chat.';
                if (primary) { primary.textContent = '🔑 Login'; primary.style.display = ''; }
                if (secondary) { secondary.textContent = '✨ Sign Up'; secondary.style.display = ''; }
            } else if (!chatGate.hasApiKey) {
                if (icon) icon.textContent = '🔑';
                if (txt) txt.textContent = 'Add an API key to use Villa Chat.';
                if (primary) { primary.textContent = '🔑 Configure'; primary.style.display = ''; }
                if (secondary) { secondary.style.display = 'none'; }
            } else {
                if (icon) icon.textContent = '💳';
                if (txt) txt.textContent = 'Out of credits. Subscribe or add your own API key.';
                if (primary) { primary.textContent = '⬆️ Subscribe'; primary.style.display = ''; }
                if (secondary) { secondary.textContent = '🔑 Use Own Key'; secondary.style.display = ''; }
            }
        }
        function chatAuthPrimary() {
            if (!chatGate.isAuthenticated) vscode.postMessage({ command: 'login' });
            else if (!chatGate.hasApiKey) { vscode.postMessage({ command: 'showAccount' }); }
            else vscode.postMessage({ command: 'openSubscribePage' });
        }
        function chatAuthSecondary() {
            if (!chatGate.isAuthenticated) vscode.postMessage({ command: 'signup' });
            else vscode.postMessage({ command: 'showAccount' });
        }
        // Auto-scroll control. During a review (a "block") we suppress the
        // force-scroll-to-bottom so the results don't yank the view down; when the
        // block ends we jump to the START of the block so you can read top-to-bottom.
        var chatSuppressScroll = false, chatBlockAnchor = null;
        function chatScroll() {
            if (chatSuppressScroll) return;
            const m = document.getElementById('chat-messages');
            if (m) m.scrollTop = m.scrollHeight;
        }
        function chatRemoveEmpty() { const e = document.getElementById('chat-empty'); if (e) e.style.display = 'none'; }

        // ===== Inline payment card (rendered into the chat conversation) =====
        function renderChatPayCard(m) {
            chatRemoveEmpty();
            var mc = document.getElementById('chat-messages'); if (!mc) return;
            var old = document.getElementById('chat-pay-card'); if (old) old.remove();
            var bal = (m && typeof m.balanceUsd !== 'undefined') ? Number(m.balanceUsd).toFixed(2) : '0.00';
            var preset = 'flex:1;background:rgba(255,255,255,0.06);color:#e6e8f2;border:1px solid rgba(255,255,255,0.18);border-radius:8px;padding:7px 0;cursor:pointer;';
            var card = document.createElement('div');
            card.id = 'chat-pay-card';
            card.className = 'chat-msg assistant';
            card.innerHTML =
                '<div class="body" style="background:#1b1f36;border:1px solid rgba(255,255,255,0.14);">' +
                  '<div style="font-weight:700;margin-bottom:4px;">💳 Add validation credit</div>' +
                  '<div style="font-size:11.5px;opacity:0.7;margin-bottom:10px;">Balance $' + bal + '. Validate Full runs on credit — pay $2–$8.</div>' +
                  '<div style="display:flex;gap:6px;margin-bottom:10px;">' +
                    '<button type="button" onclick="chatPickPay(2)" style="' + preset + '">$2</button>' +
                    '<button type="button" onclick="chatPickPay(4)" style="' + preset + '">$4</button>' +
                    '<button type="button" onclick="chatPickPay(6)" style="' + preset + '">$6</button>' +
                    '<button type="button" onclick="chatPickPay(8)" style="' + preset + '">$8</button>' +
                  '</div>' +
                  '<input id="chat-pay-amount" type="number" min="2" max="8" step="1" value="8" style="width:100%;box-sizing:border-box;margin-bottom:10px;padding:7px 9px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:#0f1120;color:#e6e8f2;">' +
                  '<div id="chat-pay-status" style="font-size:11px;opacity:0.85;margin-bottom:8px;display:none;"></div>' +
                  '<div style="display:flex;gap:8px;">' +
                    '<button type="button" id="chat-pay-btn" onclick="chatSubmitPay()" style="flex:1;background:linear-gradient(135deg,#8b7bff,#5eead4);color:#0f1120;border:none;border-radius:8px;padding:8px;font-weight:700;cursor:pointer;">Pay</button>' +
                    '<button type="button" onclick="chatCancelPay()" style="background:transparent;color:#e6e8f2;border:1px solid rgba(255,255,255,0.2);border-radius:8px;padding:8px 12px;cursor:pointer;">Cancel</button>' +
                  '</div>' +
                '</div>';
            mc.appendChild(card);
            chatScroll();
        }
        function chatPickPay(a) { var i = document.getElementById('chat-pay-amount'); if (i) i.value = a; }
        function chatSubmitPay() {
            var i = document.getElementById('chat-pay-amount'); var a = Number(i && i.value);
            if (!(a >= 2 && a <= 8)) { updateChatPayCard({ text: 'Enter an amount between $2 and $8.', reenable: true }); return; }
            var b = document.getElementById('chat-pay-btn'); if (b) { b.disabled = true; b.textContent = 'Starting…'; }
            updateChatPayCard({ text: 'Opening payment…' });
            vscode.postMessage({ command: 'validationTopUp', amount: a });
        }
        function chatCancelPay() { var c = document.getElementById('chat-pay-card'); if (c) c.remove(); }
        function updateChatPayCard(m) {
            var st = document.getElementById('chat-pay-status'); if (st) { st.style.display = 'block'; st.textContent = m.text || ''; }
            if (m && m.done) { var c = document.getElementById('chat-pay-card'); if (c) c.remove(); }
            if (m && m.reenable) { var b = document.getElementById('chat-pay-btn'); if (b) { b.disabled = false; b.textContent = 'Pay'; } }
        }

        // ── /byok inline card — same shape as the pay card above, so BYOK entry
        // never has to jump the user out of chat into the Panel tab. Reuses the
        // panel's own fetchModels/saveApiKey round trip (chatFetchByokModels/
        // chatSaveByokKey below just wrap those with chat-scoped element ids so
        // the two forms never fight over the same DOM nodes).
        function renderChatByokCard() {
            chatRemoveEmpty();
            var mc = document.getElementById('chat-messages'); if (!mc) return;
            var old = document.getElementById('chat-byok-card'); if (old) old.remove();
            var card = document.createElement('div');
            card.id = 'chat-byok-card';
            card.className = 'chat-msg assistant';
            card.innerHTML =
                '<div class="body" style="background:#1b1f36;border:1px solid rgba(255,255,255,0.14);">' +
                  '<div style="font-weight:700;margin-bottom:4px;">🔑 Bring your own key</div>' +
                  '<div style="font-size:11.5px;opacity:0.7;margin-bottom:10px;">Use your own provider so validations do not draw from your Villa credits.</div>' +
                  '<select id="chat-byok-provider" onchange="chatResetByokModels()" style="width:100%;box-sizing:border-box;margin-bottom:8px;padding:7px 9px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:#0f1120;color:#e6e8f2;">' +
                    '<option value="openai">OpenAI</option>' +
                    '<option value="anthropic">Anthropic</option>' +
                    '<option value="openrouter" selected>OpenRouter</option>' +
                    '<option value="google">Google</option>' +
                    '<option value="azure">Azure</option>' +
                    '<option value="custom">OpenAI-compatible (custom URL)</option>' +
                  '</select>' +
                  '<input id="chat-byok-baseurl" type="text" placeholder="Base URL, e.g. https://tokenharbor.ai/v1" style="display:none;width:100%;box-sizing:border-box;margin-bottom:8px;padding:7px 9px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:#0f1120;color:#e6e8f2;">' +
                  '<input id="chat-byok-key" type="password" placeholder="Enter your API key" style="width:100%;box-sizing:border-box;margin-bottom:8px;padding:7px 9px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:#0f1120;color:#e6e8f2;">' +
                  '<button type="button" id="chat-byok-fetch-btn" onclick="chatFetchByokModels()" style="width:100%;background:linear-gradient(135deg,#8b7bff,#5eead4);color:#0f1120;border:none;border-radius:8px;padding:8px;font-weight:700;cursor:pointer;margin-bottom:8px;">🔍 Fetch Models</button>' +
                  '<div id="chat-byok-model-row" style="display:none;margin-bottom:8px;">' +
                    '<select id="chat-byok-model" style="width:100%;box-sizing:border-box;margin-bottom:8px;padding:7px 9px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:#0f1120;color:#e6e8f2;">' +
                      '<option value="">Select a model...</option>' +
                    '</select>' +
                    '<button type="button" id="chat-byok-save-btn" onclick="chatSaveByokKey()" style="width:100%;background:linear-gradient(135deg,#8b7bff,#5eead4);color:#0f1120;border:none;border-radius:8px;padding:8px;font-weight:700;cursor:pointer;">💾 Save & Continue</button>' +
                  '</div>' +
                  '<div id="chat-byok-status" style="font-size:11px;opacity:0.85;display:none;"></div>' +
                '</div>';
            mc.appendChild(card);
            chatScroll();
        }
        function chatByokStatus(text, isError) {
            var st = document.getElementById('chat-byok-status');
            if (!st) return;
            st.style.display = text ? 'block' : 'none';
            st.textContent = text || '';
            st.style.color = isError ? 'var(--vscode-errorForeground)' : '';
        }
        function chatResetByokModels() {
            var row = document.getElementById('chat-byok-model-row'); if (row) row.style.display = 'none';
            var custom = document.getElementById('chat-byok-provider').value === 'custom';
            var bu = document.getElementById('chat-byok-baseurl'); if (bu) bu.style.display = custom ? 'block' : 'none';
            chatByokStatus('');
        }
        function chatByokBaseUrl() {
            if (document.getElementById('chat-byok-provider').value !== 'custom') return '';
            var v = ((document.getElementById('chat-byok-baseurl') || {}).value || '').trim();
            while (v.length && v.charAt(v.length - 1) === '/') v = v.slice(0, -1);
            return v;
        }
        function chatFetchByokModels() {
            var provider = document.getElementById('chat-byok-provider').value;
            var apiKey = (document.getElementById('chat-byok-key').value || '').trim();
            if (!apiKey) { chatByokStatus('Please enter an API key', true); return; }
            var bu = chatByokBaseUrl().toLowerCase();
            if (provider === 'custom' && bu.indexOf('https://') !== 0 && bu.indexOf('http://') !== 0) { chatByokStatus('Enter the base URL (starting with https://)', true); return; }
            chatActiveByokRequest = 'fetch';
            chatByokStatus('⏳ Fetching models…');
            document.getElementById('chat-byok-model-row').style.display = 'none';
            vscode.postMessage({ command: 'fetchModels', provider: provider, apiKey: apiKey, baseUrl: chatByokBaseUrl() });
        }
        function chatSaveByokKey() {
            var provider = document.getElementById('chat-byok-provider').value;
            var apiKey = (document.getElementById('chat-byok-key').value || '').trim();
            var model = document.getElementById('chat-byok-model').value;
            if (!apiKey) { chatByokStatus('Please enter an API key', true); return; }
            if (!model) { chatByokStatus('Please select a model', true); return; }
            chatActiveByokRequest = 'save';
            var b = document.getElementById('chat-byok-save-btn'); if (b) { b.disabled = true; b.textContent = 'Saving…'; }
            chatByokStatus('');
            vscode.postMessage({ command: 'saveApiKey', provider: provider, apiKey: apiKey, model: model, source: 'chat', baseUrl: chatByokBaseUrl() });
        }
        function chatDisplayByokModels(models) {
            var row = document.getElementById('chat-byok-model-row');
            var select = document.getElementById('chat-byok-model');
            if (!row || !select) return;
            if (!models || !models.length) { chatByokStatus('No models found. Check your API key.', true); return; }
            select.innerHTML = '<option value="">Select a model...</option>';
            models.forEach(function (model) {
                var opt = document.createElement('option');
                opt.value = model; opt.textContent = model;
                select.appendChild(opt);
            });
            row.style.display = 'block';
            chatByokStatus('');
        }
        // The panel's inline-auth form posts the SAME 'fetchModels'/'saveApiKey' commands and
        // gets the SAME 'displayModels'/'modelFetchError' replies back — this flag is which of
        // the two forms (chat card vs panel) currently owns the in-flight request, so a reply
        // never gets rendered into the wrong one.
        var chatActiveByokRequest = null;
        // Animated "reply is coming" indicator — an assistant bubble with three dots.
        function chatShowTyping() {
            chatRemoveTyping();
            chatRemoveEmpty();
            var m = document.getElementById('chat-messages');
            if (!m) return;
            var wrap = document.createElement('div');
            wrap.className = 'chat-msg assistant';
            wrap.id = 'chat-typing-msg';
            wrap.innerHTML = '<div class="who">Villa</div><div class="body"><span class="chat-typing"><span></span><span></span><span></span></span></div>';
            m.appendChild(wrap);
            chatScroll();
        }
        function chatRemoveTyping() {
            var t = document.getElementById('chat-typing-msg');
            if (t && t.parentNode) t.parentNode.removeChild(t);
        }
        function chatAddMessage(role, text, cls) {
            chatRemoveEmpty();
            const m = document.getElementById('chat-messages');
            const wrap = document.createElement('div');
            wrap.className = 'chat-msg ' + (cls || role);
            const who = document.createElement('div'); who.className = 'who';
            who.textContent = role === 'user' ? 'You' : (cls === 'note' ? '' : 'Villa');
            const body = document.createElement('div'); body.className = 'body'; body.textContent = text;
            if (who.textContent) wrap.appendChild(who);
            wrap.appendChild(body); m.appendChild(wrap); chatScroll();
            return body;
        }
        function chatSend() {
            // While something is running, the send button IS the stop button.
            if (chatStreaming) { chatStop(); return; }
            const input = document.getElementById('chat-input');
            const text = input.value.trim();
            if (!text) return;
            // Client-side gate mirrors the host gate so a blocked user gets
            // immediate feedback instead of a silent no-op. The host re-checks.
            if (!chatGate.allowed) { chatApplyGate(chatGate); return; }
            input.value = ''; chatAutoGrow(input); slashHide();
            vscode.postMessage({ command: 'chatSend', text });
        }
        // Flips the send button between its two roles: while something is running it
        // IS the stop button (enabled, red, square icon); otherwise it's send again,
        // gated by auth/balance like normal.
        // Send/stop icons — inline SVGs so both render identically on every OS and
        // center perfectly in the button (text glyphs like ➤/■ sit on the font
        // baseline and drift off-center).
        const ICON_SEND = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7z"/></svg>';
        const ICON_STOP = '<svg width="10" height="10" viewBox="0 0 10 10"><rect x="0" y="0" width="10" height="10" rx="1.5" fill="currentColor"/></svg>';
        function chatSetSendMode(btn, mode) {
            if (!btn) btn = document.getElementById('chat-send');
            if (!btn) return;
            if (mode === 'stop') {
                btn.disabled = false;
                btn.classList.add('stop-mode');
                btn.title = 'Stop';
                btn.innerHTML = ICON_STOP;
            } else {
                btn.disabled = !chatGate.allowed;
                btn.classList.remove('stop-mode');
                btn.title = 'Send';
                btn.innerHTML = ICON_SEND;
            }
        }
        function chatStop() { vscode.postMessage({ command: 'chatStop' }); }
        function chatClear() { vscode.postMessage({ command: 'chatClear' }); }

        // ── Chat history drawer ──
        function chatHistoryToggle() {
            const d = document.getElementById('chat-history');
            if (!d) return;
            const showing = d.style.display !== 'none';
            d.style.display = showing ? 'none' : 'block';
            const b = document.getElementById('chat-history-btn');
            if (b) b.classList.toggle('history-open', !showing);
            if (!showing) vscode.postMessage({ command: 'chatHistory' });
        }
        function chatNew() {
            vscode.postMessage({ command: 'chatNew' });
            const d = document.getElementById('chat-history');
            if (d) d.style.display = 'none';
            const b = document.getElementById('chat-history-btn');
            if (b) b.classList.remove('history-open');
        }
        function chatOpenSession(id) {
            vscode.postMessage({ command: 'chatOpen', id: id });
            const d = document.getElementById('chat-history');
            if (d) d.style.display = 'none';
            const b = document.getElementById('chat-history-btn');
            if (b) b.classList.remove('history-open');
        }
        function chatDeleteSession(id, ev) {
            // Without this the row's own click handler also fires and opens the chat
            // we are deleting.
            if (ev) { ev.stopPropagation(); ev.preventDefault(); }
            vscode.postMessage({ command: 'chatDelete', id: id });
        }
        function chatAgo(ts) {
            const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
            if (s < 60) return 'just now';
            if (s < 3600) return Math.floor(s / 60) + 'm ago';
            if (s < 86400) return Math.floor(s / 3600) + 'h ago';
            if (s < 604800) return Math.floor(s / 86400) + 'd ago';
            return new Date(ts).toLocaleDateString();
        }
        function chatRenderHistory(m) {
            const list = document.getElementById('chat-history-list');
            if (!list) return;
            list.innerHTML = '';
            if (!m.enabled) {
                const e = document.createElement('div');
                e.className = 'chat-hist-empty';
                e.textContent = 'Chat history is unavailable in this window.';
                list.appendChild(e); return;
            }
            if (!m.sessions || !m.sessions.length) {
                const e = document.createElement('div');
                e.className = 'chat-hist-empty';
                e.textContent = 'No saved chats yet. Your conversation is saved as you talk.';
                list.appendChild(e); return;
            }
            m.sessions.forEach(function (s) {
                const row = document.createElement('div');
                row.className = 'chat-hist-item' + (s.active ? ' active' : '');
                row.onclick = function () { chatOpenSession(s.id); };

                const main = document.createElement('div'); main.className = 'chat-hist-main';
                // textContent, not innerHTML — a chat title is user text and must never
                // be able to inject markup into the view.
                const t = document.createElement('div'); t.className = 'chat-hist-title'; t.textContent = s.title;
                const meta = document.createElement('div'); meta.className = 'chat-hist-meta';
                meta.textContent = chatAgo(s.updatedAt) + ' · ' + s.turns + ' message' + (s.turns === 1 ? '' : 's') + (s.active ? ' · current' : '');
                main.appendChild(t); main.appendChild(meta);

                const del = document.createElement('button');
                del.className = 'chat-hist-del'; del.title = 'Delete chat';
                // Static markup (not user data), so innerHTML is safe here — and an SVG
                // renders consistently where emoji glyphs vary by OS.
                del.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
                del.onclick = function (ev) { chatDeleteSession(s.id, ev); };

                row.appendChild(main); row.appendChild(del);
                list.appendChild(row);
            });
        }
        function chatRestoreTurns(m) {
            const mm = document.getElementById('chat-messages');
            mm.innerHTML = '';
            const e = document.getElementById('chat-empty');
            if (e) { mm.appendChild(e); e.style.display = 'none'; }
            (m.turns || []).forEach(function (t) {
                chatAddMessage(t.role === 'User' ? 'user' : 'assistant', t.text);
            });
            chatScroll();
        }
        function chatAutoGrow(input) {
            var min = 40, max = 160;
            input.style.height = 'auto';
            input.style.height = Math.max(min, Math.min(input.scrollHeight, max)) + 'px';
            // Scrollbar only once the text grows past the Copilot-like max height.
            input.style.overflowY = input.scrollHeight > max ? 'auto' : 'hidden';
        }

        // ===================== SLASH COMMAND MENU (minimal, click-based) =====================
        // Re-implemented defensively — the previous version froze the webview.
        // Removed the fragile constructs: keydown interception/re-dispatch,
        // per-row mousedown listeners rebuilt on every keystroke, and the blur
        // timer. Now: build markup once with data-attrs, one delegated click
        // listener, and every DOM lookup guarded.
        // Generated from SLASH_COMMAND_SPECS on the host side — the menu, /help and the
        // dispatcher all read one registry, so they cannot drift apart again.
        var SLASH_COMMANDS = ${JSON.stringify(
            SLASH_COMMAND_SPECS.filter((s) => s.menu).map((s) => ({
                cmd: `/${s.cmd}`, ico: s.ico, desc: s.desc, arg: false, hint: `/${s.cmd}`,
            })),
        )};
        function slashHide() {
            var menu = document.getElementById('slash-menu');
            if (menu) menu.classList.remove('active');
        }
        function slashShow(filter) {
            var menu = document.getElementById('slash-menu');
            var list = document.getElementById('slash-list');
            if (!menu || !list) return;
            var matches = SLASH_COMMANDS.filter(function (c) { return c.cmd.indexOf(filter) === 0; });
            if (matches.length === 0) { slashHide(); return; }
            list.innerHTML = matches.map(function (c) {
                return '<div class="slash-item" data-hint="' + c.hint + '" data-arg="' + (c.arg ? '1' : '') + '">' +
                    '<div class="ico">' + c.ico + '</div>' +
                    '<div class="txt"><span class="cmd">' + c.cmd + '</span><span class="desc">' + c.desc + '</span></div>' +
                    '</div>';
            }).join('');
            menu.classList.add('active');
        }
        function slashPickEl(el) {
            var input = document.getElementById('chat-input');
            if (!input) return;
            var hint = el.getAttribute('data-hint') || '';
            var needsArg = el.getAttribute('data-arg') === '1';
            slashHide();
            input.value = hint;
            if (needsArg) { input.focus(); chatAutoGrow(input); }
            else { chatSend(); }
        }
        // The "/" toolbar button — pop the full command list open/closed.
        function slashToggle() {
            var menu = document.getElementById('slash-menu');
            if (!menu) return;
            if (menu.classList.contains('active')) slashHide();
            else slashShow('/');
        }
        (function initChatInput() {
            var input = document.getElementById('chat-input');
            if (!input) return;
            input.addEventListener('keydown', function (e) {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); chatSend(); }
            });
            input.addEventListener('input', function () {
                chatAutoGrow(input);
                var v = input.value;
                if (v.length > 0 && v.charAt(0) === '/' && v.indexOf(' ') === -1) slashShow(v.toLowerCase());
                else slashHide();
            });
            var list = document.getElementById('slash-list');
            if (list) list.addEventListener('mousedown', function (e) {
                var item = (e.target && e.target.closest) ? e.target.closest('.slash-item') : null;
                if (item) { e.preventDefault(); slashPickEl(item); }
            });
        })();
        // Dedicated listener for chat events (separate from the panel's handler).
        window.addEventListener('message', (event) => {
            const m = event.data;
            if (!m || typeof m.command !== 'string' || m.command.indexOf('chat') !== 0) return;
            const sendBtn = document.getElementById('chat-send');
            switch (m.command) {
                case 'chatStatus': document.getElementById('chat-status').textContent = m.text; break;
                case 'chatAuth': chatApplyGate(m); break;
                case 'chatOpenByokPanel':
                    switchTab('panel');
                    showInlineAuthRequired(true, false, false);
                    break;
                case 'chatBlockStart': {
                    // Remember where the block begins, then stop auto-scrolling.
                    var mb = document.getElementById('chat-messages');
                    chatBlockAnchor = mb ? mb.scrollHeight : 0;
                    chatSuppressScroll = true; break;
                }
                case 'chatBlockEnd': {
                    // Re-enable scrolling and land at the TOP of the block's results.
                    chatSuppressScroll = false;
                    var me = document.getElementById('chat-messages');
                    if (me && chatBlockAnchor != null) me.scrollTop = chatBlockAnchor;
                    chatBlockAnchor = null; break;
                }
                case 'chatUserMessage': chatAddMessage('user', m.text); break;
                case 'chatNote': chatAddMessage('assistant', m.text, 'note'); break;
                case 'chatShowPay': renderChatPayCard(m); break;
                case 'chatPayStatus': updateChatPayCard(m); break;
                case 'chatAssistantText': chatAddMessage('assistant', m.text); break;
                case 'chatStreamStart':
                    chatStreaming = true; chatSetSendMode(sendBtn, 'stop');
                    chatShowTyping(); chatStreamingBody = null; break;
                case 'chatStreamToken':
                    if (!chatStreamingBody) { chatRemoveTyping(); chatStreamingBody = chatAddMessage('assistant', ''); chatStreamingBody.classList.add('chat-cursor'); }
                    chatStreamingBody.textContent += m.token; chatScroll(); break;
                case 'chatStreamEnd':
                    if (chatStreamingBody) chatStreamingBody.classList.remove('chat-cursor');
                    if (m.aborted && chatStreamingBody) chatStreamingBody.textContent += ' …(stopped)';
                    chatStreamingBody = null;
                    // The engine handed the request to a Villa command: its reply is done,
                    // the turn is not — keep Stop and the typing indicator up.
                    if (m.handoff) { chatShowTyping(); break; }
                    chatStreaming = false; chatSetSendMode(sendBtn, 'send'); chatRemoveTyping();
                    break;
                case 'chatStreamError':
                    chatStreaming = false; chatSetSendMode(sendBtn, 'send'); chatRemoveTyping();
                    if (chatStreamingBody) { chatStreamingBody.classList.remove('chat-cursor'); chatStreamingBody.textContent += '\\n✖ ' + m.text; }
                    else chatAddMessage('assistant', '✖ ' + m.text, 'note');
                    chatStreamingBody = null; break;
                case 'chatCleared':
                    const mm = document.getElementById('chat-messages'); mm.innerHTML = '';
                    const e = document.getElementById('chat-empty'); if (e) { mm.appendChild(e); e.style.display = 'block'; } break;
                case 'chatHistoryList': chatRenderHistory(m); break;
                case 'chatRestore': chatRestoreTurns(m); break;
                case 'chatByokForm': renderChatByokCard(); break;
                case 'chatByokSaved': {
                    var byokCard = document.getElementById('chat-byok-card');
                    if (byokCard) byokCard.remove();
                    chatAddMessage('assistant', '✓ API key saved. Validations will now use your own provider.', 'note');
                    break;
                }
            }
        });
        
        // Panel toggles
        function toggleSettings() {
            const panel = document.getElementById('settings-panel');
            panel.classList.toggle('active');
        }
        
        function toggleAccount() {
            const panel = document.getElementById('account-panel');
            const willOpen = !panel.classList.contains('active');
            panel.classList.toggle('active');
            // When opening, ask the host to push fresh auth + credit state.
            // Without this, opens triggered purely from the webview (clicking
            // the account icon) would show stale auth state from the last time
            // updateAuthUI fired.
            if (willOpen) {
                try { vscode.postMessage({ command: 'refreshAuth' }); } catch {}
            }
        }
        
        let currentAuthState = { isAuthenticated: false, hasApiKey: false };
        
        function showInlineAuthRequired(isAuthenticated = false, hasApiKey = false, outOfCredits = false) {
            console.log('[Webview] showInlineAuthRequired: isAuthenticated=' + isAuthenticated + ', hasApiKey=' + hasApiKey + ', outOfCredits=' + outOfCredits);

            currentAuthState = { isAuthenticated, hasApiKey };

            // Hide main content
            document.getElementById('issue-list').style.display = 'none';
            document.querySelector('.stats').style.display = 'none';
            document.querySelector('.quick-actions').style.display = 'none';
            document.querySelector('.input-group').style.display = 'none';

            const authDiv = document.getElementById('main-auth-required');
            if (!authDiv) { return; }
            authDiv.style.display = 'block';

            const loginSide = document.getElementById('main-auth-login-side');
            const apiKeySide = document.getElementById('main-auth-apikey-side');
            const noCreditsSide = document.getElementById('main-auth-nocredits-side');

            // Hide all sides first
            if (loginSide) loginSide.style.display = 'none';
            if (apiKeySide) apiKeySide.style.display = 'none';
            if (noCreditsSide) noCreditsSide.style.display = 'none';

            if (outOfCredits) {
                console.log('[Webview] Showing out-of-credits side');
                if (noCreditsSide) noCreditsSide.style.display = 'block';
            } else if (isAuthenticated && !hasApiKey) {
                console.log('[Webview] Showing API key side');
                if (apiKeySide) apiKeySide.style.display = 'block';
            } else {
                console.log('[Webview] Showing login side');
                if (loginSide) loginSide.style.display = 'block';
            }
        }

        function openSubscribePage() {
            vscode.postMessage({ command: 'openSubscribePage' });
        }

        function showByokFromCredits() {
            // Switch to the BYOK entry side from the out-of-credits side
            const noCreditsSide = document.getElementById('main-auth-nocredits-side');
            const apiKeySide = document.getElementById('main-auth-apikey-side');
            if (noCreditsSide) noCreditsSide.style.display = 'none';
            if (apiKeySide) apiKeySide.style.display = 'block';
        }
        
        function hideInlineAuthRequired() {
            // Show normal UI
            document.getElementById('issue-list').style.display = 'block';
            document.querySelector('.stats').style.display = 'grid';
            document.querySelector('.quick-actions').style.display = 'grid';
            document.querySelector('.input-group').style.display = 'flex';
            
            // Hide auth required message
            const authDiv = document.getElementById('main-auth-required');
            authDiv.style.display = 'none';
        }
        
        function hidePanel(id) {
            document.getElementById(id).classList.remove('active');
        }
        
        function closePanel(event, id) {
            if (event.target.id === id) {
                hidePanel(id);
            }
        }
        
        // VS Code messages
        window.addEventListener('message', event => {
            const msg = event.data;
            switch (msg.command) {
                case 'setResult':
                    updateResults(msg.data, msg.appendToHistory);
                    break;
                case 'updateAuth':
                    updateAuthUI(msg.isAuthenticated, msg.hasApiKey, msg.user, msg.creditBalance, msg.plan);
                    break;
                case 'settingsData':
                    applySettings(msg.settings);
                    break;
                case 'updateDiscoveryInfo':
                    updateCornerBadge(msg.data);
                    break;
                case 'showAccountPanel':
                    toggleAccount();
                    break;
                case 'showInlineAuthRequired':
                    showInlineAuthRequired(msg.isAuthenticated, msg.hasApiKey, msg.outOfCredits);
                    break;
                case 'hideInlineAuthRequired':
                    hideInlineAuthRequired();
                    break;
                case 'showSettingsPanel':
                    toggleSettings();
                    break;
                case 'displayModels':
                    if (chatActiveByokRequest === 'fetch') {
                        chatActiveByokRequest = null;
                        chatDisplayByokModels(msg.models);
                    } else {
                        displayModels(msg.models);
                    }
                    break;
                case 'modelFetchError':
                    if (chatActiveByokRequest === 'fetch') {
                        chatActiveByokRequest = null;
                        chatByokStatus(msg.message || 'Failed to fetch models. Check your API key.', true);
                    } else {
                        showModelFetchError(msg.message);
                    }
                    break;
                case 'updateBalance':
                    updateBalance(msg.creditBalance, msg.plan);
                    break;
            }
        });
        
        vscode.postMessage({ command: 'ready' });
        
        // Corner badge update function
        function updateCornerBadge(info) {
            const badge = document.getElementById('corner-badge');
            const fileCountEl = document.getElementById('badge-file-count');
            const costEl = document.getElementById('badge-cost');
            const modelEl = document.getElementById('badge-model');
            
            if (!badge || !fileCountEl || !costEl || !modelEl) return;
            
            fileCountEl.textContent = info.fileCount + ' file' + (info.fileCount !== 1 ? 's' : '');
            costEl.textContent = '$' + info.estimatedCost.toFixed(2);
            
            const modelName = info.costBreakdown?.description || info.model || 'Default';
            modelEl.textContent = modelName.length > 15 ? modelName.substring(0, 15) + '...' : modelName;
            
            badge.style.display = 'flex';
            
            // Auto-hide after 30 seconds or keep visible during validation
            setTimeout(() => {
                // Only hide if no validation is in progress
                if (!document.querySelector('.validation-progress')) {
                    badge.style.display = 'none';
                }
            }, 30000);
        }
        
        // Results functions
        function updateResults(results, appendToHistory) {
            const normalized = results || {};
            const issues = Array.isArray(normalized.issues) ? normalized.issues : [];
            
            if (!appendToHistory) runs = [];
            runs.unshift({
                timestamp: Date.now(),
                fileName: normalized.fileName || normalized.metadata?.fileName || '',
                issues: issues
            });
            if (runs.length > 10) runs = runs.slice(0, 10);
            
            currentResults = normalized;
            
            // Update stats
            const counts = { critical: 0, major: 0, minor: 0, info: 0 };
            issues.forEach(i => {
                const s = (i.severity || 'info').toLowerCase();
                if (s === 'critical') counts.critical++;
                else if (s === 'major') counts.major++;
                else if (s === 'minor') counts.minor++;
                else counts.info++;
            });
            document.getElementById('count-critical').textContent = counts.critical;
            document.getElementById('count-major').textContent = counts.major;
            document.getElementById('count-minor').textContent = counts.minor;
            document.getElementById('count-info').textContent = counts.info;
            
            // Render issues
            const container = document.getElementById('issue-list');
            if (issues.length === 0) {
                container.innerHTML = '<div class="empty-state"><div style="font-size: 32px; margin-bottom: 12px;">✅</div><div>No issues found!</div></div>';
                return;
            }
            
            container.innerHTML = issues.map(issue => {
                const severity = (issue.severity || 'info').toLowerCase();
                const line = issue.range?.startLine || issue.line || 1;
                const file = issue.fileName?.split('/').pop() || '';
                return '<div class="issue-item" onclick="gotoIssue(' + line + ', ' + (issue.range?.startCol || issue.column || 1) + ', ' + JSON.stringify(issue.fileName || '').replace(/"/g, '&quot;') + ')">' +
                    '<div class="issue-header"><span class="issue-severity ' + severity + '">' + severity + '</span><span style="font-size:10px;opacity:0.6;">' + (issue.source || 'Villa') + '</span></div>' +
                    '<div class="issue-message">' + (issue.message || '').replace(/</g, '&lt;') + '</div>' +
                    '<div class="issue-meta">' + (file ? file + ' — ' : '') + 'Line ' + line + '</div>' +
                    '</div>';
            }).join('');
        }
        
        function gotoIssue(line, col, fileName) {
            vscode.postMessage({
                command: 'gotoIssue',
                line: line,
                column: col,
                fileName: fileName || currentResults?.metadata?.fileName || ''
            });
        }
        
        function copyAll() {
            const newest = runs[0];
            if (!newest || !newest.issues.length) return;
            vscode.postMessage({
                command: 'copyAllIssuesToClipboard',
                issues: newest.issues,
                fileName: newest.fileName
            });
        }
        
        function validateFile() {
            vscode.postMessage({ command: 'validateFile' });
        }
        
        function validateWorkspace() {
            vscode.postMessage({ command: 'validateWorkspace' });
        }
        
        function validateCustomFiles() {
            const input = document.getElementById('custom-files-input');
            const filePaths = input.value.trim();
            if (!filePaths) {
                return;
            }
            vscode.postMessage({ command: 'validateCustomFiles', filePaths: filePaths });
            input.value = '';
        }
        
        // Account functions
        function login() {
            vscode.postMessage({ command: 'login' });
        }
        
        function signup() {
            vscode.postMessage({ command: 'signup' });
        }
        
        function logout() {
            vscode.postMessage({ command: 'logout' });
        }
        
        function refreshAuth() {
            vscode.postMessage({ command: 'refreshAuth' });
        }
        
        function openApiKeyPage() {
            vscode.postMessage({ command: 'openApiKeyPage' });
        }
        
        function onProviderChange() {
            // Reset model selection when provider changes
            document.getElementById('model-selection').style.display = 'none';
            document.getElementById('api-key-error').style.display = 'none';
        }
        
        function onInlineProviderChange() {
            // Reset model selection when provider changes
            document.getElementById('inline-model-selection').style.display = 'none';
            document.getElementById('inline-api-key-error').style.display = 'none';
        }
        
        async function fetchInlineModels() {
            const provider = document.getElementById('inline-api-provider').value;
            const apiKey = document.getElementById('inline-api-key-input').value.trim();
            const errorDiv = document.getElementById('inline-api-key-error');
            const loadingDiv = document.getElementById('inline-api-key-loading');
            const modelSelection = document.getElementById('inline-model-selection');
            
            if (!apiKey) {
                errorDiv.textContent = 'Please enter an API key';
                errorDiv.style.display = 'block';
                return;
            }
            
            errorDiv.style.display = 'none';
            loadingDiv.style.display = 'block';
            modelSelection.style.display = 'none';
            
            // Send message to VS Code to fetch models
            vscode.postMessage({ 
                command: 'fetchModels', 
                provider: provider,
                apiKey: apiKey
            });
        }
        
        function displayInlineModels(models) {
            const loadingDiv = document.getElementById('inline-api-key-loading');
            const modelSelection = document.getElementById('inline-model-selection');
            const modelSelect = document.getElementById('inline-model-select');
            const errorDiv = document.getElementById('inline-api-key-error');
            
            loadingDiv.style.display = 'none';
            
            if (!models || models.length === 0) {
                errorDiv.textContent = 'No models found. Check your API key.';
                errorDiv.style.display = 'block';
                return;
            }
            
            // Populate model dropdown
            modelSelect.innerHTML = '<option value="">Select a model...</option>';
            models.forEach(model => {
                const option = document.createElement('option');
                option.value = model;
                option.textContent = model;
                modelSelect.appendChild(option);
            });
            
            modelSelection.style.display = 'block';
            errorDiv.style.display = 'none';
        }
        
        function showInlineModelFetchError(message) {
            const loadingDiv = document.getElementById('inline-api-key-loading');
            const errorDiv = document.getElementById('inline-api-key-error');
            const modelSelection = document.getElementById('inline-model-selection');
            
            loadingDiv.style.display = 'none';
            modelSelection.style.display = 'none';
            errorDiv.textContent = message || 'Failed to fetch models. Check your API key.';
            errorDiv.style.display = 'block';
        }
        
        function saveInlineApiKey() {
            const provider = document.getElementById('inline-api-provider').value;
            const apiKey = document.getElementById('inline-api-key-input').value.trim();
            const model = document.getElementById('inline-model-select').value;
            const errorDiv = document.getElementById('inline-api-key-error');
            
            if (!apiKey) {
                errorDiv.textContent = 'Please enter an API key';
                errorDiv.style.display = 'block';
                return;
            }
            
            if (!model) {
                errorDiv.textContent = 'Please select a model';
                errorDiv.style.display = 'block';
                return;
            }
            
            errorDiv.style.display = 'none';
            
            // Send message to VS Code to save the provider settings
            vscode.postMessage({ 
                command: 'saveApiKey', 
                provider: provider,
                apiKey: apiKey,
                model: model
            });
        }
        
        async function fetchModels() {
            const provider = document.getElementById('api-provider').value;
            const apiKey = document.getElementById('api-key-input').value.trim();
            const errorDiv = document.getElementById('api-key-error');
            const loadingDiv = document.getElementById('api-key-loading');
            const modelSelection = document.getElementById('model-selection');
            
            if (!apiKey) {
                errorDiv.textContent = 'Please enter an API key';
                errorDiv.style.display = 'block';
                return;
            }
            
            errorDiv.style.display = 'none';
            loadingDiv.style.display = 'block';
            modelSelection.style.display = 'none';
            
            // Send message to VS Code to fetch models
            vscode.postMessage({ 
                command: 'fetchModels', 
                provider: provider,
                apiKey: apiKey
            });
        }
        
        function displayModels(models) {
            const loadingDiv = document.getElementById('api-key-loading');
            const modelSelection = document.getElementById('model-selection');
            const modelSelect = document.getElementById('model-select');
            const errorDiv = document.getElementById('api-key-error');
            
            loadingDiv.style.display = 'none';
            
            if (!models || models.length === 0) {
                errorDiv.textContent = 'No models found. Check your API key.';
                errorDiv.style.display = 'block';
                return;
            }
            
            // Populate model dropdown
            modelSelect.innerHTML = '<option value="">Select a model...</option>';
            models.forEach(model => {
                const option = document.createElement('option');
                option.value = model;
                option.textContent = model;
                modelSelect.appendChild(option);
            });
            
            modelSelection.style.display = 'block';
            errorDiv.style.display = 'none';
        }
        
        function showModelFetchError(message) {
            const loadingDiv = document.getElementById('api-key-loading');
            const errorDiv = document.getElementById('api-key-error');
            const modelSelection = document.getElementById('model-selection');
            
            loadingDiv.style.display = 'none';
            modelSelection.style.display = 'none';
            errorDiv.textContent = message || 'Failed to fetch models. Check your API key.';
            errorDiv.style.display = 'block';
        }
        
        function saveApiKey() {
            const provider = document.getElementById('api-provider').value;
            const apiKey = document.getElementById('api-key-input').value.trim();
            const model = document.getElementById('model-select').value;
            const errorDiv = document.getElementById('api-key-error');
            
            if (!apiKey) {
                errorDiv.textContent = 'Please enter an API key';
                errorDiv.style.display = 'block';
                return;
            }
            
            if (!model) {
                errorDiv.textContent = 'Please select a model';
                errorDiv.style.display = 'block';
                return;
            }
            
            errorDiv.style.display = 'none';
            
            // Send message to VS Code to save the provider settings
            vscode.postMessage({ 
                command: 'saveApiKey', 
                provider: provider,
                apiKey: apiKey,
                model: model
            });
        }
        
        function updateBalance(creditBalance, plan) {
            const summaryBadge = document.getElementById('summary-token-balance');
            if (summaryBadge && creditBalance !== null && creditBalance !== undefined) {
                summaryBadge.textContent = creditBalance.toLocaleString() + ' credits';
                summaryBadge.style.display = 'inline-block';
                summaryBadge.style.background = creditBalance < 5
                    ? 'var(--vscode-errorForeground)' : 'var(--vscode-badge-background)';
                summaryBadge.style.color = creditBalance < 5
                    ? 'white' : 'var(--vscode-badge-foreground)';
            }
            const balanceBox = document.getElementById('credit-balance-box');
            const balanceVal = document.getElementById('credit-balance-value');
            const planLabel = document.getElementById('credit-plan-label');
            if (balanceVal && creditBalance !== null && creditBalance !== undefined) {
                if (balanceBox) balanceBox.style.display = 'block';
                balanceVal.textContent = creditBalance.toLocaleString();
                balanceVal.style.color = creditBalance < 5
                    ? 'var(--vscode-errorForeground)' : 'var(--vscode-terminal-ansiGreen)';
                if (planLabel && plan) {
                    planLabel.textContent = plan.charAt(0).toUpperCase() + plan.slice(1) + ' plan';
                }
            }
        }

        function updateAuthUI(isAuthenticated, hasApiKey, user, creditBalance, plan) {
            // Update inline token badge next to SUMMARY heading
            const summaryBadge = document.getElementById('summary-token-balance');
            if (summaryBadge) {
                if (isAuthenticated && creditBalance !== null && creditBalance !== undefined) {
                    summaryBadge.textContent = creditBalance.toLocaleString() + ' credits';
                    summaryBadge.style.display = 'inline-block';
                    summaryBadge.style.background = creditBalance < 5
                        ? 'var(--vscode-errorForeground)'
                        : 'var(--vscode-badge-background)';
                    summaryBadge.style.color = creditBalance < 5
                        ? 'white'
                        : 'var(--vscode-badge-foreground)';
                } else {
                    summaryBadge.style.display = 'none';
                }
            }

            // If fully authenticated, dismiss the inline auth overlay only — never force-close panels
            if (isAuthenticated && hasApiKey) {
                hideInlineAuthRequired();
            } else if (isAuthenticated && !hasApiKey) {
                // If logged in but missing key, make sure the overlay is showing the key side
                showInlineAuthRequired(true, false, false);
            }

            const notLoggedIn = document.getElementById('auth-not-logged-in');
            const noApiKey = document.getElementById('auth-no-api-key');
            const authenticated = document.getElementById('auth-authenticated');

            // Hide all states first
            if (notLoggedIn) notLoggedIn.style.display = 'none';
            if (noApiKey) noApiKey.style.display = 'none';
            if (authenticated) authenticated.style.display = 'none';

            if (!isAuthenticated) {
                // State 1: Not logged in
                if (notLoggedIn) notLoggedIn.style.display = 'block';
            } else if (!hasApiKey) {
                // State 2: Logged in but no API key
                if (noApiKey) noApiKey.style.display = 'block';
                const emailEl = document.getElementById('account-email-no-key');
                if (emailEl && user) {
                    emailEl.textContent = user.email || user.name || 'User';
                }
            } else {
                // State 3: Fully authenticated
                if (authenticated) authenticated.style.display = 'block';
                const emailEl = document.getElementById('account-email');
                if (emailEl && user) {
                    emailEl.textContent = user.email || user.name || 'User';
                }
                // Show credit balance if available
                const balanceBox = document.getElementById('credit-balance-box');
                const balanceVal = document.getElementById('credit-balance-value');
                const planLabel = document.getElementById('credit-plan-label');
                if (balanceBox && balanceVal && creditBalance !== null && creditBalance !== undefined) {
                    balanceBox.style.display = 'block';
                    balanceVal.textContent = creditBalance.toLocaleString();
                    if (planLabel && plan) {
                        planLabel.textContent = plan.charAt(0).toUpperCase() + plan.slice(1) + ' plan';
                    }
                    // Turn red when low
                    balanceVal.style.color = creditBalance < 5
                        ? 'var(--vscode-errorForeground)'
                        : 'var(--vscode-terminal-ansiGreen)';
                }
            }
        }
        
        // Settings functions
        function toggleSetting(key) {
            const el = document.getElementById('toggle-' + key);
            const newValue = !el.classList.contains('active');
            el.classList.toggle('active');
            vscode.postMessage({ command: 'updateSetting', key: key, value: newValue });
        }
        
        function updateNumber(key, value) {
            vscode.postMessage({ command: 'updateSetting', key: key, value: parseInt(value) });
        }
        
        function updateString(key, value) {
            vscode.postMessage({ command: 'updateSetting', key: key, value: value });
        }
        
        function openFullSettings() {
            vscode.postMessage({ command: 'openSettings' });
        }
        
        function applySettings(settings) {
            if (settings.autoValidate) document.getElementById('toggle-autoValidate').classList.add('active');
            if (settings.workspaceLocalOnly) document.getElementById('toggle-workspaceLocalOnly').classList.add('active');
            document.getElementById('input-maxIssues').value = settings.maxIssues;
            document.getElementById('input-workspaceMaxFiles').value = settings.workspaceMaxFiles;
            document.getElementById('select-privacyMode').value = settings.privacyMode;
        }
    </script>
</body>
</html>`;
    }
}
