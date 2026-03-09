import type { Metadata } from 'next';
import './globals.css';
import { Providers } from './providers';
import { Navigation } from '../components/Navigation';

// Font loading with fallback - handling potential Google Fonts fetch errors
let inter: { className: string } = { className: '' };

try {
  const { Inter } = require('next/font/google');
  const fontLoader = Inter({ 
    subsets: ['latin'],
    display: 'swap',
    fallback: ['system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'Arial', 'sans-serif'],
    adjustFontFallback: false,
    preload: false
  });
  inter = fontLoader;
} catch (error) {
  console.warn('Failed to load Inter font, using system fonts as fallback');
  // Use system font stack as fallback
  inter = { 
    className: 'font-sans' 
  };
}

export const metadata: Metadata = {
  title: 'AI Validator Dashboard',
  description: 'Monitor and manage your AI validation service',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className={`${inter.className || 'font-sans'} antialiased`}>
        <Providers>
          <Navigation />
          {children}
        </Providers>
      </body>
    </html>
  );
}
