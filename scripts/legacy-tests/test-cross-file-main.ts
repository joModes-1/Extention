// main.ts - Main application that imports and uses utils
// This file demonstrates cross-file issue propagation

import {
  readConfigFile,
  fetchData,
  evaluateUserInput,
  acquireConnection,
  releaseConnection,
  mergeDeep
} from './test-cross-file-utils';

class Application {
  private config: any;
  private connections: any[] = [];

  constructor(private configPath: string) {
    this.config = readConfigFile(configPath);
  }

  // Issue: Calling unsafe function without validation
  async initialize(): Promise<void> {
    if (this.config.apiEndpoint) {
      const data = await fetchData(this.config.apiEndpoint);
      this.processData(data);
    }
  }

  // Issue: Prototype pollution through merge
  loadUserPreferences(userPrefs: any): void {
    mergeDeep(this.config, userPrefs);
  }

  // Issue: Eval on user input from config
  executeDynamicCode(): any {
    if (this.config.dynamicScript) {
      return evaluateUserInput(this.config.dynamicScript);
    }
  }

  // Issue: Connection leak - acquire without release
  async performDatabaseOperations(queries: string[]): Promise<any[]> {
    const results: any[] = [];
    
    for (const query of queries) {
      const conn = acquireConnection();
      this.connections.push(conn);
      
      try {
        // Simulate query execution
        results.push({ query, connectionId: conn.id });
      } catch (err) {
        console.error('Query failed:', err);
        // Bug: Connection not released on error!
      }
    }
    
    // Bug: Only releasing last connection, not all acquired
    if (this.connections.length > 0) {
      releaseConnection(this.connections[this.connections.length - 1]);
    }
    
    return results;
  }

  private processData(data: any): void {
    console.log('Processing:', data);
  }

  // Issue: Async loop without proper error handling
  async batchProcess(items: any[]): Promise<void> {
    items.forEach(async (item) => {
      // Bug: forEach with async doesn't await!
      await this.processItem(item);
    });
  }

  private async processItem(item: any): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, 100));
    console.log('Processed:', item);
  }
}

// Usage example with issues
async function main() {
  const app = new Application('./config.json');
  
  // This will crash if config.json doesn't exist
  await app.initialize();
  
  // Prototype pollution vulnerability
  app.loadUserPreferences({
    '__proto__': {
      'polluted': true
    }
  });
  
  // Security risk: executes arbitrary code
  const result = app.executeDynamicCode();
  console.log('Dynamic result:', result);
  
  // Memory leak: connections not properly released
  await app.performDatabaseOperations([
    'SELECT * FROM users',
    'SELECT * FROM orders',
    'SELECT * FROM products'
  ]);
}

// Export for testing
export { Application, main };
