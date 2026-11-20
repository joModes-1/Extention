/**
 * Build a standalone autofix server bundle.
 * Output: dist-autofix/server.cjs
 *
 * Run: node build-autofix-server.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const aliasResolverPlugin = {
  name: 'alias-resolver',
  setup(build) {
    const aliases = {
      '@': path.resolve(__dirname, 'src'),
      '@core': path.resolve(__dirname, 'src/core'),
      '@integrations': path.resolve(__dirname, 'src/integrations'),
      '@services': path.resolve(__dirname, 'src/services'),
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@utils': path.resolve(__dirname, 'src/utils'),
      '@packages': path.resolve(__dirname, 'src/packages'),
      '@hosts': path.resolve(__dirname, 'src/hosts'),
      '@generated': path.resolve(__dirname, 'src/generated'),
    }

    Object.entries(aliases).forEach(([alias, aliasPath]) => {
      const aliasRegex = new RegExp(`^${alias}($|/.*)`)
      build.onResolve({ filter: aliasRegex }, (args) => {
        const importPath = args.path.replace(alias, aliasPath)
        if (fs.existsSync(importPath)) {
          const stats = fs.statSync(importPath)
          if (stats.isDirectory()) {
            for (const ext of ['.ts', '.tsx', '.js', '.jsx']) {
              const idx = path.join(importPath, `index${ext}`)
              if (fs.existsSync(idx)) return { path: idx }
            }
          } else {
            return { path: importPath }
          }
        }
        for (const ext of ['.ts', '.tsx', '.js', '.jsx']) {
          const p = `${importPath}${ext}`
          if (fs.existsSync(p)) return { path: p }
        }
        return { path: importPath + '.ts' }
      })
    })
  },
}

const outDir = path.join(__dirname, 'dist-autofix')
fs.mkdirSync(outDir, { recursive: true })

const result = await esbuild.build({
  entryPoints: [path.join(__dirname, 'src/hosts/host-provider-standalone.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile: path.join(outDir, 'host-provider-standalone.cjs'),
  external: ['vscode', 'better-sqlite3', 'fsevents'],
  plugins: [aliasResolverPlugin],
  logLevel: 'info',
  sourcemap: true,
})

// Build the main controller entry — replace vscode with the shim inline
const vscodeShimPlugin = {
  name: 'vscode-shim',
  setup(build) {
    // Replace vscode with inline shim
    build.onResolve({ filter: /^vscode$/ }, () => ({
      path: path.join(__dirname, 'src/vscode-shim.ts'),
    }))
    // Replace the full gRPC HostProvider with the standalone stub everywhere
    build.onResolve({ filter: /hosts\/host-provider$/ }, (args) => {
      if (args.path.includes('host-provider-standalone')) return null
      return { path: path.join(__dirname, 'src/hosts/host-provider-standalone.ts') }
    })
    // Stub `open` — it calls fileURLToPath(import.meta.url) at init which
    // crashes in a CJS bundle where import.meta.url is undefined.
    build.onResolve({ filter: /^open$/ }, (args) => ({
      path: args.path,
      namespace: 'open-stub',
    }))
    build.onLoad({ filter: /.*/, namespace: 'open-stub' }, () => ({
      contents: 'module.exports = async () => {}; module.exports.default = async () => {};',
      loader: 'js',
    }))
  },
}

await esbuild.build({
  entryPoints: [path.join(__dirname, 'src/autofix-entry.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile: path.join(outDir, 'autofix-entry.cjs'),
  external: ['better-sqlite3', 'fsevents'],
  plugins: [vscodeShimPlugin, aliasResolverPlugin],
  logLevel: 'info',
  sourcemap: true,
  // useDefineForClassFields:true conflicts with experimentalDecorators —
  // descriptors get .value=undefined on async generator methods.
  // Override to false so decorators receive the method correctly.
  supported: { 'class-static-blocks': false },
  // Disable useDefineForClassFields by targeting an older spec that predates it
  tsconfigRaw: { compilerOptions: { useDefineForClassFields: false, experimentalDecorators: true } },
})

console.log('Build complete → dist-autofix/')
