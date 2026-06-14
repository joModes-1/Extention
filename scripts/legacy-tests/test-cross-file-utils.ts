// utils.ts - Helper functions with potential issues
// This file contains functions that may cause issues when called from other files

import * as fs from 'fs';

// Issue: Unsafe file read - no error handling for missing files
export function readConfigFile(path: string): any {
  // Potential crash if file doesn't exist
  const content = fs.readFileSync(path, 'utf-8');
  return JSON.parse(content);
}

// Issue: Memory leak - creates closure that holds reference
export function createMemoizedFunction<T>(fn: () => T): () => T {
  let cache: T | undefined;
  const memoized = () => {
    if (cache === undefined) {
      cache = fn();
    }
    return cache;
  };
  // Issue: cache is never cleared, memory leak potential
  return memoized;
}

// Issue: Async function without proper error boundary
export async function fetchData(url: string): Promise<any> {
  const response = await fetch(url);
  // No status check - assumes success
  return response.json();
}

// Issue: Callback with potential for unhandled rejection
export function processWithCallback(
  data: any,
  callback: (err: Error | null, result?: any) => void
): void {
  try {
    const result = JSON.stringify(data);
    callback(null, result);
  } catch (err) {
    callback(err as Error);
  }
}

// Issue: Race condition potential - shared mutable state
let connectionPool: any[] = [];

export function acquireConnection(): any {
  if (connectionPool.length > 0) {
    return connectionPool.pop();
  }
  return createNewConnection();
}

export function releaseConnection(conn: any): void {
  connectionPool.push(conn);
}

function createNewConnection(): any {
  return { id: Math.random(), connected: true };
}

// Issue: Insecure eval usage (security risk)
export function evaluateUserInput(input: string): any {
  // Security vulnerability: eval on user input
  return eval(input);
}

// Issue: Prototype pollution vulnerability
export function mergeDeep(target: any, source: any): any {
  for (const key in source) {
    if (typeof source[key] === 'object' && source[key] !== null) {
      if (!target[key]) target[key] = {};
      mergeDeep(target[key], source[key]);
    } else {
      target[key] = source[key];
    }
  }
  return target;
}

// Export all for cross-file analysis testing
export default {
  readConfigFile,
  createMemoizedFunction,
  fetchData,
  processWithCallback,
  acquireConnection,
  releaseConnection,
  evaluateUserInput,
  mergeDeep
};
