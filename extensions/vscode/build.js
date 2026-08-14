const webpack = require('webpack');
const fs = require('fs');
const path = require('path');
const config = require('./webpack.config.js');

/**
 * The scan framework (MAP/REDUCE prompts + doc templates) lives at the monorepo root in
 * `system-validation/docs-system/`, but `.vscodeignore` excludes `../**`, so it never made it
 * into the packaged VSIX. Running from the Extension Development Host hid this: the lookup
 * walks UP from the extension folder and found the repo copy. An installed extension has no
 * repo above it, so /validate-full failed with "MAP/REDUCE prompts not found".
 *
 * Copy it into the extension so it ships with the VSIX. `findChatDocsSystem` already looks
 * for `<extension>/docs-system/` first.
 */
function copyDocsSystem() {
  const source = path.resolve(__dirname, '../../system-validation/docs-system');
  const dest = path.resolve(__dirname, 'docs-system');

  if (!fs.existsSync(source)) {
    console.error(`\n✖ docs-system not found at ${source}`);
    console.error('  The packaged extension would be unable to run /validate-full.');
    process.exit(1);
  }

  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(source, dest, { recursive: true });

  // Fail loudly rather than shipping a VSIX whose deep validation is broken — that failure
  // only shows up after install, which is the most expensive place to discover it.
  const sentinel = path.join(dest, 'reverse-scan', '01-master-scan-prompt.md');
  if (!fs.existsSync(sentinel)) {
    console.error(`\n✖ docs-system copied but ${sentinel} is missing — the prompt lookup would fail.`);
    process.exit(1);
  }

  const count = (function walk(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).reduce(
      (n, e) => n + (e.isDirectory() ? walk(path.join(dir, e.name)) : 1),
      0
    );
  })(dest);
  console.log(`✓ Bundled docs-system (${count} files) → ${path.relative(__dirname, dest)}`);
}

copyDocsSystem();

webpack(config, (err, stats) => {
  if (err) {
    console.error(err);
    process.exit(1);
  }
  if (stats.hasErrors()) {
    console.error(stats.toString({ colors: true }));
    process.exit(1);
  }
  console.log(stats.toString({ colors: true }));
});
