import { Providers } from '../lib/session';
import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import './portal.css';

const wixMadeforDisplay = localFont({
  src: './fonts/wix-madefor-display-latin.woff2',
  weight: '600 700',
  display: 'swap',
  variable: '--font-display',
});

const instrumentSans = localFont({
  src: './fonts/instrument-sans-latin.woff2',
  weight: '400 600',
  display: 'swap',
  variable: '--font-sans',
});

const splineSansMono = localFont({
  src: './fonts/spline-sans-mono-latin.woff2',
  weight: '600',
  display: 'swap',
  variable: '--font-mono',
});

export const metadata: Metadata = {
  title: 'Swiggy Occasion — Campus Event Food Preordering',
  description: 'Connecting campus event organisers, food vendors, and festival attendees.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${wixMadeforDisplay.variable} ${instrumentSans.variable} ${splineSansMono.variable}`}
    >
      <body className="font-sans antialiased"><Providers>{children}</Providers></body>
    </html>
  );
}
