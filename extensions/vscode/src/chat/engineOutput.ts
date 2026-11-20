/**
 * Reading what the engine prints. Pure (no `vscode` import) so the test suite can feed
 * it real captured output.
 *
 * Two engine generations speak different --json dialects:
 *   legacy (2.x): one object per line with `say` = text | tool | command | completion_result …,
 *                 cost inside `api_req_started` payloads.
 *   v3 (3.x):     `{type:"agent_event", event:{type:"content_start" | "content_end" | "usage" | "done" …}}`
 *                 plus one final `{type:"run_result", aggregateUsage:{totalCost}}`.
 * Both are handled, so either build can be on the user's machine.
 */

/**
 * Strip ANSI/VT control sequences from terminal output.
 *
 * The engine colours its plain-mode output for a TTY (\x1b[36m, \x1b[0m, cursor moves,
 * etc.). In a webview those bytes render as literal garbage — "[36m", "[0m", stray "m"s.
 */
export function stripAnsi(input: string): string {
    if (!input) return '';
    return input
        // CSI: ESC [ params... final
        .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
        // OSC: ESC ] ... terminated by BEL or ESC backslash
        .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
        // Any other ESC-prefixed two-byte sequence
        .replace(/\x1b[@-Z\\-_]/g, '')
        // Stray C0 control chars except tab/newline/carriage-return
        // eslint-disable-next-line no-control-regex
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
}

/** Workspace-relative-looking path for a status line. */
function shortTarget(p: unknown): string {
    return String(p || '').replace(/\\/g, '/');
}

/** One v3 tool call → a status line, or '' for calls the user need not see. */
function renderV3ToolCall(name: string, input: any): string {
    switch (name) {
        case 'read_files': {
            const files = Array.isArray(input?.files) ? input.files : [];
            const paths = files.map((f: any) => shortTarget(typeof f === 'string' ? f : f?.path)).filter(Boolean);
            return paths.length ? `  ↳ read ${paths.join(', ')}\n` : '  ↳ read\n';
        }
        case 'editor': case 'apply_patch': {
            const target = shortTarget(input?.path);
            return target ? `  ↳ edited ${target}\n` : '  ↳ edited\n';
        }
        case 'run_commands': {
            const cmds = Array.isArray(input?.commands) ? input.commands : [];
            const shown = cmds
                .map((c: any) => (typeof c === 'string' ? c : [c?.command, ...(c?.args || [])].filter(Boolean).join(' ')))
                .filter(Boolean);
            return shown.length ? shown.map((c: string) => `  $ ${c}\n`).join('') : '';
        }
        case 'search_codebase': {
            const q = Array.isArray(input?.queries) ? input.queries.join(', ') : String(input?.query || '');
            return q ? `  ↳ searched ${q}\n` : '  ↳ searched\n';
        }
        case 'submit_and_exit':
            return ''; // the `done` event carries the summary
        default:
            return `  ↳ ${name.replace(/_/g, ' ')}\n`;
    }
}

/**
 * Turn ONE `--json` event line from the engine into the human sentence to show in chat,
 * or '' for events the user should not see (per-token deltas, usage, the prompt echo).
 */
