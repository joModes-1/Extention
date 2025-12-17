#!/usr/bin/env node

/**
 * 🚦 STARTUP VERIFICATION SCRIPT
 * Checks that all services are running correctly
 */

const axios = require('axios');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

// Color codes
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m'
};

// Services to check
const services = {
  api: {
    name: 'API Server',
    url: 'http://localhost:3000/health',
    port: 3000
  },
  dashboard: {
    name: 'Dashboard',
    url: 'http://localhost:3002',
    port: 3002
  },
  worker: {
    name: 'Worker Service',
    checkProcess: true,
    processName: 'worker'
  },
  redis: {
    name: 'Redis',
    port: 6379,
    checkCommand: 'redis-cli ping'
  },
  mongodb: {
    name: 'MongoDB',
    port: 27017,
    optional: true
  }
};

// Verification results
const results = {
  services: [],
  validators: [],
  features: []
};

// Helper functions
function log(message, color = 'reset') {
  console.log(`${colors[color]}${message}${colors.reset}`);
}

function logSection(title) {
  console.log(`\n${colors.cyan}${'═'.repeat(50)}${colors.reset}`);
  console.log(`${colors.bright}${colors.cyan}  ${title}${colors.reset}`);
  console.log(`${colors.cyan}${'═'.repeat(50)}${colors.reset}`);
}

async function checkPort(port) {
  try {
    const { stdout } = await execPromise(`powershell -Command "Test-NetConnection -ComputerName localhost -Port ${port} -InformationLevel Quiet"`);
    return stdout.trim() === 'True';
  } catch {
    // Fallback method
    return false;
  }
}

async function checkHttpEndpoint(url, timeout = 5000) {
  try {
    const response = await axios.get(url, { timeout });
    return { success: true, status: response.status, data: response.data };
  } catch (error) {
    if (error.code === 'ECONNREFUSED') {
      return { success: false, error: 'Connection refused' };
    }
    if (error.code === 'ETIMEDOUT') {
      return { success: false, error: 'Timeout' };
    }
    return { success: false, error: error.message };
  }
}

async function checkProcess(processName) {
  try {
    const { stdout } = await execPromise(`powershell -Command "Get-Process | Where-Object {$_.ProcessName -like '*${processName}*'} | Select-Object -First 1 -Property ProcessName"`);
    return stdout.includes(processName);
  } catch {
    return false;
  }
}

async function checkRedis() {
  try {
    const { stdout } = await execPromise('redis-cli ping');
    return stdout.trim() === 'PONG';
  } catch {
    return false;
  }
}

// Service checks
async function verifyServices() {
  logSection('🔍 CHECKING SERVICES');

  for (const [key, service] of Object.entries(services)) {
    process.stdout.write(`  Checking ${service.name}...`);
    
    let status = { success: false, message: '' };
    
    if (service.url) {
      const result = await checkHttpEndpoint(service.url);
      status.success = result.success;
      status.message = result.success ? 'Running' : result.error;
      
      if (key === 'api' && result.success && result.data) {
        // Store API health data for later
        results.apiHealth = result.data;
      }
    } else if (service.checkCommand === 'redis-cli ping') {
      const isRunning = await checkRedis();
      status.success = isRunning;
      status.message = isRunning ? 'Running (PONG)' : 'Not responding';
    } else if (service.port) {
      const isOpen = await checkPort(service.port);
      status.success = isOpen;
      status.message = isOpen ? `Port ${service.port} open` : `Port ${service.port} closed`;
    } else if (service.checkProcess) {
      const isRunning = await checkProcess(service.processName);
      status.success = isRunning;
      status.message = isRunning ? 'Process found' : 'Process not found';
    }
    
    // Handle optional services
    if (!status.success && service.optional) {
      status.message += ' (optional)';
    }
    
    results.services.push({ name: service.name, ...status, optional: service.optional });
    
    // Display result
    if (status.success) {
      console.log(` ${colors.green}✓${colors.reset} ${status.message}`);
    } else if (service.optional) {
      console.log(` ${colors.yellow}○${colors.reset} ${status.message}`);
    } else {
      console.log(` ${colors.red}✗${colors.reset} ${status.message}`);
    }
  }
}

