import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { Readable, Writable } from 'stream';
import { ClientSideConnection, ndJsonStream } from '@agentclientprotocol/sdk';
import type * as acp from '@agentclientprotocol/sdk';

/**
 * Runs one chat act-mode turn over the real Agent Client Protocol instead of plain-text
 * stdout scraping, so a shell-command request can actually pause and wait for a decision.
 *
 * Why this exists: `cline`'s plain-text/piped mode (what a non-TTY spawn always selects)
 * has NO mechanism to answer a `"command"` ask — it writes one stderr warning and hangs
 * forever. The only real permission round-trip anywhere in the CLI is ACP's
 * `session/request_permission`, which requires a live, bidirectional stdio JSON-RPC
 * connection (`--acp`) rather than a spawn-and-collect-stdout pattern. The previous
 * approach (`--auto-approve false` + polling for `.request.json`/`.decision.json` files)
 * never worked: that protocol does not exist anywhere in the real Cline source — it was a
 * design assumption written as a "contract test," never checked against real source.
 *
 * `ClientSideConnection` (from the same `@agentclientprotocol/sdk` this CLI itself depends
 * on) does the JSON-RPC framing/correlation; this class only supplies the two REQUIRED
 * `Client` methods (`requestPermission`, `sessionUpdate`) plus the spawn/lifecycle glue.
 * Confirmed by reading `ClineAgent.ts`: it never calls the OPTIONAL `Client` methods
 * (`writeTextFile`/`readTextFile`/`createTerminal`) — file and shell I/O happen directly
 * via Node inside the CLI process regardless of transport, so ACP is purely the
 * streaming + permission channel here.
 */

/** Ask kinds that need a human decision — mirrors PERMISSION_REQUIRING_ASK_TYPES in the
 *  CLI's own permissionHandler.ts, expressed via ACP's normalized ToolCall.kind instead of
 *  Cline-internal tool-name strings. `execute` is the shell-command case; the others cover
 *  the same "the AI wants to do something outside plain text generation" category. */
const GATED_TOOL_KINDS = new Set(['execute', 'other']);

export interface AcpTurnResult {
    ok: boolean;
    text: string;
    error: string;
}

export class AcpChatSession {
    private child: ChildProcessWithoutNullStreams | undefined;
    private conn: ClientSideConnection | undefined;
    /** requestId -> resolver, so a webview click can answer a specific pending ACP call. */
    private pending = new Map<string, (approved: boolean) => void>();
    private full = '';
    private stallTimer: ReturnType<typeof setTimeout> | undefined;
    private maxTimer: ReturnType<typeof setTimeout> | undefined;
    private settled = false;
    /** Set by stop() before killing the child, so any permission resolver still in flight
     *  reports ACP's real `cancelled` outcome instead of being read as a user "Deny". */
    private stopping = false;
    /** How many requestPermission calls are currently awaiting a human click — the stall
     *  timer must not fire while this is > 0, since a person can take arbitrarily long to
     *  decide and that is never a sign the child process itself has stopped responding. */
    private awaitingHuman = 0;

    constructor(
        private readonly command: string,
        private readonly prefixArgs: string[],
        private readonly cwd: string,
        private readonly stallTimeoutMs: number,
        private readonly maxRunMs: number,
        private readonly onToken: (token: string) => void,
        private readonly onApprovalRequest: (id: string, toolName: string, cmdText: string) => void,
    ) {}

    /** Resolve a pending permission request — called from handleChatApprovalResponse when
     *  the user clicks Allow/Deny on the webview card. No-ops if the id is unknown (e.g.
     *  the run already ended and auto-resolved it). */
    respond(id: string, approved: boolean): void {
        const resolve = this.pending.get(id);
        if (!resolve) return;
        this.pending.delete(id);
        resolve(approved);
    }

    /** Kill the child and cancel every outstanding permission request, mirroring the old
     *  stopChatApprovalWatcher()'s "deny anything unanswered when the run ends" behavior —
     *  but using ACP's real `cancelled` outcome instead of a synthesized denial. */
    stop(): void {
        this.stopping = true;
        for (const resolve of this.pending.values()) resolve(false);
        this.pending.clear();
        if (this.child) { try { this.child.kill(); } catch { /* ignore */ } }
    }

