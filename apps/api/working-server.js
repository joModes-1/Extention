const express = require('express');
const cors = require('cors');

const app = express();

// Middleware
app.use(cors({
  origin: ['http://localhost:3001', 'http://localhost:3002'],
  credentials: true
}));
app.use(express.json());

// Health endpoint
app.get('/api/v1/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: '1.0.0',
    message: 'AI Validator API is running!'
  });
});

// Simple validation endpoint (mock ESLint-like validation)
app.post('/api/v1/validate/sync', (req, res) => {
  const { content, language, fileName } = req.body;
  
  console.log(`Validating ${language} code:`, content?.substring(0, 100) + '...');
  
  // Mock validation results
  const issues = [];
  
  // Simple checks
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
  
  if (content.includes('var ')) {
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
        replacement: content.replace('var ', 'const ')
      }
    });
  }
  
  if (content.includes('==')) {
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
  
  res.json({
    success: true,
    data: {
      issues,
      metadata: {
        validatorVersion: '1.0.0',
        executionTime: Math.floor(Math.random() * 100) + 10,
        validatorsUsed: ['mock-eslint'],
        language,
        fileName,
        contentLength: content?.length || 0
      }
    }
  });
});

// Async validation endpoint
app.post('/api/v1/validate/async', (req, res) => {
  const jobId = 'job-' + Date.now();
  
  // Return job ID immediately
  res.json({
    success: true,
    data: {
      jobId,
      status: 'queued',
      message: 'Validation job queued'
    }
  });
  
  // Simulate async processing (in real app, this would be handled by worker)
  setTimeout(() => {
    console.log(`Async validation completed for job ${jobId}`);
  }, 2000);
});

// Error handling
app.use((err, req, res, next) => {
  console.error('API Error:', err);
  res.status(500).json({
    success: false,
    error: {
      message: err.message || 'Internal server error',
      code: 'INTERNAL_ERROR'
    }
  });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({
    success: false,
    error: {
      message: `Route ${req.method} ${req.originalUrl} not found`,
      code: 'NOT_FOUND'
    }
  });
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`🚀 AI Validator API Server running on http://localhost:${PORT}`);
  console.log(`📋 Health check: http://localhost:${PORT}/api/v1/health`);
  console.log(`🔍 Test validation: POST http://localhost:${PORT}/api/v1/validate/sync`);
  console.log('');
  console.log('Ready for VS Code extension testing!');
});
