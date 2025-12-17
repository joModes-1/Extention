'use client';

import { useEffect, useState } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { apiClient } from '@/lib/api';
import { format } from 'date-fns';

export function UsageChart() {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchUsageData();
  }, []);

  async function fetchUsageData() {
    try {
      const response = await apiClient.get('/usage/history?days=7');
      const formattedData = response.data.data.history.map((item: any) => ({
        date: format(new Date(item.date), 'MMM dd'),
        validations: item.total,
        cacheHits: item.cacheHits,
        errors: item.errors,
      }));
      setData(formattedData);
    } catch (error) {
      console.error('Failed to fetch usage data:', error);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 p-6">
      <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">
        Usage Trends
      </h2>
      
      {loading ? (
        <div className="h-80 flex items-center justify-center">
          <div className="animate-pulse text-gray-400">Loading chart...</div>
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={320}>
          <LineChart data={data}>
            <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
            <XAxis 
              dataKey="date" 
              className="text-gray-600 dark:text-gray-400"
              stroke="currentColor"
            />
            <YAxis 
              className="text-gray-600 dark:text-gray-400"
              stroke="currentColor"
            />
            <Tooltip 
              contentStyle={{
                backgroundColor: 'rgba(31, 41, 55, 0.9)',
                border: 'none',
                borderRadius: '8px',
                color: '#fff'
              }}
            />
            <Legend />
            <Line 
              type="monotone" 
              dataKey="validations" 
              stroke="#3b82f6" 
              strokeWidth={2}
              dot={{ fill: '#3b82f6' }}
              name="Validations"
            />
            <Line 
              type="monotone" 
              dataKey="cacheHits" 
              stroke="#10b981" 
              strokeWidth={2}
              dot={{ fill: '#10b981' }}
              name="Cache Hits"
            />
            <Line 
              type="monotone" 
              dataKey="errors" 
              stroke="#ef4444" 
              strokeWidth={2}
              dot={{ fill: '#ef4444' }}
              name="Errors"
            />
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}
