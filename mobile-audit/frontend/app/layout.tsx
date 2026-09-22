import './globals.css';
import type { ReactNode } from 'react';

export const metadata = {
  title: 'Mobile Audit — Maestro, Perfetto & AWS Device Farm',
  description: 'Auditoría integral de APKs: funcionalidad automatizada, rendimiento de hardware en tiempo real y portabilidad multi-dispositivo.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}

