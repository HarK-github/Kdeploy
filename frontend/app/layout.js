import { Doto, Geist, Geist_Mono } from 'next/font/google';
import Nav from '@/components/Nav';
import { APP_NAME } from '@/lib/config';
import './globals.css';

const geist = Geist({ subsets: ['latin'], variable: '--font-geist' });
const geistMono = Geist_Mono({ subsets: ['latin'], variable: '--font-geist-mono' });
const doto = Doto({ subsets: ['latin'], weight: '900', variable: '--font-doto' });

export const metadata = {
  title: APP_NAME,
  description: 'Connect a Git repository, spin up an isolated Docker build container, and stream every line of output live to an instant subdomain.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable} ${doto.variable}`}>
      <body>
        <Nav />
        {children}
      </body>
    </html>
  );
}
