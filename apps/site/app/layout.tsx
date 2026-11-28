import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'GLAYR',
  description: "Your phone can be faked. Your glasses can't.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <main>
          <nav>
            <a href="/" className="brand">
              GLAYR
            </a>
            <a href="/verify">Verify a receipt</a>
          </nav>
          {children}
          <footer>
            Hackathon build for Heads Up: Even Realities. Testnet, demo trading and sandbox only. No
            real funds.
          </footer>
        </main>
      </body>
    </html>
  );
}
