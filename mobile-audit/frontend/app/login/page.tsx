'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { login, register } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const result = mode === 'login' ? await login(email, password) : await register(email, password);
      localStorage.setItem('mobile-audit-token', result.token);
      localStorage.setItem('mobile-audit-email', result.email);
      router.push('/');
    } catch (err: any) {
      setError(err.message || 'Algo salió mal.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="container" style={{ maxWidth: 380 }}>
      <h1>Mobile Audit</h1>
      <div className="card">
        <div className="tabs">
          <div className={`tab ${mode === 'login' ? 'active' : ''}`} onClick={() => setMode('login')}>
            Iniciar sesión
          </div>
          <div className={`tab ${mode === 'register' ? 'active' : ''}`} onClick={() => setMode('register')}>
            Crear cuenta
          </div>
        </div>

        <form onSubmit={onSubmit}>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="password">Contraseña</label>
            <input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>

          {error && <div className="error-box">{error}</div>}

          <button type="submit" disabled={loading} style={{ width: '100%' }}>
            {loading ? 'Un momento…' : mode === 'login' ? 'Ingresar' : 'Registrarme'}
          </button>
        </form>
      </div>
    </div>
  );
}
