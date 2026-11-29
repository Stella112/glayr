import type { Metadata, Viewport } from 'next';
import { Fragment_Mono, Geist, Instrument_Serif } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';

const sans = Geist({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = Fragment_Mono({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-mono',
  display: 'swap',
});
const serif = Instrument_Serif({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-serif',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'GLAYR',
  description:
    "Your phone can be faked. Your glasses can't. Money-safety for crypto users on Telegram and Even G2 smart glasses.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fbfdf6' },
    { media: '(prefers-color-scheme: dark)', color: '#0b120d' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${serif.variable}`}>
      <body>
        <header className="nav">
          <div className="nav-inner">
            <a href="/" className="wordmark" aria-label="GLAYR home">
              <span className="wordmark-mark" aria-hidden="true">
                ◐◑
              </span>
              GLAYR
            </a>
            <nav className="nav-links">
              <a href="/#features">Features</a>
              <a href="/verify">Verify</a>
              <a className="btn btn-dark btn-sm" href="https://t.me/Glayrbot">
                Open in Telegram
              </a>
            </nav>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
