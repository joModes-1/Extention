import { createContext, useContext, useState, useCallback, ReactNode } from 'react';
import { AppWithFavoriteStatus } from '@/api-types';

interface AppsDataContextType {
  allApps: AppWithFavoriteStatus[];
  recentApps: AppWithFavoriteStatus[];
  favoriteApps: AppWithFavoriteStatus[];
  moreRecentAvailable: boolean;
  loading: {
    allApps: boolean;
    recentApps: boolean;
    favoriteApps: boolean;
  };
  error: {
    allApps: Error | null;
    recentApps: Error | null;
    favoriteApps: Error | null;
  };
  refetchAllApps: () => Promise<void>;
  refetchRecentApps: () => Promise<void>;
  refetchFavoriteApps: () => Promise<void>;
}

const AppsDataContext = createContext<AppsDataContextType | undefined>(undefined);

export function AppsDataProvider({ children }: { children: ReactNode }) {
  const [allApps, setAllApps] = useState<AppWithFavoriteStatus[]>([]);
  const [recentApps, setRecentApps] = useState<AppWithFavoriteStatus[]>([]);
  const [favoriteApps, setFavoriteApps] = useState<AppWithFavoriteStatus[]>([]);
  const [moreRecentAvailable, setMoreRecentAvailable] = useState(false);
  
  const [loading, setLoading] = useState({
    allApps: false,
    recentApps: false,
    favoriteApps: false,
  });
  
  const [error, setError] = useState({
    allApps: null as Error | null,
    recentApps: null as Error | null,
    favoriteApps: null as Error | null,
  });

  const refetchAllApps = useCallback(async () => {
    setLoading(prev => ({ ...prev, allApps: true }));
    try {
      // Mock data for now - replace with actual API call
      const mockApps: AppWithFavoriteStatus[] = [
        { id: '1', name: 'App 1', description: 'First app', isFavorite: false },
        { id: '2', name: 'App 2', description: 'Second app', isFavorite: true },
      ];
      setAllApps(mockApps);
      setError(prev => ({ ...prev, allApps: null }));
    } catch (err) {
      setError(prev => ({ ...prev, allApps: err instanceof Error ? err : new Error('Failed to fetch apps') }));
    } finally {
      setLoading(prev => ({ ...prev, allApps: false }));
    }
  }, []);

  const refetchRecentApps = useCallback(async () => {
    setLoading(prev => ({ ...prev, recentApps: true }));
    try {
      // Mock data for now
      const mockRecent: AppWithFavoriteStatus[] = [
        { id: '1', name: 'Recent App 1', description: 'Recently used app', isFavorite: false },
      ];
      setRecentApps(mockRecent);
      setMoreRecentAvailable(false);
      setError(prev => ({ ...prev, recentApps: null }));
    } catch (err) {
      setError(prev => ({ ...prev, recentApps: err instanceof Error ? err : new Error('Failed to fetch recent apps') }));
    } finally {
      setLoading(prev => ({ ...prev, recentApps: false }));
    }
  }, []);

  const refetchFavoriteApps = useCallback(async () => {
    setLoading(prev => ({ ...prev, favoriteApps: true }));
    try {
      // Mock data for now
      const mockFavorites: AppWithFavoriteStatus[] = [
        { id: '2', name: 'Favorite App', description: 'A favorite app', isFavorite: true },
      ];
      setFavoriteApps(mockFavorites);
      setError(prev => ({ ...prev, favoriteApps: null }));
    } catch (err) {
      setError(prev => ({ ...prev, favoriteApps: err instanceof Error ? err : new Error('Failed to fetch favorite apps') }));
    } finally {
      setLoading(prev => ({ ...prev, favoriteApps: false }));
    }
  }, []);

  return (
    <AppsDataContext.Provider value={{ 
      allApps, 
      recentApps, 
      favoriteApps,
      moreRecentAvailable,
      loading, 
      error, 
      refetchAllApps,
      refetchRecentApps,
      refetchFavoriteApps,
    }}>
      {children}
    </AppsDataContext.Provider>
  );
}

export function useAppsData() {
  const context = useContext(AppsDataContext);
  if (context === undefined) {
    throw new Error('useAppsData must be used within an AppsDataProvider');
  }
  return context;
}
