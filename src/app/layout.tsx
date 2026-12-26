import type { Metadata } from 'next';
import { Instrument_Sans, JetBrains_Mono, Pixelify_Sans, Silkscreen } from 'next/font/google';
import { Suspense } from 'react';
import './globals.css';
import { NextBanner } from '@/components/NextBanner';
import { Presence } from '@/components/Presence';

const pixelify = Pixelify_Sans({ subsets: ['latin'], variable: '--font-pixelify' });
const instrument = Instrument_Sans({ subsets: ['latin', 'latin-ext'], variable: '--font-instrument' });
const silkscreen = Silkscreen({ subsets: ['latin'], weight: ['400', '700'], variable: '--font-silkscreen' });
const jetbrains = JetBrains_Mono({ subsets: ['latin'], weight: ['500', '700'], variable: '--font-jetbrains' });

export const metadata: Metadata = {
  title: 'DRAF-TLE',
  description: 'Draft real footballers with your friends and play the season.',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={`${pixelify.variable} ${instrument.variable} ${silkscreen.variable} ${jetbrains.variable}`}>
      <body><Suspense fallback={null}><NextBanner /></Suspense>{children}<Presence /></body>
    </html>
  );
}
