import { createContext, useContext, ReactNode } from 'react';

export interface SecretListItem {
  id: string;
  name: string;
  value: string;
  createdAt: string;
  updatedAt?: string;
}

interface VaultContextType {
  secrets: SecretListItem[];
  loading: boolean;
  error: Error | null;
  addSecret: (name: string, value: string) => Promise<void>;
  removeSecret: (id: string) => Promise<void>;
  updateSecret: (id: string, value: string) => Promise<void>;
}

const VaultContext = createContext<VaultContextType | undefined>(undefined);

export function VaultProvider({ children }: { children: ReactNode }) {
  // Mock implementation - replace with actual vault integration
  const value: VaultContextType = {
    secrets: [],
    loading: false,
    error: null,
    addSecret: async () => {},
    removeSecret: async () => {},
    updateSecret: async () => {},
  };

  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
}

export function useVault(): VaultContextType {
  const context = useContext(VaultContext);
  if (context === undefined) {
    throw new Error('useVault must be used within a VaultProvider');
  }
  return context;
}
