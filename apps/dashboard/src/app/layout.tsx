import type { Metadata } from 'next';
import Script from 'next/script';
import './globals.css';
import { Providers } from './providers';
import { Navigation } from '../components/Navigation';

export const metadata: Metadata = {
  title: {
    default: 'Villa Code - AI-Powered Code Reviewer',
    template: '%s | Villa Code'
  },
  description: 'Villa Code brings senior-level code review directly to your editor. Catch security flaws, logic errors, and architectural debt before they ever hit your repository.',
  keywords: [
    'Villa Code',
    'AI code review',
    'code validation',
    'VS Code extension',
    'Claude AI',
    'GPT code analysis',
    'bug detection',
    'code quality',
    'automated code review',
    'AI-powered validation',
    'developer tools'
  ],
  authors: [{ name: 'Villa Code Team' }],
  creator: 'Villa Code',
  publisher: 'Villa Code',
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  metadataBase: new URL('https://villacode.io'), // Updated to reflect branding
  alternates: {
    canonical: '/',
  },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: 'https://villacode.io',
    title: 'Villa Code - AI-Powered Code Reviewer',
    description: 'Villa Code brings senior-level code review directly to your editor. Catch security flaws, logic errors, and architectural debt before they ever hit your repository.',
    siteName: 'Villa Code',
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Villa Code - AI-Powered Code Reviewer'
      }
    ]
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Villa Code - AI-Powered Code Reviewer',
    description: 'Villa Code brings senior-level code review directly to your editor. Catch security flaws, logic errors, and architectural debt before they ever hit your repository.',
    images: ['/og-image.png'],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">
        <Providers>
          <Navigation />
          {children}
        </Providers>
        <Script 
          src="https://cloud.umami.is/script.js" 
          data-website-id="6a156f77-b75b-447a-8e48-def15cc6e8bf"
          strategy="afterInteractive"
        />
      </body>
    </html>
  );
}
