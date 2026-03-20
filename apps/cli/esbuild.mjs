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
  banner: {
    js: '#!/usr/bin/env node',
  },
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
  
  // Fix duplicate shebang in output
  const outputPath = buildOptions.outfile;
  let content = fs.readFileSync(outputPath, 'utf8');
  // Remove duplicate shebang lines
  content = content.replace(/^(#!\/usr\/bin\/env node\n)+/, '#!/usr/bin/env node\n');
  fs.writeFileSync(outputPath, content);
  
  // Make executable on Unix systems
  try {
    fs.chmodSync(outputPath, 0o755);
  } catch {
    // Ignore on Windows
  }
  
  console.log('Build complete!');
}