    run(prompt: string): Promise<AcpTurnResult> {
        return new Promise((resolve) => {
            const finish = (ok: boolean, error = '') => {
                if (this.settled) return;
                this.settled = true;
                if (this.stallTimer) clearTimeout(this.stallTimer);
                if (this.maxTimer) clearTimeout(this.maxTimer);
                for (const r of this.pending.values()) r(false);
                this.pending.clear();
                resolve({ ok, text: this.full, error });
            };

            let child: ChildProcessWithoutNullStreams;
            try {
                child = spawn(this.command, [...this.prefixArgs, '--acp'], {
                    cwd: this.cwd,
                    stdio: ['pipe', 'pipe', 'pipe'],
                    windowsHide: true,
                });
            } catch (err: any) {
                finish(false, `${err?.code || ''} ${err?.message || err}`);
                return;
            }
            this.child = child;

            // ACP redirects the CLI's own console output to stderr (stdout is reserved for
            // JSON-RPC frames) — surface it the same way runChatOnce treats stderr: it only
            // resets the stall timer, never feeds the visible reply text.
            child.stderr?.on('data', () => this.armStallTimer());
            child.on('error', (err: any) => finish(false, `${err?.code || ''} ${err?.message || err}`));
            child.on('close', (code) => {
                this.child = undefined;
                if (!this.settled) {
                    finish(
                        this.full.trim().length > 0,
                        this.full.trim().length > 0 ? '' : `(no reply from Villa Code — process exited ${code ?? ''})`.trim(),
                    );
                }
            });

            this.maxTimer = setTimeout(() => {
                if (this.settled) return;
                try { child.kill(); } catch { /* ignore */ }
                finish(false, `Villa Code run exceeded ${Math.round(this.maxRunMs / 60000)} minutes — run stopped.`);
            }, this.maxRunMs);
            this.armStallTimer();

            const outputStream = Writable.toWeb(child.stdin);
            const inputStream = Readable.toWeb(child.stdout);
            const stream = ndJsonStream(outputStream as any, inputStream as any);

            this.conn = new ClientSideConnection((_agent) => ({
                requestPermission: (params) => this.handlePermissionRequest(params),
                sessionUpdate: async (params) => this.handleSessionUpdate(params),
            }), stream);

            void this.driveTurn(prompt).then(
                (stopReason) => finish(true, stopReason === 'cancelled' ? 'cancelled' : ''),
                (err) => finish(false, err?.message || String(err)),
            );
        });
    }

    private armStallTimer(): void {
        if (this.awaitingHuman > 0) {
            // A pending Allow/Deny card is not a hang — never arm the stall timer while one
            // is outstanding, and drop any timer that was already running.
            if (this.stallTimer) { clearTimeout(this.stallTimer); this.stallTimer = undefined; }
            return;
        }
        if (this.stallTimer) clearTimeout(this.stallTimer);
        this.stallTimer = setTimeout(() => {
            if (this.settled) return;
            try { this.child?.kill(); } catch { /* ignore */ }
        }, this.stallTimeoutMs);
    }

    private async driveTurn(prompt: string): Promise<acp.StopReason> {
        const conn = this.conn!;
        await conn.initialize({ protocolVersion: 1, clientCapabilities: {} });
        const session = await conn.newSession({ cwd: this.cwd, mcpServers: [] });
        const result = await conn.prompt({
            sessionId: session.sessionId,
            prompt: [{ type: 'text', text: prompt }],
        });
        return result.stopReason;
    }

    private async handleSessionUpdate(params: acp.SessionNotification): Promise<void> {
        this.armStallTimer();
        const u = params.update;
        if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') {
            this.full += u.content.text;
            this.onToken(u.content.text);
        }
    }

    private handlePermissionRequest(params: acp.RequestPermissionRequest): Promise<acp.RequestPermissionResponse> {
        this.armStallTimer();
        const kind = String(params.toolCall?.kind || '');
        const allowOnce = (): acp.RequestPermissionResponse => ({ outcome: { outcome: 'selected', optionId: 'allow_once' } });

        if (!GATED_TOOL_KINDS.has(kind)) {
            // Reads/edits/etc. — auto-approve instantly, same posture as the old
            // CHAT_SAFE_TOOLS/CHAT_EDIT_TOOLS sets, now driven by ACP's own normalized kind
            // instead of guessing at Cline-internal tool-name strings.
            return Promise.resolve(allowOnce());
        }

        return new Promise((resolve) => {
            const id = params.toolCall?.toolCallId || `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const title = params.toolCall?.title || kind;
            const cmdText = String((params.toolCall?.rawInput as any)?.command ?? title);
            this.awaitingHuman++;
            this.armStallTimer();
            this.pending.set(id, (approved) => {
                this.awaitingHuman--;
                this.armStallTimer();
                resolve({
                    outcome: (this.settled || this.stopping)
                        ? { outcome: 'cancelled' }
                        : { outcome: 'selected', optionId: approved ? 'allow_once' : 'reject_once' },
                });
            });
            this.onApprovalRequest(id, kind, cmdText);
        });
    }
}
