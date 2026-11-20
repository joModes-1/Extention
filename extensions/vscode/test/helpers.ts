import { VillaCommandHandlers } from '../src/chat/villaProtocol';

/**
 * Stand-ins for the extension's real handlers (chatReviewActiveFile, chatRunReview, …)
 * that record which one ran, as "<handler>[:<arg>]". dispatchVillaCommand is the real
 * routing table, so recording at this boundary shows exactly which Villa command a
 * hand-off would have started.
 */
export function recordingHandlers(): { calls: string[]; handlers: VillaCommandHandlers } {
    const calls: string[] = [];
    return {
        calls,
        handlers: {
            reviewFile: async () => { calls.push('reviewFile'); },
            review: async (t) => { calls.push(`review:${t}`); },
            reviewFullProject: async () => { calls.push('reviewFullProject'); },
            validateFull: async () => { calls.push('validateFull'); },
            guard: async () => { calls.push('guard'); },
            fix: async (a) => { calls.push(`fix:${a}`); },
            summary: () => { calls.push('summary'); },
            help: () => { calls.push('help'); },
            unknown: (c) => { calls.push(`unknown:${c}`); },
        },
    };
}
