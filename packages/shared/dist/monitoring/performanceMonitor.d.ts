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
export declare class PerformanceMonitor extends EventEmitter {
    private metrics;
    private timers;
    private intervals;
    private config;
    constructor(config?: Partial<typeof PerformanceMonitor.prototype.config>);
    /**
     * Increment a counter metric
     */
    increment(name: string, value?: number, labels?: Record<string, string>): void;
    /**
     * Decrement a counter metric
     */
    decrement(name: string, value?: number, labels?: Record<string, string>): void;
    /**
     * Set a gauge metric
     */
    setGauge(name: string, value: number, labels?: Record<string, string>): void;
    /**
     * Record a histogram observation
     */
    observe(name: string, value: number, labels?: Record<string, string>): void;
    /**
     * Start a timer
     */
    startTimer(name: string): () => number;
    /**
     * Record a timing
     */
    timing(name: string, duration: number, labels?: Record<string, string>): void;
    /**
     * Track async operation
     */
    trackAsync<T>(name: string, operation: () => Promise<T>, labels?: Record<string, string>): Promise<T>;
    /**
     * Get all metrics in Prometheus format
     */
    getPrometheusMetrics(): string;
    /**
     * Get metrics as JSON
     */
    getMetricsJSON(): any;
    /**
     * Calculate percentiles for histogram
     */
    private calculatePercentiles;
    /**
     * Calculate bucket counts for histogram
     */
    private calculateBuckets;
    /**
     * Get system metrics
     */
    private getSystemMetrics;
    /**
     * Start memory monitoring
     */
    private startMemoryMonitoring;
    /**
     * Start CPU monitoring
     */
    private startCPUMonitoring;
    /**
     * Start auto-flush
     */
    private startAutoFlush;
    /**
     * Flush metrics
     */
    flush(): void;
    /**
     * Reset all metrics
     */
    reset(): void;
    /**
     * Get metric key
     */
    private getMetricKey;
    /**
     * Format labels for Prometheus
     */
    private formatLabels;
    /**
     * Destroy monitor
     */
    destroy(): void;
}
export declare const performanceMonitor: PerformanceMonitor;
//# sourceMappingURL=performanceMonitor.d.ts.map