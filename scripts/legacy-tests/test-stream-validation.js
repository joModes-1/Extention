const http = require('http');
const fs = require('fs');
const path = require('path');

// Configuration
const API_URL = process.env.API_URL || 'http://localhost:3000';
const WORKSPACE_ROOT = process.env.WORKSPACE_ROOT || process.cwd();
const MAX_FILES = parseInt(process.env.MAX_FILES || '10', 10);
const AI_MODEL = process.env.AI_MODEL || 'claude-3-sonnet';
const AUTH_TOKEN = process.env.AUTH_TOKEN || '';

console.log('========================================');
console.log('AI Validator - Streaming Validation Test');
console.log('========================================');
console.log(`API URL: ${API_URL}`);
console.log(`Workspace: ${WORKSPACE_ROOT}`);
console.log(`Max files: ${MAX_FILES}`);
console.log(`AI Model: ${AI_MODEL}`);
console.log(`Auth Token: ${AUTH_TOKEN ? '***' : 'Not provided'}`);
console.log('========================================\n');

// Helper: Make HTTP request
function makeRequest(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, API_URL);
    const options = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      method: method,
      headers: {
        'Content-Type': 'application/json'
      }
    };

    // Add auth token if available
    if (AUTH_TOKEN) {
      options.headers['Authorization'] = `Bearer ${AUTH_TOKEN}`;
    }

    if (body) {
      const bodyString = JSON.stringify(body);
      options.headers['Content-Length'] = Buffer.byteLength(bodyString);
    }

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve({ status: res.statusCode, data: parsed });
        } catch (e) {
          resolve({ status: res.statusCode, data: data });
        }
      });
    });

    req.on('error', reject);
    
    if (body) {
      req.write(JSON.stringify(body));
    }
    req.end();
  });
}

// Helper: Connect to SSE stream
function connectSSE(streamUrl, onEvent, onError, onComplete) {
  const url = new URL(streamUrl, API_URL);
  
  console.log(`[SSE] Connecting to ${url.pathname}...`);
  
  const options = {
    hostname: url.hostname,
    port: url.port,
    path: url.pathname,
    method: 'GET',
    headers: {
      'Accept': 'text/event-stream',
      'Cache-Control': 'no-cache'
    }
  };

  // Add auth token if available
  if (AUTH_TOKEN) {
    options.headers['Authorization'] = `Bearer ${AUTH_TOKEN}`;
  }

  const req = http.request(options, (res) => {
    let buffer = '';
    
    res.on('data', chunk => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop(); // Keep incomplete line in buffer
      
      let currentEvent = null;
      let currentData = null;
      
      for (const line of lines) {
        if (line.startsWith('event: ')) {
          currentEvent = line.slice(7).trim();
        } else if (line.startsWith('data: ')) {
          currentData = line.slice(6).trim();
        } else if (line.trim() === '' && currentEvent && currentData) {
          // Empty line means end of event
          try {
            const parsed = JSON.parse(currentData);
            onEvent(currentEvent, parsed);
          } catch (e) {
            onEvent(currentEvent, currentData);
          }
          currentEvent = null;
          currentData = null;
        }
      }
    });
    
    res.on('end', () => {
      console.log('[SSE] Connection closed');
      onComplete();
    });
  });

  req.on('error', (err) => {
    console.error('[SSE] Connection error:', err.message);
    onError(err);
  });

  req.end();
  
  return req; // Return request so it can be aborted
}

