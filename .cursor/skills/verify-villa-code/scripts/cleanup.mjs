#!/usr/bin/env node
/**
 * Stop only the dashboard this skill started. Leaves evidence/ intact.
 */
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const skillRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const instancePath = join(skillRoot, '.run', 'instance.json');

if (!existsSync(instancePath)) {
  console.log('nothing to clean: no .run/instance.json');
  process.exit(0);
}

const instance = JSON.parse(readFileSync(instancePath, 'utf8'));
const pid = instance.pid;
if (pid) {
  try {
    if (process.platform === 'win32') {
      const { spawnSync } = await import('node:child_process');
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(-pid, 'SIGTERM');
    }
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
}

unlinkSync(instancePath);
console.log(`stopped pid=${pid}; evidence retained under evidence/`);
