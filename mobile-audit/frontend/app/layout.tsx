import './globals.css';
import type { ReactNode } from 'react';

export const metadata = {
  title: 'Mobile Audit — Firebase Test Lab, Perfetto y Maestro',
  description: 'Analiza APKs: portabilidad (Firebase Test Lab), rendimiento (Perfetto) y funcionalidad (Maestro).',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