// Main test flow
async function runTest() {
  try {
    // Phase 1: Discovery
    console.log('\n📡 Phase 1: File Discovery');
    console.log('----------------------------------------');
    
    const discoveryResp = await makeRequest('POST', '/api/v1/validate/discover', {
      workspaceRoot: WORKSPACE_ROOT,
      maxFiles: MAX_FILES,
      aiModel: AI_MODEL
    });

    if (discoveryResp.status !== 200 || !discoveryResp.data.success) {
      console.error('❌ Discovery failed:', discoveryResp.data);
      process.exit(1);
    }

    const discovery = discoveryResp.data.data;
    console.log(`✅ Discovery complete!`);
    console.log(`   Files found: ${discovery.fileCount}`);
    console.log(`   Total lines: ${discovery.totalLines}`);
    console.log(`   Total size: ${(discovery.totalSizeBytes / 1024).toFixed(1)} KB`);
    console.log(`   Estimated cost: $${discovery.estimatedCost.toFixed(2)}`);
    
    // Display cost breakdown if available
    if (discovery.costBreakdown) {
      const cb = discovery.costBreakdown;
      console.log(`\n💰 Cost Breakdown (${cb.description}):`);
      console.log(`   Input tokens: ${cb.inputTokens.toLocaleString()} ($${cb.inputCost.toFixed(3)})`);
      console.log(`   Output tokens: ${cb.outputTokens.toLocaleString()} ($${cb.outputCost.toFixed(3)})`);
      console.log(`   Total: $${discovery.estimatedCost.toFixed(2)}`);
    }
    
    console.log(`   Estimated time: ~${Math.ceil(discovery.estimatedTimeSeconds / 60)} min`);
    console.log(`   Entry points: ${discovery.entryPoints.length > 0 ? discovery.entryPoints.join(', ') : 'None'}`);
    
    if (discovery.largeFiles.length > 0) {
      console.log(`\n⚠️  Large files skipped (>1MB):`);
      discovery.largeFiles.forEach(f => {
        console.log(`   - ${f.relativePath} (${(f.size / 1024 / 1024).toFixed(2)} MB)`);
      });
    }

    if (discovery.fileCount === 0) {
      console.log('\n⚠️  No files found to validate');
      process.exit(0);
    }

    // Show files that will be validated
    console.log(`\n📁 Files to validate (${Math.min(discovery.files.length, 10)} shown):`);
    discovery.files.slice(0, 10).forEach((f, i) => {
      const entryMarker = f.isEntryPoint ? ' [ENTRY]' : '';
      console.log(`   ${i + 1}. ${f.relativePath} (${f.language}, ${f.lineCount} lines)${entryMarker}`);
    });
    if (discovery.files.length > 10) {
      console.log(`   ... and ${discovery.files.length - 10} more`);
    }

    // Phase 2: Create Stream Session
    console.log('\n📡 Phase 2: Create Stream Session');
    console.log('----------------------------------------');

    const filePaths = discovery.files.map(f => f.path);
    const sessionResp = await makeRequest('POST', '/api/v1/validate/stream-session', {
      workspaceRoot: WORKSPACE_ROOT,
      filePaths: filePaths,
      userPlan: 'pro'
    });

    if (sessionResp.status !== 200 || !sessionResp.data.success) {
      console.error('❌ Session creation failed:', sessionResp.data);
      process.exit(1);
    }

    const session = sessionResp.data.data;
    console.log(`✅ Session created!`);
    console.log(`   Session ID: ${session.sessionId}`);
    console.log(`   Stream URL: ${session.streamUrl}`);

    // Phase 3: Connect to SSE Stream
    console.log('\n📡 Phase 3: Streaming Validation');
    console.log('----------------------------------------');

    const issues = [];
    let filesCompleted = 0;
    let filesFailed = 0;
    let startTime = Date.now();

    await new Promise((resolve, reject) => {
      const sseReq = connectSSE(
        session.streamUrl,
        (eventType, data) => {
          switch (eventType) {
            case 'connected':
              console.log('🔗 SSE Connected');
              break;
              
            case 'file-start':
              process.stdout.write(`\r⏳ Validating: ${data.relativePath} (${data.progress.currentFile}/${data.progress.totalFiles})`);
              break;
              
            case 'file-complete':
              filesCompleted++;
              const issueCount = data.result?.issues?.length || 0;
              if (issueCount > 0) {
                issues.push(...data.result.issues.map(i => ({ ...i, filePath: data.relativePath })));
                process.stdout.write(`\r✅ ${data.relativePath} - ${issueCount} issues found\n`);
              } else {
                process.stdout.write(`\r✅ ${data.relativePath} - no issues\n`);
              }
              break;
              
            case 'file-error':
              filesFailed++;
              console.log(`\r❌ ${data.relativePath} - ERROR: ${data.error}`);
              break;
              
            case 'batch-complete':
              // Batch completed
              break;
              
            case 'stream-complete':
              console.log('\n✅ Stream complete!');
              resolve();
              break;
              
            case 'stream-error':
              console.error('\n❌ Stream error:', data.error);
              reject(new Error(data.error));
              break;
          }
        },
        (error) => {
          console.error('\n❌ SSE Error:', error.message);
          reject(error);
        },
        () => {
          resolve();
        }
      );

      // Handle Ctrl+C to cancel
      process.on('SIGINT', () => {
        console.log('\n\n⚠️  Cancelling validation...');
        sseReq.abort();
        // Also notify server to cancel
        makeRequest('DELETE', `/api/v1/validate/stream/${session.sessionId}`)
          .then(() => process.exit(0))
          .catch(() => process.exit(0));
      });
    });

    // Summary
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log('\n========================================');
    console.log('📊 Validation Summary');
    console.log('========================================');
    console.log(`Duration: ${duration}s`);
    console.log(`Files completed: ${filesCompleted}`);
    console.log(`Files failed: ${filesFailed}`);
    console.log(`Total issues found: ${issues.length}`);
    
    if (issues.length > 0) {
      console.log('\n📋 Issues by Severity:');
      const bySeverity = issues.reduce((acc, i) => {
        acc[i.severity] = (acc[i.severity] || 0) + 1;
        return acc;
      }, {});
      
      Object.entries(bySeverity)
        .sort(([a], [b]) => {
          const order = { critical: 0, major: 1, minor: 2, info: 3 };
          return (order[a] || 4) - (order[b] || 4);
        })
        .forEach(([severity, count]) => {
          const icon = severity === 'critical' ? '🔴' : severity === 'major' ? '🟠' : severity === 'minor' ? '🟡' : '🔵';
          console.log(`   ${icon} ${severity}: ${count}`);
        });

      console.log('\n📝 First 5 Issues:');
      issues.slice(0, 5).forEach((issue, i) => {
        console.log(`\n${i + 1}. [${issue.severity.toUpperCase()}] ${issue.filePath}:${issue.range?.startLine || '?'}`);
        console.log(`   Rule: ${issue.ruleId || 'N/A'}`);
        console.log(`   Message: ${issue.message}`);
        if (issue.confidence) {
          console.log(`   Confidence: ${(issue.confidence * 100).toFixed(0)}%`);
        }
      });
      
      if (issues.length > 5) {
        console.log(`\n   ... and ${issues.length - 5} more issues`);
      }
    }

    console.log('\n✅ Test completed successfully!');
    process.exit(0);

  } catch (error) {
    console.error('\n❌ Test failed:', error.message);
    console.error(error.stack);
    process.exit(1);
  }
}

// Run the test
runTest();
