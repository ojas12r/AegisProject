import type { Metadata } from 'next';
import '@fontsource-variable/instrument-sans/wght.css';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Aegis: five models vote on a stock, and you see every vote',
    template: '%s | Aegis',
  },
  description:
    'Five independent models and agents weigh in on a stock. Aegis shows who said what, how much it counted, and how the method did on data it had never seen.',
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
