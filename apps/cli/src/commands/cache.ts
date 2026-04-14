import { Command } from 'commander';
import chalk from 'chalk';
import { ValidationCache } from '../cache/ValidationCache.js';
import { MemoryManager } from '../memory/MemoryManager.js';

export function registerCacheCommands(program: Command): void {
  const cache = program
    .command('cache')
    .description('Manage validation cache');

  cache
    .command('stats')
    .description('Show cache statistics')
    .action(() => {
      const validationCache = new ValidationCache();
      try {
        const stats = validationCache.getStats();
        const info = validationCache.getInfo();

        console.log('\n📊 Cache Statistics\n');
        console.log(`Entries:     ${info.entries}`);
        console.log(`Size:        ${info.size}`);
        console.log(`Hit Rate:    ${info.hitRate}`);
        console.log(`Hits:        ${stats.hits}`);
        console.log(`Misses:      ${stats.misses}`);
        console.log(`Evictions:   ${stats.evictions}`);
        console.log(`Avg Access:  ${info.avgAccessCount}`);
        
        if (Object.keys(info.languages).length > 0) {
          console.log('\nBy Language:');
          for (const [lang, count] of Object.entries(info.languages)) {
            console.log(`  ${lang}: ${count}`);
          }
        }
      } finally {
        validationCache.dispose();
      }
    });

  cache
    .command('list')
    .description('List cached entries (LRU order)')
    .option('-l, --limit <number>', 'limit entries', '20')
    .action((options) => {
      const validationCache = new ValidationCache();
      try {
        const rawLimit = Number.parseInt(String(options.limit), 10);
        const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 20;
        const entries = validationCache.getLRUEntries(limit);

        if (entries.length === 0) {
          console.log(chalk.gray('\nNo cached entries\n'));
          return;
        }

        console.log('\n📦 Cache Entries (LRU Order)\n');
        console.log('Hash         File                    Language  Size    Access  Age');
        console.log('-'.repeat(80));

        const now = Date.now();
        for (const entry of entries) {
          const hash = entry.contentHash.slice(0, 8);
          const baseName = String(entry.filePath || '').split(/[/\\]/).pop() || '';
          const file = baseName.substring(0, 20).padEnd(20);
          const lang = String(entry.language || 'unknown').padEnd(9);
          const size = (entry.fileSize / 1024).toFixed(1).padStart(6) + 'KB';
          const access = String(entry.accessCount ?? 0).padStart(6);
          const age = formatAge(now - entry.timestamp);
          
          console.log(`${hash}  ${file}  ${lang}  ${size}  ${access}  ${age}`);
        }
      } finally {
        validationCache.dispose();
      }
    });

  cache
    .command('warm [file]')
    .description('Warm cache from file or memory timeline')
    .option('-f, --file <path>', 'specific file to warm')
    .option('-m, --memory', 'warm from memory timeline')
    .action((_, options) => {
      const validationCache = new ValidationCache();
      try {
        if (options.memory) {
          const memory = new MemoryManager();
          const warmed = validationCache.warmFromMemory(memory);
          console.log(chalk.green(`✓ Warmed ${warmed} entries from memory`));
        } else if (options.file) {
          console.log(chalk.blue(`File warming requires validation. Use 'validate ${options.file}' instead.`));
        } else {
          console.log(chalk.gray('Use --memory to warm from memory timeline or --file <path> for specific file'));
        }
      } finally {
        validationCache.dispose();
      }
    });

  cache
    .command('clear')
    .description('Clear all cache entries')
    .option('-f, --force', 'skip confirmation')
    .action((options) => {
      if (!options.force) {
        console.log(chalk.yellow('⚠️ This will delete all cached validation results.'));
        console.log(chalk.gray('Use --force to confirm.'));
        return;
      }

      const validationCache = new ValidationCache();
      try {
        validationCache.clear();
        console.log(chalk.green('✓ Cache cleared'));
      } finally {
        validationCache.dispose();
      }
    });

  cache
    .command('invalidate <path>')
    .description('Invalidate cache for specific file path')
    .action((filePath) => {
      const validationCache = new ValidationCache();
      try {
        const count = validationCache.invalidateByPath(filePath);
        console.log(chalk.green(`✓ Invalidated ${count} entries for ${filePath}`));
      } finally {
        validationCache.dispose();
      }
    });
}

function formatAge(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return `${days}d`;
  if (hours > 0) return `${hours}h`;
  if (minutes > 0) return `${minutes}m`;
  return `${seconds}s`;
}
