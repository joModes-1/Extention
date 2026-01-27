import { EventEmitter } from 'events';

export interface MetricPoint {
  name: string;
  value: number;
  timestamp: number;
  labels?: Record<string, string>;
}

export interface Histogram {
  name: string;
  buckets: number[];
  values: number[];
  sum: number;
  count: number;
}

export interface Counter {
  name: string;
  value: number;
  labels?: Record<string, string>;
}

export interface Gauge {
  name: string;
  value: number;
  labels?: Record<string, string>;
}

export interface PerformanceMetrics {
  counters: Map<string, Counter>;
  gauges: Map<string, Gauge>;
  histograms: Map<string, Histogram>;
  customMetrics: Map<string, any>;
}

/**
 * Performance Monitor with Prometheus-style metrics
 */
export class PerformanceMonitor extends EventEmitter {
  private metrics: PerformanceMetrics;
  private timers: Map<string, number> = new Map();
  private intervals: Map<string, NodeJS.Timeout> = new Map();
  
  // Configuration
  private config = {
    flushInterval: 60000, // 1 minute
    retentionPeriod: 3600000, // 1 hour
    maxMetricAge: 86400000, // 24 hours
    enableAutoFlush: true,
    enableMemoryMonitoring: true,
    enableCPUMonitoring: true,
    samplingRate: 1
  };

  constructor(config?: Partial<typeof PerformanceMonitor.prototype.config>) {
    super();
    
    this.metrics = {
      counters: new Map(),
      gauges: new Map(),
      histograms: new Map(),
      customMetrics: new Map()
    };

    this.config = { ...this.config, ...config };

    if (this.config.enableAutoFlush) {
      this.startAutoFlush();
    }

    if (this.config.enableMemoryMonitoring) {
      this.startMemoryMonitoring();
    }

    if (this.config.enableCPUMonitoring) {
      this.startCPUMonitoring();
    }
  }

  /**
   * Increment a counter metric
   */
  public increment(name: string, value: number = 1, labels?: Record<string, string>): void {
    const key = this.getMetricKey(name, labels);
    const counter = this.metrics.counters.get(key) || { name, value: 0, labels };
    counter.value += value;
    this.metrics.counters.set(key, counter);
    
    this.emit('metric:counter', { name, value: counter.value, labels });
  }

  /**
   * Decrement a counter metric
   */
  public decrement(name: string, value: number = 1, labels?: Record<string, string>): void {
    this.increment(name, -value, labels);
  }

  /**
   * Set a gauge metric
   */
  public setGauge(name: string, value: number, labels?: Record<string, string>): void {
    const key = this.getMetricKey(name, labels);
    const gauge: Gauge = { name, value, labels };
    this.metrics.gauges.set(key, gauge);
    
    this.emit('metric:gauge', gauge);
  }

  /**
   * Record a histogram observation
   */
  public observe(name: string, value: number, labels?: Record<string, string>): void {
    const key = this.getMetricKey(name, labels);
    let histogram = this.metrics.histograms.get(key);
    
    if (!histogram) {
      histogram = {
        name,
        buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
        values: [],
        sum: 0,
        count: 0
      };
      this.metrics.histograms.set(key, histogram);
    }
    
    histogram.values.push(value);
    histogram.sum += value;
    histogram.count++;
    
    this.emit('metric:histogram', { name, value, labels });
  }

  /**
   * Start a timer
   */
  public startTimer(name: string): () => number {
    const startTime = Date.now();
    this.timers.set(name, startTime);
    
    return () => {
      const endTime = Date.now();
      const duration = endTime - startTime;
      this.observe(`${name}_duration_ms`, duration);
      this.timers.delete(name);
      return duration;
    };
  }

  /**
   * Record a timing
   */
  public timing(name: string, duration: number, labels?: Record<string, string>): void {
    this.observe(`${name}_duration_ms`, duration, labels);
  }

  /**
   * Track async operation
   */
  public async trackAsync<T>(
    name: string,
    operation: () => Promise<T>,
    labels?: Record<string, string>
  ): Promise<T> {
    const timer = this.startTimer(name);
    
    try {
      const result = await operation();
      this.increment(`${name}_success`, 1, labels);
      return result;
    } catch (error) {
      this.increment(`${name}_error`, 1, labels);
      throw error;
    } finally {
      timer();
    }
  }

  /**
   * Get all metrics in Prometheus format
   */
  public getPrometheusMetrics(): string {
    const lines: string[] = [];
    
    // Counters
    for (const [key, counter] of this.metrics.counters) {
      const labels = this.formatLabels(counter.labels);
      lines.push(`# TYPE ${counter.name} counter`);
      lines.push(`${counter.name}${labels} ${counter.value}`);
    }
    
    // Gauges
    for (const [key, gauge] of this.metrics.gauges) {
      const labels = this.formatLabels(gauge.labels);
      lines.push(`# TYPE ${gauge.name} gauge`);
      lines.push(`${gauge.name}${labels} ${gauge.value}`);
    }
    
    // Histograms
    for (const [key, histogram] of this.metrics.histograms) {
      lines.push(`# TYPE ${histogram.name} histogram`);
      
      // Calculate bucket counts
      const bucketCounts = this.calculateBuckets(histogram);
      for (let i = 0; i < histogram.buckets.length; i++) {
        lines.push(`${histogram.name}_bucket{le="${histogram.buckets[i]}"} ${bucketCounts[i]}`);
      }
      lines.push(`${histogram.name}_bucket{le="+Inf"} ${histogram.count}`);
      lines.push(`${histogram.name}_sum ${histogram.sum}`);
      lines.push(`${histogram.name}_count ${histogram.count}`);
    }
    
    return lines.join('\n');
  }

