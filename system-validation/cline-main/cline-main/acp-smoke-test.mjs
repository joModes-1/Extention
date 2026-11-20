// Standalone ACP protocol smoke test — proves the request/response shapes in the plan
// work against the REAL linked cline build, before any extension code depends on them.
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import { ClientSideConnection, ndJsonStream } from "@agentclientprotocol/sdk";

const ROOT = "C:/Users/joModes/Downloads/Extension/cline-main/cline-main/cli";

const child = spawn("node", ["C:/nvm4w/nodejs/node_modules/cline/dist/cli.mjs", "--acp"], {
  cwd: ROOT,
  stdio: ["pipe", "pipe", "pipe"],
  windowsHide: true,
});

child.stderr.on("data", (d) => process.stderr.write(`[cline stderr] ${d}`));
child.on("error", (e) => { console.log("SPAWN ERROR:", e.message); process.exit(1); });
child.on("exit", (code, sig) => console.log(`[cline exited] code=${code} sig=${sig}`));

const outputStream = Writable.toWeb(child.stdin);
const inputStream = Readable.toWeb(child.stdout);
const stream = ndJsonStream(outputStream, inputStream);

let sawPermissionRequest = false;
let sawMessageChunk = false;

const conn = new ClientSideConnection((_agent) => ({
  async requestPermission(params) {
    sawPermissionRequest = true;
    console.log("\n[PERMISSION REQUEST]", JSON.stringify({
      kind: params.toolCall?.kind,
      title: params.toolCall?.title,
      options: params.options?.map((o) => o.optionId),
    }, null, 2));
    // Approve once, exactly as the plan's AcpChatSession would for a user-clicked "Allow".
    return { outcome: { outcome: "selected", optionId: "allow_once" } };
  },
  async sessionUpdate(params) {
    const u = params.update;
    if (u.sessionUpdate === "agent_message_chunk") {
      sawMessageChunk = true;
      const text = u.content?.type === "text" ? u.content.text : "";
      process.stdout.write(text);
    } else {
      console.log(`\n[session/update] ${u.sessionUpdate}`);
    }
  },
}), stream);

(async () => {
  try {
    console.log("--- initialize ---");
    const init = await conn.initialize({ protocolVersion: 1, clientCapabilities: {} });
    console.log("initialize ->", JSON.stringify(init));

    console.log("\n--- session/new ---");
    const session = await conn.newSession({ cwd: ROOT, mcpServers: [] });
    console.log("newSession ->", JSON.stringify(session));

    console.log("\n--- session/prompt ---");
    const result = await conn.prompt({
      sessionId: session.sessionId,
      prompt: [{ type: "text", text: "Run the shell command `echo acp-smoke-test-ok` and tell me the output." }],
    });
    console.log("\n\nprompt ->", JSON.stringify(result));

    console.log("\n=== RESULTS ===");
    console.log("saw permission request:", sawPermissionRequest);
    console.log("saw message chunk:", sawMessageChunk);
    console.log("stopReason:", result.stopReason);
    process.exit(sawPermissionRequest && sawMessageChunk ? 0 : 1);
  } catch (err) {
    console.error("\n[TEST FAILED]", err);
    process.exit(1);
  }
})();

// Absolute upper bound so a protocol mismatch doesn't hang the test forever.
setTimeout(() => {
  console.error("\n[TIMEOUT] smoke test did not complete in 90s");
  try { child.kill(); } catch {}
  process.exit(1);
}, 90_000).unref?.();
