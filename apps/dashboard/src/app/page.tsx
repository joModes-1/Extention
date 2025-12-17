'use client';

import { useEffect, useState } from 'react';
import { 
  ChartBarIcon, 
  ShieldCheckIcon, 
  ClockIcon,
  UserGroupIcon,
  CpuChipIcon,
  ExclamationTriangleIcon
} from '@heroicons/react/24/outline';
import { StatsCard } from '@/components/StatsCard';
import { UsageChart } from '@/components/UsageChart';
import { RecentValidations } from '@/components/RecentValidations';
import { SystemHealth } from '@/components/SystemHealth';
import { apiClient } from '@/lib/api';

export default function DashboardPage() {
  const [stats, setStats] = useState({
    totalValidations: 0,
    todayValidations: 0,
    activeUsers: 0,
    cacheHitRate: 0,
    avgLatency: 0,
    errorRate: 0
  });

  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchDashboardData();
    const interval = setInterval(fetchDashboardData, 30000); // Refresh every 30 seconds
    return () => clearInterval(interval);
  }, []);

  async function fetchDashboardData() {
    try {
      const [statsRes, healthRes] = await Promise.all([
        apiClient.get('/admin/stats'),
        apiClient.get('/health')
      ]);
      
      setStats(statsRes.data.data);
      setLoading(false);
    } catch (error) {
      console.error('Failed to fetch dashboard data:', error);
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">
            AI Validator Dashboard
          </h1>
          <p className="mt-2 text-gray-600 dark:text-gray-400">
            Monitor validation service performance and usage
          </p>
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4 mb-8">
          <StatsCard
            title="Total Validations"
            value={stats.totalValidations.toLocaleString()}
            icon={<ChartBarIcon className="w-6 h-6" />}
            trend={{ value: 12, isPositive: true }}
            loading={loading}
          />
          <StatsCard
            title="Today's Validations"
            value={stats.todayValidations.toLocaleString()}
            icon={<ShieldCheckIcon className="w-6 h-6" />}
            trend={{ value: 5, isPositive: true }}
            loading={loading}
          />
          <StatsCard
            title="Active Users"
            value={stats.activeUsers.toLocaleString()}
            icon={<UserGroupIcon className="w-6 h-6" />}
            loading={loading}
          />
          <StatsCard
            title="Cache Hit Rate"
            value={`${(stats.cacheHitRate * 100).toFixed(1)}%`}
            icon={<CpuChipIcon className="w-6 h-6" />}
            trend={{ value: 2, isPositive: true }}
            loading={loading}
          />
          <StatsCard
            title="Avg Latency"
            value={`${stats.avgLatency}ms`}
            icon={<ClockIcon className="w-6 h-6" />}
            trend={{ value: -8, isPositive: true }}
            loading={loading}
          />
          <StatsCard
            title="Error Rate"
            value={`${(stats.errorRate * 100).toFixed(2)}%`}
            icon={<ExclamationTriangleIcon className="w-6 h-6" />}
            trend={{ value: -0.5, isPositive: true }}
            loading={loading}
            variant={stats.errorRate > 0.01 ? 'warning' : 'default'}
          />
        </div>

        {/* Main Content Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2">
            <UsageChart />
          </div>
          <div>
            <SystemHealth />
          </div>
        </div>

        {/* Recent Validations */}
        <div className="mt-8">
          <RecentValidations />
        </div>
      </div>
    </div>
  );
}
