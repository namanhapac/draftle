import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: 'DRAFTLE',
  description: 'Draft real footballers with your friends and play the season.',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en">
      <body>
        <header className="top">
          <Link href="/"><strong>DRAFTLE</strong></Link>
          <nav className="row">
            <Link href="/games">My games</Link>
            <Link href="/account">Account</Link>
          </nav>
        </header>
        {children}
      </body>
    </html>
  );
}
