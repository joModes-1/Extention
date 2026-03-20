import { Command } from 'commander';
import { MemoryManager } from '../memory/MemoryManager.js';

export function registerMemoryCommands(program: Command): void {
  const memory = program
    .command('memory')
    .description('Manage validation memory and checkpoints');

  memory
    .command('list [file]')
    .description('List validation history with snapshots')
    .option('-l, --limit <number>', 'limit number of entries', '20')
    .action((file, options) => {
      const manager = new MemoryManager();
      const timeline = manager.getTimeline(file);
      const limit = parseInt(options.limit, 10);

      if (timeline.length === 0) {
        console.log(file ? `No history for ${file}` : 'No validation history');
        return;
      }

      console.log('\n📋 Validation History\n');
      console.log('ID                           Time                File                    Issues  Status');
      console.log('-'.repeat(100));

      timeline.slice(0, limit).forEach(entry => {
        const date = new Date(entry.timestamp).toLocaleString();
        const shortId = entry.id.slice(-8);
        const fileName = path.basename(entry.filePath).padEnd(20);
        const issues = entry.validationResult?.issues?.length || 0;
        const status = entry.restored ? '↩️ Restored' : entry.hasFixes ? '🔧 Fixed' : '✓ Validated';
        
        console.log(`${shortId}  ${date}  ${fileName}  ${issues.toString().padStart(3)}    ${status}`);
      });

      const stats = manager.getStats();
      console.log(`\nTotal: ${stats.validations} validations, ${stats.snapshots} snapshots, ${stats.files} files tracked`);
    });

  memory
    .command('snapshots [file]')
    .description('List file snapshots (pre-fix checkpoints)')
    .action((file) => {
      const manager = new MemoryManager();
      const snapshots = manager.getSnapshots(file);

      if (snapshots.length === 0) {
        console.log(file ? `No snapshots for ${file}` : 'No snapshots');
        return;
      }

      console.log('\n📸 File Snapshots (Pre-fix Checkpoints)\n');
      console.log('Timestamp            File                    Issues Found  Issues Fixed  Hash');
      console.log('-'.repeat(100));

      snapshots.forEach(snapshot => {
        const date = new Date(snapshot.timestamp).toLocaleString();
        const fileName = path.basename(snapshot.filePath).padEnd(20);
        const found = snapshot.issuesFound.toString().padStart(3);
        const fixed = (snapshot.issuesFixed || 0).toString().padStart(3);
        const hash = snapshot.hash.slice(0, 8);
        
        console.log(`${date}  ${fileName}  ${found}          ${fixed}          ${hash}`);
      });
    });

  memory
    .command('restore <timestamp>')
    .description('Restore file to a snapshot (pre-fix state)')
    .action((timestamp) => {
      const ts = parseInt(timestamp, 10);
      if (isNaN(ts)) {
        console.error('Invalid timestamp');
        return;
      }

      const manager = new MemoryManager();
      const success = manager.restoreSnapshot(ts);

      if (success) {
        console.log(`✓ Restored to snapshot from ${new Date(ts).toLocaleString()}`);
      } else {
        console.error('✗ Failed to restore snapshot');
      }
    });

  memory
    .command('diff <timestamp>')
    .description('Show diff between original and fixed version')
    .action((timestamp) => {
      const ts = parseInt(timestamp, 10);
      if (isNaN(ts)) {
        console.error('Invalid timestamp');
        return;
      }

      const manager = new MemoryManager();
      const diffResult = manager.getDiff(ts);

      if (!diffResult) {
        console.error('Snapshot not found');
        return;
      }

      console.log('\n📊 Diff: Original vs Fixed\n');
      console.log('--- Original');
      console.log('+++ Fixed\n');
      console.log(diffResult.diff);
    });

  memory
    .command('stats')
    .description('Show memory statistics')
    .action(() => {
      const manager = new MemoryManager();
      const stats = manager.getStats();

      console.log('\n📈 Memory Statistics\n');
      console.log(`Validations: ${stats.validations}`);
      console.log(`Snapshots: ${stats.snapshots}`);
      console.log(`Files tracked: ${stats.files}`);
      console.log(`Memory directory: ${(manager as any).memoryDir}`);
    });

  memory
    .command('clear')
    .description('Clear all memory (irreversible)')
    .option('-f, --force', 'skip confirmation')
    .action((options) => {
      if (!options.force) {
        console.log('⚠️ This will delete all validation history and snapshots.');
        console.log('Use --force to confirm.');
        return;
      }

      const manager = new MemoryManager();
      manager.clear();
      console.log('✓ Memory cleared');
    });
}

import * as path from 'path';
