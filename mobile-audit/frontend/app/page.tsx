'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  uploadApk,
  getFunctionalStatus,
  runFunctionalTest,
  getConnectedDevices,
  runMultiDevice,
  getDeviceFarmStatus,
  getDeviceFarmDevices,
  runDeviceFarm,
  getDeviceFarmRun,
  getDeviceFarmRunDevices,
} from '@/lib/api';

export default function Home() {
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
  const [apk, setApk] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'funcional' | 'usb' | 'aws'>('funcional');

  const [funcionalStatus, setFuncionalStatus] = useState<any>(null);
  const [funcionalResult, setFuncionalResult] = useState<any>(null);
  const [funcionalRunning, setFuncionalRunning] = useState(false);
  const [flowYaml, setFlowYaml] = useState('');

  const [deviceFarmStatus, setDeviceFarmStatus] = useState<any>(null);
  const [deviceFarmRun, setDeviceFarmRun] = useState<any>(null);
  const [deviceFarmDevices, setDeviceFarmDevices] = useState<any[]>([]);
  const [deviceFarmDevicesLoading, setDeviceFarmDevicesLoading] = useState(false);

  const [usbDevices, setUsbDevices] = useState<any[]>([]);
  const [usbRunning, setUsbRunning] = useState(false);
  const [usbResult, setUsbResult] = useState<any>(null);
  const [refreshingUsb, setRefreshingUsb] = useState(false);

  function refreshUsbDevices() {
    setRefreshingUsb(true);
    getConnectedDevices()
      .then(setUsbDevices)
      .catch(() => setUsbDevices([]))
      .finally(() => setRefreshingUsb(false));
  }

  useEffect(() => {
    getFunctionalStatus().then(setFuncionalStatus).catch(() => {});
    getDeviceFarmStatus()
      .then((s) => {
        setDeviceFarmStatus(s);
        if (s?.available) {
          setDeviceFarmDevicesLoading(true);
          getDeviceFarmDevices()
            .then((d) => setDeviceFarmDevices(d?.devices || []))
            .catch(() => {})
            .finally(() => setDeviceFarmDevicesLoading(false));
        }
      })
      .catch(() => {});
    refreshUsbDevices();
    setUserEmail(localStorage.getItem('mobile-audit-email'));
  }, []);

  function logout() {
    localStorage.removeItem('mobile-audit-token');
    localStorage.removeItem('mobile-audit-email');
    setUserEmail(null);
    router.push('/login');
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    setApk(null);
    setFuncionalResult(null);
    setDeviceFarmRun(null);
    try {
      const result = await uploadApk(file);
      setApk(result);
    } catch (err: any) {
      setError(err.message || 'Error al subir el APK. ¿Está el backend corriendo en el puerto 3001?');
    } finally {
      setUploading(false);
    }
  }

  async function runFuncional() {
    if (!apk) return;
    setFuncionalRunning(true);
    setError(null);
    try {
      const res = await runFunctionalTest(apk.id, flowYaml || undefined);
      setFuncionalResult(res);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setFuncionalRunning(false);
    }
  }

  async function correrEnUsb() {
    if (!apk) return;
    setUsbRunning(true);
    setError(null);
    try {
      setUsbResult(await runMultiDevice(apk.id, flowYaml || undefined));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setUsbRunning(false);
    }
  }

  async function correrEnAws(deviceArns: string[]) {
    if (!apk || !flowYaml.trim() || !deviceArns.length) return;
    setError(null);
    try {
      const started = await runDeviceFarm(apk.id, flowYaml, deviceArns);
      if (!started.available) {
        setError(started.message);
        return;
      }
      setDeviceFarmRun({ status: 'SCHEDULING', runArn: started.runArn, consoleUrl: started.consoleUrl });
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => {
    if (!deviceFarmRun || deviceFarmRun.status === 'COMPLETED') return;
    const timer = setInterval(async () => {
      const r = await getDeviceFarmRun(deviceFarmRun.runArn).catch(() => null);
      if (!r || !r.available) return;
      if (r.status === 'COMPLETED') {
        const withDevices = await getDeviceFarmRunDevices(deviceFarmRun.runArn).catch(() => null);
        setDeviceFarmRun({ ...deviceFarmRun, ...r, devices: withDevices?.devices });
      } else {
        setDeviceFarmRun({ ...deviceFarmRun, ...r });
      }
    }, 10000);
    return () => clearInterval(timer);
  }, [deviceFarmRun]);

  return (
    <div className="app-wrapper">
      {/* Top Navbar */}
      <header className="topbar">
        <Link href="/" className="brand">
          <div className="brand-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <rect width="14" height="20" x="5" y="2" rx="2" ry="2"/>
              <path d="M12 18h.01"/>
            </svg>
          </div>
          <div className="brand-title">
            <span>Mobile Audit</span>
            <span className="brand-badge">PRO v2.0</span>
          </div>
        </Link>

        <div className="topbar-actions">
          {userEmail ? (
            <div className="user-chip">
              <div className="user-avatar">{userEmail.charAt(0).toUpperCase()}</div>
              <span>{userEmail}</span>
              <span style={{ color: 'var(--border)' }}>|</span>
              <button className="logout-link" onClick={logout}>
                Salir
              </button>
            </div>
          ) : (
            <Link href="/login" className="btn secondary" style={{ padding: '6px 14px', fontSize: '13px' }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>
                <polyline points="10 17 15 12 10 7"/>
                <line x1="15" y1="12" x2="3" y2="12"/>
              </svg>
              Iniciar sesión
            </Link>
          )}
        </div>
      </header>

      <main className="container">
        {/* Hero Header */}
        <div className="hero">
          <div className="hero-tag">
            <span className="status-dot pulsing" style={{ background: 'var(--accent)' }}></span>
            Suite de Pruebas Móviles Automatizadas
          </div>
          <h1 className="hero-title">
            Auditoría de Rendimiento, Funcionalidad & Portabilidad
          </h1>
          <p className="subtitle">
            Instala y ejecuta flujos interactivos con <strong>Maestro</strong>, extrae métricas de hardware en tiempo real con <strong>Perfetto</strong> y valida la compatibilidad en dispositivos USB locales y en <strong>AWS Device Farm</strong>.
          </p>
        </div>

        {/* STEP 1: Upload APK */}
        <div className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="card-step-badge">1</span>
              <h2>Subir y Analizar Archivo APK</h2>
            </div>
            {apk && (
              <span className="badge ok">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                APK Cargado
              </span>
            )}
          </div>

          {!apk ? (
            <div className={`dropzone ${uploading ? 'active' : ''}`}>
              <input type="file" accept=".apk" onChange={handleUpload} disabled={uploading} />
              <div className="dropzone-icon">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                  <polyline points="17 8 12 3 7 8"/>
                  <line x1="12" y1="3" x2="12" y2="15"/>
                </svg>
              </div>
              <div className="dropzone-text">
                {uploading ? 'Cargando y analizando manifiesto del APK...' : 'Arrastra tu archivo .apk aquí o haz clic para explorar'}
              </div>
              <div className="dropzone-subtext">
                Formatos compatibles: .apk compilados de Android (Debug / Release)
              </div>
            </div>
          ) : (
            <div className="apk-pill-card">
              <div className="apk-info-left">
                <div className="apk-android-icon">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M6 18c0 .55.45 1 1 1h1v3.5c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5V19h5v3.5c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5V19h1c.55 0 1-.45 1-1V8H6v10zM3.5 8C2.67 8 2 8.67 2 9.5v7c0 .83.67 1.5 1.5 1.5S5 17.33 5 16.5v-7C5 8.67 4.33 8 3.5 8zm17 0c-.83 0-1.5.67-1.5 1.5v7c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5v-7c0-.83-.67-1.5-1.5-1.5zm-4.97-5.84l1.3-1.3c.2-.2.2-.51 0-.71-.2-.2-.51-.2-.71 0l-1.48 1.48C13.85 1.23 12.95 1 12 1c-.96 0-1.86.23-2.66.63L7.85.15c-.2-.2-.51-.2-.71 0-.2.2-.2.51 0 .71l1.31 1.31C6.97 3.26 6 5.01 6 7h12c0-1.99-.97-3.75-2.47-4.84zM10 5H9V4h1v1zm5 0h-1V4h1v1z"/>
                  </svg>
                </div>
                <div>
                  <div className="apk-name mono">
                    {apk.manifestSummary?.package || apk.originalName}
                  </div>
                  <div className="apk-meta">
                    <span>Tamaño: <strong>{(apk.sizeBytes / (1024 * 1024)).toFixed(2)} MB</strong></span>
                    <span>•</span>
                    <span>Subido con éxito</span>
                  </div>
                </div>
              </div>

              <div>
                <label className="btn secondary" style={{ fontSize: '12px', padding: '8px 14px', cursor: 'pointer' }}>
                  <input type="file" accept=".apk" onChange={handleUpload} style={{ display: 'none' }} />
                  Cambiar APK
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Global Error Notice */}
        {error && (
          <div className="error-box">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10"/>
              <line x1="12" y1="8" x2="12" y2="12"/>
              <line x1="12" y1="16" x2="12.01" y2="16"/>
            </svg>
            <div>{error}</div>
          </div>
        )}

        {/* STEP 2: Main Testing Suite */}
        {apk && (
          <div className="card">
            <div className="card-header">
              <div className="card-title-group">
                <span className="card-step-badge">2</span>
                <h2>Módulo de Ejecución y Diagnóstico</h2>
              </div>
            </div>

            {/* Segmented Tabs */}
            <div className="tabs-segmented">
              <button
                type="button"
                className={`tab-btn ${activeTab === 'funcional' ? 'active' : ''}`}
                onClick={() => setActiveTab('funcional')}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/>
                  <polyline points="14 2 14 8 20 8"/>
                  <path d="m9 15 2 2 4-4"/>
                </svg>
                Maestro + Rendimiento Real
              </button>

              <button
                type="button"
                className={`tab-btn ${activeTab === 'usb' ? 'active' : ''}`}
                onClick={() => setActiveTab('usb')}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 2v20M8 5l4-3 4 3M4 11h16M7 11v6M17 11v6"/>
                </svg>
                Portabilidad USB ({usbDevices.length})
              </button>

              <button
                type="button"
                className={`tab-btn ${activeTab === 'aws' ? 'active' : ''}`}
                onClick={() => setActiveTab('aws')}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>
                </svg>
                AWS Device Farm
              </button>
            </div>

            {/* Tab 1: Functional + Performance */}
            {activeTab === 'funcional' && (
              <FuncionalTab
                status={funcionalStatus}
                result={funcionalResult}
                running={funcionalRunning}
                flowYaml={flowYaml}
                onFlowYamlChange={setFlowYaml}
                onRun={runFuncional}
              />
            )}

            {/* Tab 2: USB Multi-device */}
            {activeTab === 'usb' && (
              <PortabilidadUsbTab
                devices={usbDevices}
                onRefresh={refreshUsbDevices}
                refreshing={refreshingUsb}
                running={usbRunning}
                result={usbResult}
                flowYaml={flowYaml}
                onRun={correrEnUsb}
              />
            )}

            {/* Tab 3: AWS Device Farm */}
            {activeTab === 'aws' && (
              <PortabilidadAwsTab
                status={deviceFarmStatus}
                run={deviceFarmRun}
                flowYaml={flowYaml}
                devices={deviceFarmDevices}
                devicesLoading={deviceFarmDevicesLoading}
                onRun={correrEnAws}
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
}

function StatusBanner({ status }: { status: any }) {
  if (status === null) {
    return (
      <div className="finding info">
        <span className="status-dot pulsing" style={{ background: 'var(--info)' }} />
        <span>Verificando disponibilidad de herramientas locales...</span>
      </div>
    );
  }
  if (!status.available) {
    return (
      <div className="finding warning">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>
          <line x1="12" y1="9" x2="12" y2="13"/>
          <line x1="12" y1="17" x2="12.01" y2="17"/>
        </svg>
        <span>{status.message}</span>
      </div>
    );
  }
  return null;
}

function FuncionalTab({ status, result, running, flowYaml, onFlowYamlChange, onRun }: any) {
  function insertSample(type: 'simple' | 'advanced') {
    if (type === 'simple') {
      onFlowYamlChange('appId: com.tu.app\n---\n- launchApp\n- takeScreenshot: inicial');
    } else {
      onFlowYamlChange(
        'appId: com.tu.app\n---\n- launchApp\n- tapOn: "Buscar"\n- inputText: "Zapatillas"\n- assertVisible: "Resultados"\n- takeScreenshot: final'
      );
    }
  }

  return (
    <div>
      <p className="muted" style={{ marginBottom: 16 }}>
        Instala la app en tu emulador o teléfono conectado, corre los pasos especificados con <strong>Maestro</strong>, toma capturas y evalúa métricas de hardware reales (CPU, memoria, batería, tiempo de arranque y fluidez de frames) durante esa misma sesión.
      </p>

      <StatusBanner status={status} />

      {/* Code Window for YAML */}
      <div className="code-window">
        <div className="code-window-header">
          <div className="flex-row-between gap-3">
            <div className="window-dots">
              <span className="window-dot red"></span>
              <span className="window-dot yellow"></span>
              <span className="window-dot green"></span>
            </div>
            <span className="window-title">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="16 18 22 12 16 6"/>
                <polyline points="8 6 2 12 8 18"/>
              </svg>
              flow.yaml (Especificación Maestro)
            </span>
          </div>

          <div className="yaml-quick-actions">
            <button type="button" className="quick-tag" onClick={() => insertSample('simple')}>
              + Flujo Básico
            </button>
            <button type="button" className="quick-tag" onClick={() => insertSample('advanced')}>
              + Flujo Interactivo
            </button>
            {flowYaml && (
              <button type="button" className="quick-tag" onClick={() => onFlowYamlChange('')} style={{ color: 'var(--risk)' }}>
                Limpiar
              </button>
            )}
          </div>
        </div>

        <textarea
          className="code-area"
          rows={5}
          placeholder={'# Si se deja vacío, abrirá la app automáticamente y tomará una captura\nappId: com.ejemplo.app\n---\n- launchApp\n- tapOn: "Ingresar"'}
          value={flowYaml}
          onChange={(e) => onFlowYamlChange(e.target.value)}
        />
      </div>

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 24 }}>
        <button onClick={onRun} disabled={running} style={{ minWidth: 220 }}>
          {running ? (
            <>
              <span className="status-dot pulsing" style={{ background: '#fff' }} />
              Instalando y ejecutando Maestro...
            </>
          ) : (
            <>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="5 3 19 12 5 21 5 3" />
              </svg>
              Correr prueba funcional
            </>
          )}
        </button>
        {running && <span className="muted" style={{ fontSize: 13 }}>Este proceso puede tomar unos segundos...</span>}
      </div>

      {/* Results Section */}
      {result?.error && (
        <div className="finding risk">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10"/>
            <line x1="15" y1="9" x2="9" y2="15"/>
            <line x1="9" y1="9" x2="15" y2="15"/>
          </svg>
          <div>
            <strong>Fallo durante la ejecución:</strong>
            <div style={{ marginTop: 4 }}>{result.error}</div>
          </div>
        </div>
      )}

      {result?.steps && (
        <div style={{ marginTop: 24, borderTop: '1px solid var(--border)', paddingTop: 20 }}>
          {/* Main Status Callout */}
          <div className={`finding ${result.passed ? 'ok' : 'risk'}`}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              {result.passed ? (
                <polyline points="20 6 9 17 4 12" />
              ) : (
                <>
                  <circle cx="12" cy="12" r="10"/>
                  <line x1="15" y1="9" x2="9" y2="15"/>
                  <line x1="9" y1="9" x2="15" y2="15"/>
                </>
              )}
            </svg>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                {result.passed ? 'Prueba Completada con Éxito' : 'La Prueba Reportó Inconsistencias'}
              </div>
              <div style={{ marginTop: 2, color: 'var(--text-dim)' }}>{result.summary}</div>
            </div>
          </div>

          {/* Ollama AI Intelligence card */}
          {result.funcionalidad && (
            <div className="stat-card" style={{ marginBottom: 16, background: 'rgba(99, 102, 241, 0.08)', borderColor: 'rgba(99, 102, 241, 0.3)' }}>
              <div className="flex-row-between" style={{ marginBottom: 6 }}>
                <span className="badge info" style={{ background: 'rgba(99, 102, 241, 0.2)', color: '#a5b4fc', border: '1px solid rgba(99, 102, 241, 0.4)' }}>
                  🧠 Análisis de Funcionalidad con IA (Ollama)
                </span>
                <span className="muted" style={{ fontSize: 12 }}>{result.resultado}</span>
              </div>
              <p style={{ fontSize: 14, color: 'var(--text)', marginTop: 8 }}>
                {result.funcionalidad}
              </p>
            </div>
          )}

          {/* Performance Real-Time Metrics */}
          {result.performance && <RendimientoDeEsteFlujo perf={result.performance} />}

          {/* Steps Timeline & Screenshot Side-by-Side */}
          <div style={{ display: 'grid', gridTemplateColumns: result.screenshot ? 'repeat(auto-fit, minmax(320px, 1fr))' : '1fr', gap: 24, marginTop: 24 }}>
            <div>
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="8" y1="6" x2="21" y2="6"/>
                  <line x1="8" y1="12" x2="21" y2="12"/>
                  <line x1="8" y1="18" x2="21" y2="18"/>
                  <line x1="3" y1="6" x2="3.01" y2="6"/>
                  <line x1="3" y1="12" x2="3.01" y2="12"/>
                  <line x1="3" y1="18" x2="3.01" y2="18"/>
                </svg>
                Secuencia de Pasos Ejecutados ({result.steps.length})
              </h3>
              <div className="steps-container">
                {result.steps.map((s: any, i: number) => (
                  <div key={i} className="step-row">
                    <div className="step-row-left">
                      <span className="step-index-badge">{i + 1}</span>
                      <span className="mono" style={{ fontSize: 13 }}>{s.step}</span>
                    </div>
                    <span className={`badge ${s.ok ? 'ok' : 'risk'}`}>
                      {s.ok ? 'Completado' : 'Falló'}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {result.screenshot && (
              <div>
                <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect width="18" height="18" x="3" y="3" rx="2" ry="2"/>
                    <circle cx="9" cy="9" r="2"/>
                    <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>
                  </svg>
                  Captura Final del Dispositivo
                </h3>
                <div className="device-frame">
                  <div className="device-notch"></div>
                  <img
                    src={`${process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:3001'}${result.screenshot}`}
                    className="device-screen-img"
                    alt="Screenshot de la app en ejecución"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function RendimientoDeEsteFlujo({ perf }: { perf: any }) {
  if (!perf?.available) {
    return (
      <div style={{ marginTop: 20 }}>
        <h3>Métricas de Rendimiento (Hardware)</h3>
        <div className="finding warning">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10"/>
            <line x1="12" y1="8" x2="12" y2="12"/>
            <line x1="12" y1="16" x2="12.01" y2="16"/>
          </svg>
          <span>{perf?.message || 'No se pudo medir rendimiento en esta corrida.'}</span>
        </div>
      </div>
    );
  }

  const jank = perf.rendering?.jankyPercent ?? 0;
  const jankStatus = jank < 5 ? 'ok' : jank < 15 ? 'warning' : 'risk';

  return (
    <div style={{ marginTop: 22, marginBottom: 20 }}>
      <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M22 12h-4l-3 9L9 3l-3 9H2"/>
        </svg>
        Rendimiento en Vivo durante el Flujo (Teléfono Real)
      </h3>

      <div className="grid">
        {/* Startup */}
        <div className="stat-card">
          <div className="stat-icon-wrapper">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
            </svg>
          </div>
          <div className="value">
            {perf.arranque?.available ? `${perf.arranque.totalTimeMs}` : '—'}
            <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)', marginLeft: 4 }}>ms</span>
          </div>
          <div className="label">Tiempo de arranque</div>
          <div className="subnote">Desde lanzamiento a primer frame</div>
        </div>

        {/* CPU */}
        <div className="stat-card">
          <div className="stat-icon-wrapper" style={{ background: 'rgba(251, 191, 36, 0.12)', color: 'var(--warning)' }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="4" y="4" width="16" height="16" rx="2"/>
              <rect x="9" y="9" width="6" height="6"/>
              <line x1="9" y1="1" x2="9" y2="4"/>
              <line x1="15" y1="1" x2="15" y2="4"/>
              <line x1="9" y1="20" x2="9" y2="23"/>
              <line x1="15" y1="20" x2="15" y2="23"/>
              <line x1="20" y1="9" x2="23" y2="9"/>
              <line x1="20" y1="14" x2="23" y2="14"/>
              <line x1="1" y1="9" x2="4" y2="9"/>
              <line x1="1" y1="14" x2="4" y2="14"/>
            </svg>
          </div>
          <div className="value">
            {perf.cpu?.available ? `${perf.cpu.totalCpuMs}` : '—'}
            <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)', marginLeft: 4 }}>ms</span>
          </div>
          <div className="label">CPU Total Usada</div>
          <div className="subnote">Tiempo acumulado en procesador</div>
        </div>

        {/* RAM */}
        <div className="stat-card">
          <div className="stat-icon-wrapper" style={{ background: 'rgba(168, 85, 247, 0.12)', color: '#c084fc' }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M6 19v-3"/>
              <path d="M10 19v-3"/>
              <path d="M14 19v-3"/>
              <path d="M18 19v-3"/>
              <rect width="20" height="12" x="2" y="4" rx="2"/>
            </svg>
          </div>
          <div className="value">
            {perf.memoria?.maxRssMb ? `${perf.memoria.maxRssMb}` : perf.memoria?.pssFinalMb ? `${perf.memoria.pssFinalMb}` : '—'}
            <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)', marginLeft: 4 }}>MB</span>
          </div>
          <div className="label">Memoria {perf.memoria?.maxRssMb ? 'Pico (RSS)' : 'Final (PSS)'}</div>
          <div className="subnote">Consumo de memoria RAM</div>
        </div>

        {/* Battery */}
        <div className="stat-card">
          <div className="stat-icon-wrapper" style={{ background: 'rgba(16, 185, 129, 0.12)', color: 'var(--ok)' }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect width="16" height="10" x="2" y="7" rx="2" ry="2"/>
              <line x1="22" x2="22" y1="11" y2="13"/>
            </svg>
          </div>
          <div className="value" style={{ fontSize: 20 }}>
            {perf.bateria?.antes !== undefined ? `${perf.bateria.antes}% → ${perf.bateria.despues}%` : '—'}
          </div>
          <div className="label">Batería (Inicio → Fin)</div>
          <div className="subnote">Delta de nivel de carga</div>
        </div>

        {/* Jank */}
        <div className="stat-card">
          <div className="stat-icon-wrapper" style={{ background: `var(--${jankStatus}-bg)`, color: `var(--${jankStatus})` }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect width="18" height="18" x="3" y="3" rx="2"/>
              <path d="M7 3v18"/>
              <path d="M3 7.5h4"/>
              <path d="M3 12h18"/>
              <path d="M3 16.5h4"/>
              <path d="M17 3v18"/>
              <path d="M17 7.5h4"/>
              <path d="M17 16.5h4"/>
            </svg>
          </div>
          <div className="value" style={{ color: `var(--${jankStatus})` }}>
            {perf.rendering?.available ? `${perf.rendering.jankyPercent}%` : '—'}
          </div>
          <div className="label">Frames con Jank</div>
          <div className="subnote">Fotogramas que cayeron de 60fps</div>
        </div>
      </div>

      {perf.bateria?.antes !== undefined && (
        <p className="muted" style={{ fontSize: 12, marginTop: -8 }}>
          💡 Si el teléfono está cargando por USB durante el test, el nivel puede aumentar por la compensación de carga eléctrica.
        </p>
      )}

      {!perf.cpu?.available && perf.cpu?.note && (
        <div className="finding warning" style={{ marginTop: 8 }}>{perf.cpu.note}</div>
      )}
      {!perf.rendering?.available && perf.rendering?.note && (
        <div className="finding warning" style={{ marginTop: 8 }}>{perf.rendering.note}</div>
      )}
    </div>
  );
}

function PortabilidadUsbTab({ devices, onRefresh, refreshing, running, result, flowYaml, onRun }: any) {
  const base = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:3001';

  return (
    <div>
      <p className="muted" style={{ marginBottom: 16 }}>
        Conecta uno o más dispositivos Android vía cable USB (o mediante un HUB USB). Ejecutaremos la misma suite de pasos de forma sincronizada en cada dispositivo para comprobar consistencia visual y compatibilidad.
      </p>

      {/* Connected devices header bar */}
      <div className="flex-row-between" style={{ background: 'var(--panel-sub)', padding: '12px 16px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="status-dot pulsing" style={{ background: devices?.length ? 'var(--ok)' : 'var(--warning)' }} />
          <span style={{ fontSize: 14, fontWeight: 600 }}>
            {devices?.length
              ? `${devices.length} dispositivo(s) USB detectado(s)`
              : 'Buscando dispositivos USB...'}
          </span>
        </div>

        <button className="secondary" onClick={onRefresh} disabled={refreshing} style={{ padding: '6px 12px', fontSize: 13 }}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            style={{ animation: refreshing ? 'spin 1s linear infinite' : 'none' }}
          >
            <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/>
          </svg>
          {refreshing ? 'Escaneando...' : 'Actualizar'}
        </button>
      </div>

      {devices?.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
          {devices.map((d: any, idx: number) => (
            <div key={idx} className="user-chip" style={{ background: 'var(--panel-card)' }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect width="14" height="20" x="5" y="2" rx="2" ry="2"/>
                <path d="M12 18h.01"/>
              </svg>
              <span>{d.model}</span>
              <span className="mono muted" style={{ fontSize: 11 }}>({d.serial})</span>
            </div>
          ))}
        </div>
      )}

      <button
        onClick={onRun}
        disabled={!devices?.length || !flowYaml.trim() || running}
        style={{ marginBottom: 16 }}
      >
        {running ? (
          <>
            <span className="status-dot pulsing" style={{ background: '#fff' }} />
            Ejecutando en todos los dispositivos conectados...
          </>
        ) : (
          <>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <polygon points="5 3 19 12 5 21 5 3" />
            </svg>
            Correr portabilidad en {devices?.length || 0} dispositivo(s)
          </>
        )}
      </button>

      {!flowYaml.trim() && devices?.length > 0 && (
        <p className="muted" style={{ fontSize: 13, marginBottom: 16 }}>
          ⚠️ Escribe o inserta un flujo YAML en la pestaña "Maestro" para poder ejecutar la prueba en los teléfonos.
        </p>
      )}

      {result?.available === false && (
        <div className="finding warning">{result.message}</div>
      )}

      {/* Results grid */}
      {result?.devices && (
        <div style={{ marginTop: 20 }}>
          <h3>Resultados por Dispositivo</h3>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
            {result.devices.map((d: any, i: number) => (
              <div key={i} className="stat-card" style={{ textAlign: 'left' }}>
                <div className="flex-row-between">
                  <div className="value" style={{ fontSize: 16 }}>{d.model}</div>
                  <span className={`badge ${d.passed ? 'ok' : 'risk'}`}>
                    {d.passed ? 'Compatible' : 'Error'}
                  </span>
                </div>
                <div className="label mono" style={{ fontSize: 11 }}>Serial: {d.serial}</div>

                {d.error && (
                  <div className="finding risk" style={{ fontSize: 12, marginTop: 8, padding: '8px 10px' }}>
                    {d.error}
                  </div>
                )}

                {d.screenshot ? (
                  <div style={{ marginTop: 12 }}>
                    <img
                      src={`${base}${d.screenshot}`}
                      alt={`Captura en ${d.model}`}
                      style={{ width: '100%', borderRadius: 10, border: '1px solid var(--border)', display: 'block' }}
                    />
                  </div>
                ) : (
                  <div className="muted" style={{ fontSize: 12, marginTop: 12, textAlign: 'center', padding: '20px 0', background: 'var(--panel-sub)', borderRadius: 8 }}>
                    Sin captura disponible
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function PortabilidadAwsTab({ status, run, flowYaml, devices, devicesLoading, onRun }: any) {
  const base = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:3001';
  const busy = run && run.status !== 'COMPLETED';
  const [filtro, setFiltro] = useState('');
  const [seleccionados, setSeleccionados] = useState<string[]>([]);

  const lista: any[] = devices || [];
  const filtrados = filtro.trim()
    ? lista.filter((d) => `${d.name} ${d.manufacturer} ${d.model} ${d.os}`.toLowerCase().includes(filtro.toLowerCase()))
    : lista;

  function toggle(arn: string) {
    setSeleccionados((prev) => (prev.includes(arn) ? prev.filter((a) => a !== arn) : [...prev, arn]));
  }

  function selectAll() {
    if (seleccionados.length === filtrados.length) {
      setSeleccionados([]);
    } else {
      setSeleccionados(filtrados.map((d) => d.arn));
    }
  }

  return (
    <div>
      <p className="muted" style={{ marginBottom: 16 }}>
        Selecciona dispositivos Android físicos en la nube de <strong>AWS Device Farm</strong>. Tu APK y el flujo YAML se desplegarán en el hardware remoto de AWS, recopilando capturas de pantalla y diagnósticos de ejecución.
      </p>

      <StatusBanner status={status} />

      {status?.available && (
        <div style={{ marginTop: 14 }}>
          {devicesLoading && (
            <div className="finding info">
              <span className="status-dot pulsing" style={{ background: 'var(--accent)' }} />
              <span>Consultando pool de dispositivos físicos en tu cuenta de AWS...</span>
            </div>
          )}

          {!devicesLoading && lista.length === 0 && (
            <div className="finding warning">
              <span>No se encontraron dispositivos Android disponibles en la región configurada de AWS.</span>
            </div>
          )}

          {!devicesLoading && lista.length > 0 && (
            <div className="device-filter-box">
              <div className="flex-row-between" style={{ marginBottom: 10 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-dim)' }}>
                  Catálogo de Dispositivos Remotos ({lista.length})
                </span>
                <button
                  type="button"
                  className="quick-tag"
                  onClick={selectAll}
                  style={{ fontSize: 12 }}
                >
                  {seleccionados.length === filtrados.length ? 'Deseleccionar todos' : 'Seleccionar visibles'}
                </button>
              </div>

              <div className="search-input-wrapper">
                <span className="search-icon">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="11" cy="11" r="8"/>
                    <line x1="21" y1="21" x2="16.65" y2="16.65"/>
                  </svg>
                </span>
                <input
                  type="text"
                  placeholder="Filtrar por marca (Samsung, Pixel...), modelo o versión de Android..."
                  value={filtro}
                  onChange={(e) => setFiltro(e.target.value)}
                />
              </div>

              <div className="device-list-scroll">
                {filtrados.map((d) => {
                  const isSelected = seleccionados.includes(d.arn);
                  return (
                    <label key={d.arn} className={`device-item-label ${isSelected ? 'selected' : ''}`}>
                      <div className="device-item-left">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggle(d.arn)}
                        />
                        <div>
                          <span style={{ fontWeight: 600, fontSize: 13.5 }}>{d.manufacturer} {d.model}</span>
                          <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
                            Android {d.os}
                          </span>
                        </div>
                      </div>
                      <span className="badge info" style={{ fontSize: 10 }}>
                        {d.formFactor || 'PHONE'}
                      </span>
                    </label>
                  );
                })}

                {filtrados.length === 0 && (
                  <p className="muted" style={{ padding: '14px', textAlign: 'center' }}>
                    No se encontraron dispositivos que coincidan con "{filtro}".
                  </p>
                )}
              </div>

              <div className="flex-row-between" style={{ marginTop: 12, paddingTop: 8, borderTop: '1px solid var(--border-subtle)' }}>
                <span className="muted" style={{ fontSize: 13 }}>
                  <strong>{seleccionados.length}</strong> dispositivo(s) seleccionado(s)
                </span>
              </div>
            </div>
          )}

          <button
            onClick={() => onRun(seleccionados)}
            disabled={!flowYaml.trim() || busy || !seleccionados.length}
            style={{ marginBottom: 16 }}
          >
            {busy ? (
              <>
                <span className="status-dot pulsing" style={{ background: '#fff' }} />
                Corriendo en AWS... ({run.status || 'Agendando ejecución'})
              </>
            ) : (
              <>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                  <polygon points="5 3 19 12 5 21 5 3" />
                </svg>
                Probar en {seleccionados.length || 0} dispositivo(s) seleccionado(s)
              </>
            )}
          </button>
        </div>
      )}

      {!flowYaml.trim() && status?.available && (
        <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>
          ⚠️ Debes especificar el flujo YAML en la pestaña principal para iniciar la prueba en AWS.
        </p>
      )}

      {run?.consoleUrl && (
        <div className="finding info" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>Ejecución registrada en AWS Device Farm ({run.status})</span>
          <a
            href={run.consoleUrl}
            target="_blank"
            rel="noreferrer"
            className="btn secondary"
            style={{ padding: '4px 10px', fontSize: 12 }}
          >
            Abrir Consola AWS ↗
          </a>
        </div>
      )}

      {/* AWS Run Completed Devices */}
      {run?.status === 'COMPLETED' && run.devices && (
        <div style={{ marginTop: 24 }}>
          <h3>Resultados de Ejecución en AWS Device Farm</h3>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
            {run.devices.map((d: any, i: number) => (
              <div key={i} className="stat-card" style={{ textAlign: 'left' }}>
                <div className="flex-row-between">
                  <div className="value" style={{ fontSize: 16 }}>{d.device}</div>
                  <span className={`badge ${d.result === 'PASSED' ? 'ok' : 'risk'}`}>
                    {d.result === 'PASSED' ? 'Compatible' : d.result || d.status}
                  </span>
                </div>
                <div className="label">
                  Gama {d.tier || 'Estándar'} · Android {d.os}
                </div>
                {d.deviceMinutes && (
                  <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                    ⏱ {d.deviceMinutes} min de uso de hardware
                  </div>
                )}
                {d.screenshotUrl ? (
                  <div style={{ marginTop: 12 }}>
                    <img
                      src={`${base}${d.screenshotUrl}`}
                      alt={`Captura en ${d.device}${d.result === 'PASSED' ? '' : ' (error)'}`}
                      style={{ width: '100%', borderRadius: 10, border: '1px solid var(--border)', display: 'block' }}
                    />
                  </div>
                ) : (
                  <div className="muted" style={{ fontSize: 12, marginTop: 12, textAlign: 'center', padding: '20px 0', background: 'var(--panel-sub)', borderRadius: 8 }}>
                    Sin captura disponible
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