  /**
   * Get metrics as JSON
   */
  public getMetricsJSON(): any {
    const result: any = {
      timestamp: Date.now(),
      counters: {},
      gauges: {},
      histograms: {},
      system: this.getSystemMetrics()
    };
    
    // Convert counters
    for (const [key, counter] of this.metrics.counters) {
      result.counters[key] = {
        value: counter.value,
        labels: counter.labels
      };
    }
    
    // Convert gauges
    for (const [key, gauge] of this.metrics.gauges) {
      result.gauges[key] = {
        value: gauge.value,
        labels: gauge.labels
      };
    }
    
    // Convert histograms
    for (const [key, histogram] of this.metrics.histograms) {
      result.histograms[key] = {
        count: histogram.count,
        sum: histogram.sum,
        mean: histogram.count > 0 ? histogram.sum / histogram.count : 0,
        percentiles: this.calculatePercentiles(histogram),
        min: Math.min(...histogram.values),
        max: Math.max(...histogram.values)
      };
    }
    
    return result;
  }

  /**
   * Calculate percentiles for histogram
   */
  private calculatePercentiles(histogram: Histogram): Record<string, number> {
    if (histogram.values.length === 0) {
      return { p50: 0, p90: 0, p95: 0, p99: 0 };
    }
    
    const sorted = [...histogram.values].sort((a, b) => a - b);
    const percentile = (p: number) => {
      const index = Math.ceil((p / 100) * sorted.length) - 1;
      return sorted[Math.max(0, index)];
    };
    
    return {
      p50: percentile(50),
      p90: percentile(90),
      p95: percentile(95),
      p99: percentile(99)
    };
  }

  /**
   * Calculate bucket counts for histogram
   */
  private calculateBuckets(histogram: Histogram): number[] {
    const counts = new Array(histogram.buckets.length).fill(0);
    
    for (const value of histogram.values) {
      for (let i = 0; i < histogram.buckets.length; i++) {
        if (value <= histogram.buckets[i]) {
          counts[i]++;
        }
      }
    }
    
    return counts;
  }

  /**
   * Get system metrics
   */
  private getSystemMetrics(): any {
    const memoryUsage = process.memoryUsage();
    const cpuUsage = process.cpuUsage();
    
    return {
      memory: {
        heapUsed: memoryUsage.heapUsed,
        heapTotal: memoryUsage.heapTotal,
        rss: memoryUsage.rss,
        external: memoryUsage.external
      },
      cpu: {
        user: cpuUsage.user,
        system: cpuUsage.system
      },
      uptime: process.uptime()
    };
  }

  /**
   * Start memory monitoring
   */
  private startMemoryMonitoring(): void {
    const interval = setInterval(() => {
      const memory = process.memoryUsage();
      this.setGauge('nodejs_memory_heap_used_bytes', memory.heapUsed);
      this.setGauge('nodejs_memory_heap_total_bytes', memory.heapTotal);
      this.setGauge('nodejs_memory_rss_bytes', memory.rss);
    }, 30000); // Every 30 seconds
    
    this.intervals.set('memory', interval);
  }

  /**
   * Start CPU monitoring
   */
  private startCPUMonitoring(): void {
    let previousCPU = process.cpuUsage();
    
    const interval = setInterval(() => {
      const currentCPU = process.cpuUsage(previousCPU);
      this.setGauge('nodejs_cpu_user_seconds', currentCPU.user / 1000000);
      this.setGauge('nodejs_cpu_system_seconds', currentCPU.system / 1000000);
      previousCPU = process.cpuUsage();
    }, 30000); // Every 30 seconds
    
    this.intervals.set('cpu', interval);
  }

  /**
   * Start auto-flush
   */
  private startAutoFlush(): void {
    const interval = setInterval(() => {
      this.flush();
    }, this.config.flushInterval);
    
    this.intervals.set('flush', interval);
  }

  /**
   * Flush metrics
   */
  public flush(): void {
    this.emit('metrics:flush', this.getMetricsJSON());
    
    // Clear old histogram values
    for (const histogram of this.metrics.histograms.values()) {
      histogram.values = [];
    }
  }

  /**
   * Reset all metrics
   */
  public reset(): void {
    this.metrics.counters.clear();
    this.metrics.gauges.clear();
    this.metrics.histograms.clear();
    this.metrics.customMetrics.clear();
    this.timers.clear();
  }

  /**
   * Get metric key
   */
  private getMetricKey(name: string, labels?: Record<string, string>): string {
    if (!labels || Object.keys(labels).length === 0) {
      return name;
    }
    
    const labelStr = Object.entries(labels)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}="${v}"`)
      .join(',');
    
    return `${name}{${labelStr}}`;
  }

  /**
   * Format labels for Prometheus
   */
  private formatLabels(labels?: Record<string, string>): string {
    if (!labels || Object.keys(labels).length === 0) {
      return '';
    }
    
    const labelStr = Object.entries(labels)
      .map(([k, v]) => `${k}="${v}"`)
      .join(',');
    
    return `{${labelStr}}`;
  }

  /**
   * Destroy monitor
   */
  public destroy(): void {
    // Clear all intervals
    for (const interval of this.intervals.values()) {
      clearInterval(interval);
    }
    
    this.intervals.clear();
    this.reset();
    this.removeAllListeners();
  }
}

// Export singleton instance
export const performanceMonitor = new PerformanceMonitor();