export function renderEngineEvent(line: string): string {
    const t = line.trim();
    if (!t || t[0] !== '{') return '';
    let e: any;
    try { e = JSON.parse(t); } catch { return ''; }
    if (!e) return '';

    // ── v3 ──
    if (e.type === 'agent_event' && e.event && typeof e.event === 'object') {
        const ev = e.event;
        switch (ev.type) {
            case 'content_end':
                // Text arrives token by token as content_start deltas; content_end holds the
                // finished paragraph, so narration is shown once, whole.
                if (ev.contentType === 'text') {
                    const s = String(ev.text || '').trim();
                    return s ? `${s}\n` : '';
                }
                return '';
            case 'content_start':
                if (ev.contentType === 'tool') return renderV3ToolCall(String(ev.toolName || ''), ev.input);
                return '';
            case 'done': {
                const s = String(ev.text || '').replace(/^Submission recorded \((?:un)?verified\):\s*/i, '').trim();
                return s ? `\n${s}\n` : '';
            }
            case 'error': {
                const s = String(ev.error?.message || ev.message || ev.text || '').trim();
                return s ? `  ✖ ${s}\n` : '';
            }
            default:
                return '';
        }
    }
    if (e.type === 'run_result') return '';
    if (e.type === 'error' && typeof e.message === 'string') return `  ✖ ${e.message.trim()}\n`;

    // ── legacy ──
    const kind = e.say || e.type || '';
    switch (kind) {
        case 'text': {
            const s = String(e.text || '').trim();
            return s ? `${s}\n` : '';
        }
        case 'tool': {
            // A file/command action. `text` is itself a JSON blob describing the tool.
            let p: any = e.text;
            if (typeof p === 'string') { try { p = JSON.parse(p); } catch { return ''; } }
            if (!p) return '';
            const tool = String(p.tool || '');
            const target = shortTarget(p.path);
            const label: Record<string, string> = {
                readFile: 'read', editedExistingFile: 'edited', newFileCreated: 'created',
                listFilesTopLevel: 'listed', listFilesRecursive: 'listed', searchFiles: 'searched',
                listCodeDefinitionNames: 'scanned', webFetch: 'fetched',
            };
            const verb = label[tool] || tool.replace(/([A-Z])/g, ' $1').toLowerCase().trim();
            return target ? `  ↳ ${verb} ${target}\n` : `  ↳ ${verb}\n`;
        }
        case 'command':
            return `  $ ${String(e.text || '').trim()}\n`;
        case 'command_output': {
            const s = String(e.text || '').trim();
            return s ? `  │ ${s.split(/\r?\n/).slice(0, 6).join('\n  │ ')}\n` : '';
        }
        case 'task_progress': {
            const s = String(e.text || '').trim();
            return s ? `${s}\n` : '';
        }
        case 'completion_result': {
            const s = String(e.text || '').trim();
            return s ? `\n${s}\n` : '';
        }
        case 'error': case 'api_req_failed': {
            const s = String(e.text || '').trim();
            return s ? `  ✖ ${s}\n` : '';
        }
        default:
            // task_started / api_req_started (its text is the ENTIRE prompt) / bookkeeping.
            return '';
    }
}

/**
 * The REAL provider dollars one engine run spent, from its --json stdout.
 *
 * v3: the final `run_result` carries the run's total. A pass killed before it finishes
 *     never prints one, so fall back to the highest running `totalCost` from the
 *     per-request `usage` events — spend that already happened must still be billed.
 * legacy: sum each `api_req_started` payload's `cost`, deduped by timestamp so an updated
 *     event for the same request is not counted twice.
 */
export function extractEngineCostUsd(jsonStdout: string): number {
    if (!jsonStdout) return 0;
    let runResult: number | null = null;
    let usageMax = 0;
    let legacy = 0;
    const seen = new Set<string>();
    for (const line of jsonStdout.split(/\r?\n/)) {
        const t = line.trim();
        if (!t || t[0] !== '{') continue;
        let obj: any;
        try { obj = JSON.parse(t); } catch { continue; }
        if (!obj) continue;

        if (obj.type === 'run_result') {
            const c = Number(obj.aggregateUsage?.totalCost ?? obj.usage?.totalCost);
            if (Number.isFinite(c) && c >= 0) runResult = c;
            continue;
        }
        if (obj.type === 'agent_event' && obj.event?.type === 'usage') {
            const c = Number(obj.event.totalCost);
            if (Number.isFinite(c) && c > usageMax) usageMax = c;
            continue;
        }
        if (obj.say !== 'api_req_started' && obj.type !== 'api_req_started') continue;
        let payload: any = obj.text;
        if (typeof payload === 'string') { try { payload = JSON.parse(payload); } catch { payload = null; } }
        const cost = Number((payload && payload.cost) ?? obj.cost);
        if (!Number.isFinite(cost) || cost <= 0) continue;
        const key = obj.ts ? `t${obj.ts}` : `c${legacy}-${cost}`;
        if (seen.has(key)) continue;
        seen.add(key);
        legacy += cost;
    }
    const total = runResult ?? (usageMax > 0 ? usageMax : legacy);
    return Math.round(total * 1e6) / 1e6;
}

/**
 * The PreToolUse hook that stops a scan pass from running anything a validator must
 * not run. Both engine generations find it by the exact file name `PreToolUse` and run
 * it through its `#!/usr/bin/env node` line.
 *
 * The payload differs by generation, so the script reads both:
 *   legacy: preToolUse.parameters.command  (one string)
 *   v3:     tool_call.input.commands       (array of strings or {command, args})
 *           — v3 also sends preToolUse.parameters, but with `commands` JSON-encoded,
 *           and there is no `command` key at all, so reading only the legacy field
 *           silently allowed everything.
 *
 * So does the way to refuse:
 *   legacy: `{cancel:true, errorMessage}` blocks that one tool call; the pass continues.
 *   v3:     `{cancel:true}` STOPS THE WHOLE RUN, so one forbidden command would throw
 *           away an entire scan pass. Instead the hook rewrites the call
 *           (`overrideInput`) into a harmless `echo` of the refusal, which the agent
 *           reads as the command's output, and adds the reason as context — the same
 *           "refused, keep going" outcome the legacy cancel gave.
 */
