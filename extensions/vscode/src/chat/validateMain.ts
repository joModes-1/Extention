/**
 * Entry point of plugins/villa-validate/skills/validate-full/scripts/validate.js.
 *
 *   node validate.js plan         [--root DIR]
 *   node validate.js next         [--root DIR] [--max N] [--chunk N]
 *   node validate.js verify       [--root DIR]
 *   node validate.js reduce-brief [--root DIR]
 *   node validate.js finish       [--root DIR] [--force]
 *   node validate.js abort        [--root DIR]
 *   node validate.js guard        (Stop hook: reads the hook JSON on stdin)
 *
 * --root defaults to the current directory. Framework prompts are read from ../references
 * next to this script (override with VILLA_VALIDATE_REFERENCES).
 */
import * as path from 'path';
import { cmdPlan, cmdNext, cmdVerify, cmdReduceBrief, cmdFinish, cmdAbort, guardDecision, DEFAULT_CHUNK, DEFAULT_WAVE } from './validateCli';

function flag(args: string[], name: string): string | undefined {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
}

async function readStdin(): Promise<string> {
    if (process.stdin.isTTY) return '';
    return new Promise((resolve) => {
        let data = '';
        process.stdin.setEncoding('utf-8');
        process.stdin.on('data', (c) => (data += c));
        process.stdin.on('end', () => resolve(data));
        process.stdin.on('error', () => resolve(data));
        setTimeout(() => resolve(data), 3000);
    });
}

async function main(): Promise<void> {
    const [cmd, ...rest] = process.argv.slice(2);
    const root = path.resolve(flag(rest, '--root') || process.cwd());
    const references = process.env.VILLA_VALIDATE_REFERENCES || path.resolve(__dirname, '..', 'references');
    const num = (v: string | undefined, d: number) => (v && Number(v) > 0 ? Math.floor(Number(v)) : d);
    switch (cmd) {
        case 'plan': console.log(cmdPlan(root)); break;
        case 'next': console.log(cmdNext(root, references, num(flag(rest, '--max'), DEFAULT_WAVE), num(flag(rest, '--chunk'), DEFAULT_CHUNK))); break;
        case 'verify': console.log(cmdVerify(root)); break;
        case 'reduce-brief': console.log(cmdReduceBrief(root, references)); break;
        case 'finish': console.log(cmdFinish(root, rest.includes('--force'))); break;
        case 'abort': console.log(cmdAbort(root)); break;
        case 'guard': {
            // A hook must never crash the session: any problem means "allow".
            try {
                let input: { cwd?: string } = {};
                try { input = JSON.parse(await readStdin() || '{}'); } catch { /* no input */ }
                const reason = guardDecision(input.cwd || process.cwd(), __filename);
                if (reason) console.log(JSON.stringify({ decision: 'block', reason }));
            } catch { /* allow */ }
            break;
        }
        default:
            console.log('usage: validate.js <plan|next|verify|reduce-brief|finish|abort|guard> [--root DIR] [--max N] [--chunk N] [--force]');
            process.exitCode = cmd ? 2 : 0;
    }
}

main().catch((e) => { console.error(String(e && e.message || e)); process.exitCode = 1; });
