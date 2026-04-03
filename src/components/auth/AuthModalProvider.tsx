import { createContext, useContext, useState, ReactNode, useCallback } from 'react';

interface AuthModalContextType {
  isOpen: boolean;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  showAuthModal: (context?: string, onSuccess?: () => void, intendedUrl?: string) => void;
}

const AuthModalContext = createContext<AuthModalContextType | undefined>(undefined);

export function AuthModalProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);

  const openAuthModal = () => setIsOpen(true);
  const closeAuthModal = () => setIsOpen(false);
  
  const showAuthModal = useCallback((context?: string, _onSuccess?: () => void, _intendedUrl?: string) => {
    // Store context and callbacks for the modal
    openAuthModal();
    // For now, just log the context
    if (context) {
      console.log('Auth modal opened for:', context);
    }
  }, []);

  return (
    <AuthModalContext.Provider value={{ isOpen, openAuthModal, closeAuthModal, showAuthModal }}>
      {children}
    </AuthModalContext.Provider>
  );
}

export function useAuthModal() {
  const context = useContext(AuthModalContext);
  if (context === undefined) {
    throw new Error('useAuthModal must be used within an AuthModalProvider');
  }
  return context;
}
