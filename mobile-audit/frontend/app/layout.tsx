import './globals.css';
import type { ReactNode } from 'react';

export const metadata = {
  title: 'Mobile Audit — Portabilidad, Conectividad y Seguridad',
  description: 'Analiza APKs: portabilidad, conectividad (WiFi/Bluetooth/datos) y vulnerabilidades (SQLi, XSS, headers).',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
