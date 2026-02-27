// Test file with ~200 lines to validate graph truncation fixes
// This file contains various patterns that should generate graph nodes and edges

class DataProcessor {
  private cache: Map<string, any> = new Map();
  private connection: any = null;

  constructor(private config: { host: string; port: number }) {
    this.connection = this.createConnection();
  }

  private createConnection(): any {
    return { connected: true, id: Math.random().toString() };
  }

  public async fetchData(url: string): Promise<any> {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP error: ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      console.error('Fetch error:', error);
      throw error;
    }
  }

  public processItem(item: any): any {
    if (!item || typeof item !== 'object') {
      return null;
    }

    const processed = { ...item };
    
    if (item.name) {
      processed.name = item.name.trim().toLowerCase();
    }

    if (item.value && typeof item.value === 'number') {
      processed.value = Math.round(item.value * 100) / 100;
    }

    if (item.tags && Array.isArray(item.tags)) {
      processed.tags = item.tags.filter((t: string) => t && t.length > 0);
    }

    return processed;
  }

  public async batchProcess(items: any[]): Promise<any[]> {
    const results: any[] = [];
    
    for (const item of items) {
      try {
        const processed = this.processItem(item);
        if (processed) {
          results.push(processed);
        }
      } catch (error) {
        console.warn('Processing error for item:', item, error);
      }
    }

    return results;
  }

  public cacheData(key: string, data: any): void {
    this.cache.set(key, {
      data,
      timestamp: Date.now()
    });
  }

  public getCachedData(key: string): any | null {
    const entry = this.cache.get(key);
    if (!entry) {
      return null;
    }

    // Check if cache entry is expired (1 hour)
    if (Date.now() - entry.timestamp > 3600000) {
      this.cache.delete(key);
      return null;
    }

    return entry.data;
  }

  public async cleanup(): Promise<void> {
    if (this.connection) {
      this.connection = null;
    }
    this.cache.clear();
  }
}

// Utility functions
function formatDate(date: Date): string {
  return date.toISOString().split('T')[0];
}

function parseJSON_safe(jsonString: string): any | null {
  try {
    return JSON.parse(jsonString);
  } catch {
    return null;
  }
}

function debounce<T extends (...args: any[]) => any>(
  fn: T,
  delay: number
): (...args: Parameters<T>) => void {
  let timeoutId: NodeJS.Timeout | null = null;

  return (...args: Parameters<T>) => {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
    timeoutId = setTimeout(() => fn(...args), delay);
  };
}

// Event emitter implementation
class SimpleEventEmitter {
  private listeners: Map<string, Array<(data: any) => void>> = new Map();

  on(event: string, handler: (data: any) => void): void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event)!.push(handler);
  }

  emit(event: string, data?: any): void {
    const handlers = this.listeners.get(event);
    if (handlers) {
      handlers.forEach(handler => {
        try {
          handler(data);
        } catch (error) {
          console.error('Event handler error:', error);
        }
      });
    }
  }

  off(event: string, handler: (data: any) => void): void {
    const handlers = this.listeners.get(event);
    if (handlers) {
      const index = handlers.indexOf(handler);
      if (index > -1) {
        handlers.splice(index, 1);
      }
    }
  }
}

// Async queue implementation
class AsyncQueue<T> {
  private items: T[] = [];
  private resolvers: Array<(value: T | null) => void> = [];

  push(item: T): void {
    if (this.resolvers.length > 0) {
      const resolver = this.resolvers.shift()!;
      resolver(item);
    } else {
      this.items.push(item);
    }
  }

  async pop(): Promise<T | null> {
    if (this.items.length > 0) {
      return this.items.shift()!;
    }

    return new Promise((resolve) => {
      this.resolvers.push(resolve);
    });
  }

  get size(): number {
    return this.items.length;
  }
}

// Database mock
class DatabaseMock {
  private data: Map<string, any[]> = new Map();

  async query(table: string, filter?: (item: any) => boolean): Promise<any[]> {
    const tableData = this.data.get(table) || [];
    if (filter) {
      return tableData.filter(filter);
    }
    return tableData;
  }

  async insert(table: string, item: any): Promise<void> {
    if (!this.data.has(table)) {
      this.data.set(table, []);
    }
    this.data.get(table)!.push(item);
  }

  async update(table: string, id: string, updates: any): Promise<boolean> {
    const tableData = this.data.get(table);
    if (!tableData) return false;

    const item = tableData.find(i => i.id === id);
    if (!item) return false;

    Object.assign(item, updates);
    return true;
  }

  async delete(table: string, id: string): Promise<boolean> {
    const tableData = this.data.get(table);
    if (!tableData) return false;

    const index = tableData.findIndex(i => i.id === id);
    if (index === -1) return false;

    tableData.splice(index, 1);
    return true;
  }
}

// Export all classes and functions
export {
  DataProcessor,
  SimpleEventEmitter,
  AsyncQueue,
  DatabaseMock,
  formatDate,
  parseJSON_safe,
  debounce
};

// Default export
export default DataProcessor;
