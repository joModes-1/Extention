// Copies the framework prompts the plugin needs from docs-system/ (the single source of
// truth the extension also uses) into the plugin's references/ folder.
const fs = require('fs');
const path = require('path');
const src = path.resolve(__dirname, '..', 'docs-system');
const dest = path.resolve(__dirname, '..', '..', '..', 'plugins', 'villa-validate', 'skills', 'validate-full', 'references');
fs.mkdirSync(dest, { recursive: true });
for (const f of ['04-map-prompt-per-service.md', '05-reduce-prompt-synthesis.md', '07-issue-taxonomy.md', '03-flaw-detection-rules.md', '08-doc-dependency-map.md']) {
  fs.copyFileSync(path.join(src, 'reverse-scan', f), path.join(dest, f));
}
const tpl = path.join(dest, 'templates');
fs.rmSync(tpl, { recursive: true, force: true });
for (const d of ['project-docs', 'codex-handoff']) fs.cpSync(path.join(src, 'templates', d), path.join(tpl, d), { recursive: true });
console.log('references synced ->', dest);