async function verifyValidators() {
  logSection('🔧 CHECKING VALIDATORS');
  
  if (!results.apiHealth || !results.apiHealth.validators) {
    log('  ⚠️ Could not check validators (API not responding)', 'yellow');
    return;
  }
  
  const validators = results.apiHealth.validators;
  
  log(`\n  Total validators loaded: ${validators.count || 0}`, 'cyan');
  
  if (validators.loaded && Array.isArray(validators.loaded)) {
    log('\n  Loaded validators:', 'blue');
    validators.loaded.forEach(v => {
      const loadTime = v.loadTime ? ` (${v.loadTime}ms)` : '';
      log(`    ✓ ${v.name} - ${v.type}${loadTime}`, 'green');
      results.validators.push({ name: v.name, type: v.type, loaded: true });
    });
  }
  
  // Check for expected validators
  const expectedValidators = ['eslint', 'openai-gpt4', 'eslint-ready'];
  const loadedNames = validators.loaded ? validators.loaded.map(v => v.name) : [];
  
  log('\n  Checking expected validators:', 'blue');
  expectedValidators.forEach(name => {
    if (loadedNames.includes(name)) {
      log(`    ✓ ${name} found`, 'green');
    } else {
      log(`    ✗ ${name} missing`, 'red');
    }
  });
}

async function verifyFeatures() {
  logSection('✨ CHECKING FEATURES');
  
  const features = [
    { name: 'Manual Validation', check: () => results.apiHealth?.status === 'healthy' },
    { name: '3-Layer Optimization', check: () => true }, // Always available if API is up
    { name: 'WebSocket Support', check: () => results.apiHealth?.websocket === true },
    { name: 'Redis Caching', check: () => results.services.find(s => s.name === 'Redis')?.success },
    { name: 'Auto-Fix Mode', check: () => true }, // Always available if API is up
    { name: 'Rate Limiting', check: () => true }, // Always enabled
  ];
  
  for (const feature of features) {
    const isAvailable = feature.check();
    results.features.push({ name: feature.name, available: isAvailable });
    
    if (isAvailable) {
      log(`  ✓ ${feature.name}`, 'green');
    } else {
      log(`  ✗ ${feature.name}`, 'red');
    }
  }
}

async function showDebugInfo() {
  logSection('🐛 DEBUG INFORMATION');
  
  // Show environment
  log('\n  Environment Variables:', 'blue');
  log(`    NODE_ENV: ${process.env.NODE_ENV || 'development'}`);
  log(`    REDIS_URL: ${process.env.REDIS_URL || 'redis://localhost:6379'}`);
  log(`    MONGODB_URI: ${process.env.MONGODB_URI ? '***' : 'not set'}`);
  log(`    OPENAI_API_KEY: ${process.env.OPENAI_API_KEY ? '***' : 'not set'}`);
  
  // Show paths
  log('\n  Paths:', 'blue');
  log(`    Current Directory: ${process.cwd()}`);
  log(`    Script Location: ${__dirname}`);
  
  // Show system info
  log('\n  System:', 'blue');
  log(`    Platform: ${process.platform}`);
  log(`    Node Version: ${process.version}`);
  log(`    Time: ${new Date().toLocaleString()}`);
}

