import './globals.css';
import type { ReactNode } from 'react';

export const metadata = {
  title: 'Mobile Audit — Maestro, Perfetto y AWS Device Farm',
  description: 'Analiza APKs: funcionalidad y rendimiento real (Maestro + Perfetto) y portabilidad en 3 dispositivos reales (AWS Device Farm).',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
