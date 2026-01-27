'use client';

import { ReactNode } from 'react';
import { ArrowUpIcon, ArrowDownIcon } from '@heroicons/react/20/solid';
import clsx from 'clsx';

interface StatsCardProps {
  title: string;
  value: string | number;
  icon?: ReactNode;
  trend?: {
    value: number;
    isPositive: boolean;
  };
  variant?: 'default' | 'warning' | 'error' | 'success';
  loading?: boolean;
}

export function StatsCard({
  title,
  value,
  icon,
  trend,
  variant = 'default',
  loading = false,
}: StatsCardProps) {
  const variantClasses = {
    default: 'bg-white dark:bg-gray-800',
    warning: 'bg-yellow-50 dark:bg-yellow-900/20',
    error: 'bg-red-50 dark:bg-red-900/20',
    success: 'bg-green-50 dark:bg-green-900/20',
  };

  return (
    <div
      className={clsx(
        'rounded-lg p-6 shadow-sm border border-gray-200 dark:border-gray-700',
        variantClasses[variant]
      )}
    >
      <div className="flex items-center justify-between">
        <div className="flex-1">
          <p className="text-sm font-medium text-gray-600 dark:text-gray-400">
            {title}
          </p>
          <p className="mt-2 text-3xl font-semibold text-gray-900 dark:text-white">
            {loading ? (
              <span className="inline-block animate-pulse bg-gray-200 dark:bg-gray-700 h-8 w-20 rounded"></span>
            ) : (
              value
            )}
          </p>
          {trend && !loading && (
            <div className="mt-2 flex items-center text-sm">
              {trend.isPositive ? (
                <ArrowUpIcon className="h-4 w-4 text-green-500" />
              ) : (
                <ArrowDownIcon className="h-4 w-4 text-red-500" />
              )}
              <span
                className={clsx(
                  'ml-1',
                  trend.isPositive ? 'text-green-600' : 'text-red-600'
                )}
              >
                {Math.abs(trend.value)}%
              </span>
            </div>
          )}
        </div>
        {icon && (
          <div className="text-gray-400 dark:text-gray-600">{icon}</div>
        )}
      </div>
    </div>
  );
}
