import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');

const buildOptions = {
  entryPoints: [path.join(__dirname, 'src', 'index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile: path.join(__dirname, 'dist', 'index.js'),
  external: ['@ai-validator/shared'],
  sourcemap: !production,
  minify: production,
  // NOTE: no shebang banner here — src/index.ts already starts with
  // `#!/usr/bin/env node`. Adding a banner too produced a DUPLICATE shebang on
  // line 2, which is a Node syntax error ("Invalid or unexpected token").
  define: {
    'process.env.NODE_ENV': production ? '"production"' : '"development"',
  },
};

if (watch) {
  const ctx = await esbuild.context(buildOptions);
  await ctx.watch();
  console.log('Watching for changes...');
} else {
  await esbuild.build(buildOptions);

  // Make executable on Unix systems (single shebang comes from src/index.ts).
  try {
    fs.chmodSync(buildOptions.outfile, 0o755);
  } catch {
    // Ignore on Windows
  }

  console.log('Build complete!');
}
