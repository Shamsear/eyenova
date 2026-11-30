import type { Metadata, Viewport } from 'next';
import { Public_Sans, JetBrains_Mono } from 'next/font/google';
import { PwaRegister } from '@/components/shared/pwa-register';
import './globals.css';

const publicSans = Public_Sans({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-mono',
  display: 'swap',
});

export const viewport: Viewport = {
  themeColor: '#0B1220',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export const metadata: Metadata = {
  title: 'EyeNova POS — Optical Retail Register & ERP',
  description: 'Precision optical boutique register, batch inventory, and multi-channel ERP.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'EyeNova POS',
  },
  formatDetection: {
    telephone: false,
    date: false,
    email: false,
    address: false,
  },
  icons: {
    icon: '/logo.png',
    apple: '/logo.png',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`h-full antialiased ${publicSans.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-full flex flex-col bg-[#F5F7FA] text-[#0B1220] font-sans selection:bg-[#DBEAFE] selection:text-[#1E3A8A] touch-manipulation">
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
