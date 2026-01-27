'use strict';

const http = require('http');
const url = require('url');

const PORT = process.env.PORT || 3000;

function corsHeaders() {
  return {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,X-API-Key'
  };
}

function sendJson(res, status, obj) {
  res.writeHead(status, corsHeaders());
  res.end(JSON.stringify(obj));
}

function handleValidateSync(req, res, body) {
  try {
    const { content = '', language = 'unknown', fileName = 'unknown' } = JSON.parse(body || '{}');
    const issues = [];

    if (typeof content === 'string') {
      if (content.includes('console.log')) {
        issues.push({
          id: 'console-log-' + Date.now(),
          message: 'Unexpected console statement',
          severity: 'minor',
          line: 1,
          column: 1,
          endLine: 1,
          endColumn: 20,
          validator: 'mock-eslint',
          ruleId: 'no-console',
          confidence: 0.9,
          tags: ['style', 'best-practice']
        });
      }

      if (/\bvar\s+/.test(content)) {
        issues.push({
          id: 'var-usage-' + Date.now(),
          message: 'Use let or const instead of var',
          severity: 'minor',
          line: 1,
          column: 1,
          endLine: 1,
          endColumn: 10,
          validator: 'mock-eslint',
          ruleId: 'no-var',
          confidence: 0.95,
          tags: ['style', 'es6'],
          suggestedFix: {
            description: 'Replace var with const',
            replacement: content.replace(/\bvar\s+/, 'const ')
          }
        });
      }

      if (/[^=]==[^=]/.test(content) || content.includes('==')) {
        issues.push({
          id: 'equality-' + Date.now(),
          message: 'Use === instead of ==',
          severity: 'major',
          line: 1,
          column: 1,
          endLine: 1,
          endColumn: 5,
          validator: 'mock-eslint',
          ruleId: 'eqeqeq',
          confidence: 0.98,
          tags: ['correctness', 'best-practice']
        });
      }
    }

    return sendJson(res, 200, {
      success: true,
      data: {
        issues,
        metadata: {
          validatorVersion: '1.0.0',
          executionTime: Math.floor(Math.random() * 100) + 10,
          validatorsUsed: ['mock-eslint'],
          language,
          fileName,
          contentLength: (content && content.length) || 0
        }
      }
    });
  } catch (e) {
    return sendJson(res, 400, {
      success: false,
      error: { message: 'Invalid JSON body', details: e.message }
    });
  }
}

const server = http.createServer((req, res) => {
  const parsed = url.parse(req.url, true);
  const method = req.method || 'GET';

  if (method === 'OPTIONS') {
    res.writeHead(204, corsHeaders());
    return res.end();
  }

  if (parsed.pathname === '/api/v1/health' && method === 'GET') {
    return sendJson(res, 200, {
      status: 'ok',
      timestamp: new Date().toISOString(),
      version: '1.0.0',
      message: 'AI Validator light API is running!'
    });
  }

  if (parsed.pathname === '/api/v1/validate/sync' && method === 'POST') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 5 * 1024 * 1024) {
        // Prevent overly large bodies
        req.destroy();
      }
    });
    req.on('end', () => handleValidateSync(req, res, body));
    return;
  }

  return sendJson(res, 404, {
    success: false,
    error: { message: `Route ${method} ${parsed.pathname} not found` }
  });
});

server.listen(PORT, () => {
  console.log(`AI Validator Light API server listening on http://localhost:${PORT}`);
  console.log(`Health:   http://localhost:${PORT}/api/v1/health`);
  console.log(`Validate: POST http://localhost:${PORT}/api/v1/validate/sync`);
});
