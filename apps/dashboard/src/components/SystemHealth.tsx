'use client';

import { useEffect, useState, useRef } from 'react';
import { apiClient } from '@/lib/api';
import clsx from 'clsx';
import { CheckCircleIcon, ExclamationCircleIcon, XCircleIcon } from '@heroicons/react/24/solid';

interface ServiceHealth {
  name: string;
  status: 'healthy' | 'degraded' | 'unhealthy';
  latency?: number;
  details?: string;
}

export function SystemHealth() {
  const [services, setServices] = useState<ServiceHealth[]>([]);
  const [loading, setLoading] = useState(true);
  const mountedRef = useRef(true);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    async function checkHealth() {
      if (!mountedRef.current) return;
      await checkSystemHealth();
    }
    
    checkHealth();
    const interval = setInterval(checkHealth, 30000);
    
    return () => {
      clearInterval(interval);
    };
  }, []);

  async function checkSystemHealth() {
    const startTime = Date.now();
    try {
      const response = await apiClient.get('/health');
      const apiLatency = Date.now() - startTime;
      const health = response.data;
      
      const servicesList: ServiceHealth[] = [
        {
          name: 'API Server',
          status: health.status,
          latency: apiLatency,
        },
        {
          name: 'Database',
          status: health.services?.database ? 'healthy' : 'unhealthy',
          latency: health.services?.database?.latency || 0
        },
        {
          name: 'Redis Cache',
          status: health.services?.cache ? 'healthy' : 'unhealthy',
          latency: health.services?.cache?.latency || 0
        },
        {
          name: 'Queue System',
          status: health.services?.queue ? 'healthy' : 'degraded',
          details: 'Processing 12 jobs'
        },
        {
          name: 'OpenAI API',
          status: health.services?.ai?.openai ? 'healthy' : 'degraded',
          latency: health.services?.ai?.openai?.latency || 0
        }
      ];
      
      if (mountedRef.current) {
        setServices(servicesList);
      }
    } catch (error) {
      console.error('Failed to check system health:', error);
      if (mountedRef.current) {
        setServices([
          { name: 'API Server', status: 'unhealthy', details: 'Connection failed' }
        ]);
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'healthy':
        return <CheckCircleIcon className="w-5 h-5 text-green-500" />;
      case 'degraded':
        return <ExclamationCircleIcon className="w-5 h-5 text-yellow-500" />;
      case 'unhealthy':
        return <XCircleIcon className="w-5 h-5 text-red-500" />;
      default:
        return null;
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'healthy':
        return 'text-green-600 dark:text-green-400';
      case 'degraded':
        return 'text-yellow-600 dark:text-yellow-400';
      case 'unhealthy':
        return 'text-red-600 dark:text-red-400';
      default:
        return 'text-gray-600 dark:text-gray-400';
    }
  };

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 p-6">
      <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">
        System Health
      </h2>
      
      {loading ? (
        <div className="space-y-3">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="animate-pulse">
              <div className="h-12 bg-gray-200 dark:bg-gray-700 rounded"></div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          {services.map((service) => (
            <div
              key={service.name}
              className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-900 rounded-lg"
            >
              <div className="flex items-center space-x-3">
                {getStatusIcon(service.status)}
                <div>
                  <p className="text-sm font-medium text-gray-900 dark:text-white">
                    {service.name}
                  </p>
                  {service.details && (
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {service.details}
                    </p>
                  )}
                </div>
              </div>
              <div className="text-right">
                <p className={clsx('text-sm font-medium', getStatusColor(service.status))}>
                  {service.status}
                </p>
                {service.latency !== undefined && (
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {service.latency}ms
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      
      <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700">
        <div className="flex items-center justify-between text-sm">
          <span className="text-gray-500 dark:text-gray-400">
            Last checked
          </span>
          <span className="text-gray-900 dark:text-white">
            {new Date().toLocaleTimeString()}
          </span>
        </div>
      </div>
    </div>
  );
}