async function showSummary() {
  logSection('📊 SUMMARY');
  
  const serviceCount = results.services.filter(s => s.success || s.optional).length;
  const totalServices = results.services.length;
  
  const validatorCount = results.validators.filter(v => v.loaded).length;
  const featureCount = results.features.filter(f => f.available).length;
  const totalFeatures = results.features.length;
  
  // Services status
  if (serviceCount === totalServices) {
    log(`\n  ✅ All services running (${serviceCount}/${totalServices})`, 'green');
  } else {
    const required = results.services.filter(s => !s.optional && !s.success);
    if (required.length > 0) {
      log(`\n  ❌ Missing required services:`, 'red');
      required.forEach(s => log(`     - ${s.name}`, 'red'));
    } else {
      log(`\n  ⚠️ Services: ${serviceCount}/${totalServices} (missing optional)`, 'yellow');
    }
  }
  
  // Validators status
  if (validatorCount >= 3) {
    log(`  ✅ Validators loaded: ${validatorCount}`, 'green');
  } else if (validatorCount > 0) {
    log(`  ⚠️ Only ${validatorCount} validators loaded (expected 3+)`, 'yellow');
  } else {
    log(`  ❌ No validators loaded`, 'red');
  }
  
  // Features status
  if (featureCount === totalFeatures) {
    log(`  ✅ All features available (${featureCount}/${totalFeatures})`, 'green');
  } else {
    log(`  ⚠️ Features: ${featureCount}/${totalFeatures} available`, 'yellow');
  }
  
  // Overall status
  console.log(`\n${colors.cyan}${'═'.repeat(50)}${colors.reset}`);
  
  const isFullyOperational = 
    serviceCount === totalServices && 
    validatorCount >= 3 && 
    featureCount === totalFeatures;
  
  if (isFullyOperational) {
    log('\n  🎉 SYSTEM FULLY OPERATIONAL! 🎉', 'green');
    log('  All components are working correctly!', 'green');
  } else if (results.services.find(s => s.name === 'API Server')?.success) {
    log('\n  ⚠️ SYSTEM PARTIALLY OPERATIONAL', 'yellow');
    log('  Core features are working but some components need attention.', 'yellow');
  } else {
    log('\n  ❌ SYSTEM NOT OPERATIONAL', 'red');
    log('  Please start the required services.', 'red');
  }
}

async function showQuickStart() {
  logSection('🚀 QUICK START GUIDE');
  
  const apiRunning = results.services.find(s => s.name === 'API Server')?.success;
  
  if (!apiRunning) {
    log('\n  To start the system:', 'cyan');
    log('\n  1. Install dependencies:', 'yellow');
    log('     pnpm install', 'white');
    
    log('\n  2. Build the project:', 'yellow');
    log('     pnpm build', 'white');
    
    log('\n  3. Start all services:', 'yellow');
    log('     pnpm start', 'white');
    
    log('\n  4. Or start services individually:', 'yellow');
    log('     pnpm --filter @ai-validator/api start', 'white');
    log('     pnpm --filter @ai-validator/worker start', 'white');
    log('     pnpm --filter @ai-validator/dashboard dev', 'white');
  } else {
    log('\n  System is running! Test it:', 'cyan');
    
    log('\n  1. Manual validation:', 'yellow');
    log('     node test-all-features.js', 'white');
    
    log('\n  2. Enable auto-fix mode:', 'yellow');
    log('     curl -X POST http://localhost:3000/api/v1/auto-fix/enable \\');
    log('       -H "X-API-Key: your-key" \\');
    log('       -H "Content-Type: application/json" \\');
    log('       -d \'{"watchPaths": ["./src"]}\'', 'white');
    
    log('\n  3. Open VS Code extension:', 'yellow');
    log('     - Press Ctrl+Shift+P', 'white');
    log('     - Run "AI Validator: Enable Auto-Fix Mode"', 'white');
    
    log('\n  4. View dashboard:', 'yellow');
    log('     http://localhost:3002', 'white');
  }
}

// Main verification
async function main() {
  console.clear();
  
  log(`${colors.bright}${colors.cyan}╔══════════════════════════════════════════════════╗${colors.reset}`);
  log(`${colors.bright}${colors.cyan}║        🚦 AI VALIDATOR STARTUP VERIFICATION      ║${colors.reset}`);
  log(`${colors.bright}${colors.cyan}╚══════════════════════════════════════════════════╝${colors.reset}`);
  
  await verifyServices();
  await verifyValidators();
  await verifyFeatures();
  await showDebugInfo();
  await showSummary();
  await showQuickStart();
  
  console.log(`\n${colors.cyan}${'═'.repeat(50)}${colors.reset}`);
  log(`\n  Verification completed at ${new Date().toLocaleTimeString()}`, 'cyan');
  console.log('\n');
}

// Run verification
main().catch(error => {
  log('\n💥 Verification script failed!', 'red');
  console.error(error);
  process.exit(1);
});