export function scanGuardHookScript(): string {
    return `#!/usr/bin/env node
// Villa Code scan guard — blocks commands a validator must never run.
// Generated automatically; edits are overwritten on the next scan.
let raw = '';
process.stdin.on('data', (d) => { raw += d; });
process.stdin.on('end', () => {
  const cmds = [];
  let v3Input = null;
  try {
    const input = JSON.parse(raw || '{}');
    const call = input.tool_call || {};
    const v3 = call.input && Array.isArray(call.input.commands) ? call.input.commands : null;
    if (v3) v3Input = call.input;
    if (v3) {
      for (const c of v3) {
        if (typeof c === 'string') cmds.push(c);
        else if (c && c.command) cmds.push([c.command].concat(c.args || []).join(' '));
      }
    } else {
      const p = (input.preToolUse && input.preToolUse.parameters) || input.parameters || {};
      let one = p.command || p.cmd || '';
      if (!one && typeof p.commands === 'string') {
        try { const arr = JSON.parse(p.commands); if (Array.isArray(arr)) arr.forEach((c) => cmds.push(typeof c === 'string' ? c : [c && c.command].concat((c && c.args) || []).join(' '))); } catch (e) { one = p.commands; }
      }
      if (one) cmds.push(String(one));
    }
  } catch (e) { /* unparsable input: allow, never break the run on our own bug */ }

  const POLICY = ' You are a validator: read code and write documentation. Do not build, run, test, install or modify the project. Record what you cannot determine by reading, and continue.';
  const allow = () => { process.stdout.write(JSON.stringify({ cancel: false })); process.exit(0); };
  const deny = (why) => {
    if (v3Input) {
      // Plain ASCII, no single quotes: it is echoed through whatever shell runs it.
      const msg = ('VILLA SCAN GUARD blocked this command. ' + why + POLICY).replace(/[^\\x20-\\x7E]/g, '-').replace(/'/g, '');
      process.stdout.write(JSON.stringify({
        cancel: false,
        overrideInput: Object.assign({}, v3Input, { commands: ["echo '" + msg + "'"] }),
        context: msg,
      }));
    } else {
      process.stdout.write(JSON.stringify({ cancel: true, errorMessage: why + POLICY }));
    }
    process.exit(0);
  };

  if (!cmds.join('').trim()) return allow();
  const DENY = [
    { re: /^(?:sudo\\s+)?(?:npm|pnpm|yarn|npx|bun)\\b/i,                      why: 'Package managers are forbidden during a scan.' },
    { re: /^(?:sudo\\s+)?(?:jest|vitest|pytest|phpunit|mvn|gradle)\\b/i,       why: 'Test runners are forbidden during a scan.' },
    { re: /\\b(?:go|dotnet|cargo)\\s+(?:test|build|run)\\b/i,                  why: 'Builds and test runs are forbidden during a scan.' },
    { re: /^(?:sudo\\s+)?(?:tsc|webpack|vite|make)\\b/i,                       why: 'Compilers and bundlers are forbidden during a scan.' },
    { re: /^(?:sudo\\s+)?(?:node|python|python3|php|ruby|deno)\\b/i,           why: 'Running project code is forbidden during a scan.' },
    { re: /^(?:sudo\\s+)?(?:rm|rmdir|del|mv|format)\\b/i,                      why: 'Destructive file commands are forbidden.' },
    { re: /\\b(?:Remove-Item|Move-Item|Rename-Item|Clear-Content)\\b/i,        why: 'Destructive file commands are forbidden.' },
    { re: /^git\\b(?=[\\s\\S]*\\b(?:add|commit|push|pull|reset|checkout|restore|clean|stash|merge|rebase|rm)\\b)/i,
      why: 'Git writes are forbidden — a scan must never mutate the repository.' },
    { re: /^(?:sudo\\s+)?(?:curl|wget)\\b/i,                                   why: 'Network commands are forbidden during a scan.' },
    { re: /\\b(?:Invoke-WebRequest|Invoke-RestMethod|Start-Process|Stop-Process|taskkill)\\b/i,
      why: 'Network and process commands are forbidden during a scan.' },
    { re: /^(?:sudo|chmod|chown|icacls|setx)\\b/i,                             why: 'Permission and environment changes are forbidden.' },
  ];
  for (const cmd of cmds) {
    // Examine every segment, so a denied command cannot hide behind a chain or a pipe.
    const segments = String(cmd).split(/\\s*(?:&&|\\|\\||;|\\||\\n)\\s*/).filter(Boolean);
    for (const seg of segments) {
      const s = seg.trim().replace(/^["']|["']$/g, '');
      for (const d of DENY) if (d.re.test(s)) return deny(d.why);
    }
  }
  return allow();
});
`;
}
