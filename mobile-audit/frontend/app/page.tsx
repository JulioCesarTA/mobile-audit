'use client';

import { useEffect, useState } from 'react';
import {
  uploadApk,
  getPortabilityStatus,
  getPortabilityDevices,
  runPortabilityTest,
  getPerformanceStatus,
  runPerformanceTest,
  getFunctionalStatus,
  runFunctionalTest,
} from '@/lib/api';

type Tab = 'portabilidad' | 'rendimiento' | 'funcional';

export default function Home() {
  const [uploading, setUploading] = useState(false);
  const [apk, setApk] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('portabilidad');

  const [portabilidadStatus, setPortabilidadStatus] = useState<any>(null);
  const [rendimientoStatus, setRendimientoStatus] = useState<any>(null);
  const [funcionalStatus, setFuncionalStatus] = useState<any>(null);

  const [portabilidadResult, setPortabilidadResult] = useState<any>(null);
  const [portabilidadRunning, setPortabilidadRunning] = useState(false);
  const [devices, setDevices] = useState<any>(null);

  const [rendimientoResult, setRendimientoResult] = useState<any>(null);
  const [rendimientoRunning, setRendimientoRunning] = useState(false);
  const [duration, setDuration] = useState(10);

  const [funcionalResult, setFuncionalResult] = useState<any>(null);
  const [funcionalRunning, setFuncionalRunning] = useState(false);
  const [flowYaml, setFlowYaml] = useState('');

  useEffect(() => {
    getPortabilityStatus().then(setPortabilidadStatus).catch(() => {});
    getPerformanceStatus().then(setRendimientoStatus).catch(() => {});
    getFunctionalStatus().then(setFuncionalStatus).catch(() => {});
  }, []);

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    setApk(null);
    setPortabilidadResult(null);
    setRendimientoResult(null);
    setFuncionalResult(null);
    try {
      const result = await uploadApk(file);
      setApk(result);
    } catch (err: any) {
      setError(err.message || 'Error al subir el APK. ¿Está el backend corriendo en el puerto 3001?');
    } finally {
      setUploading(false);
    }
  }

  async function runPortabilidad() {
    if (!apk) return;
    setPortabilidadRunning(true);
    setError(null);
    try {
      setPortabilidadResult(await runPortabilityTest(apk.id));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setPortabilidadRunning(false);
    }
  }

  async function loadDevices() {
    setDevices(await getPortabilityDevices());
  }

  async function runRendimiento() {
    if (!apk) return;
    setRendimientoRunning(true);
    setError(null);
    try {
      setRendimientoResult(await runPerformanceTest(apk.id, duration));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRendimientoRunning(false);
    }
  }

  async function runFuncional() {
    if (!apk) return;
    setFuncionalRunning(true);
    setError(null);
    try {
      setFuncionalResult(await runFunctionalTest(apk.id, flowYaml || undefined));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setFuncionalRunning(false);
    }
  }

  return (
    <div className="container">
      <h1>Mobile Audit</h1>
      <p className="subtitle">
        Subí un APK y probalo con tres herramientas open source reales: Firebase Test Lab
        (portabilidad en dispositivos/versiones de Android reales), Perfetto (rendimiento vía
        tracing de sistema) y Maestro (pruebas de funcionalidad end-to-end).
      </p>

      <div className="card">
        <h2>1. Subir APK</h2>
        <div className="upload-row">
          <input type="file" accept=".apk" onChange={handleUpload} disabled={uploading} />
          {uploading && <span className="muted">Analizando APK…</span>}
        </div>
        {apk && (
          <div className="grid" style={{ marginTop: 16 }}>
            <div className="stat">
              <div className="value mono" style={{ fontSize: 14 }}>
                {apk.manifestSummary?.package || apk.originalName}
              </div>
              <div className="label">Paquete / archivo</div>
            </div>
            <div className="stat">
              <div className="value">{(apk.sizeBytes / (1024 * 1024)).toFixed(1)} MB</div>
              <div className="label">Tamaño</div>
            </div>
          </div>
        )}
      </div>

      {error && <div className="error-box">{error}</div>}

      {apk && (
        <div className="card">
          <div className="tabs">
            <div className={`tab ${tab === 'portabilidad' ? 'active' : ''}`} onClick={() => setTab('portabilidad')}>
              Portabilidad (Firebase Test Lab)
            </div>
            <div className={`tab ${tab === 'rendimiento' ? 'active' : ''}`} onClick={() => setTab('rendimiento')}>
              Rendimiento (Perfetto)
            </div>
            <div className={`tab ${tab === 'funcional' ? 'active' : ''}`} onClick={() => setTab('funcional')}>
              Funcional (Maestro)
            </div>
          </div>

          {tab === 'portabilidad' && (
            <PortabilidadView
              status={portabilidadStatus}
              result={portabilidadResult}
              running={portabilidadRunning}
              onRun={runPortabilidad}
              devices={devices}
              onLoadDevices={loadDevices}
            />
          )}
          {tab === 'rendimiento' && (
            <RendimientoView
              status={rendimientoStatus}
              result={rendimientoResult}
              running={rendimientoRunning}
              duration={duration}
              onDurationChange={setDuration}
              onRun={runRendimiento}
            />
          )}
          {tab === 'funcional' && (
            <FuncionalView
              status={funcionalStatus}
              result={funcionalResult}
              running={funcionalRunning}
              flowYaml={flowYaml}
              onFlowYamlChange={setFlowYaml}
              onRun={runFuncional}
            />
          )}
        </div>
      )}
    </div>
  );
}

function StatusBanner({ status }: { status: any }) {
  if (status === null) return <p className="muted">Chequeando disponibilidad…</p>;
  if (!status.available) return <div className="finding warning">{status.message}</div>;
  return null;
}

function PortabilidadView({ status, result, running, onRun, devices, onLoadDevices }: any) {
  return (
    <div>
      <p className="muted">
        Instala y corre la app de verdad en dispositivos y versiones de Android reales en la nube
        de Google Firebase Test Lab. Necesita tu propia cuenta de Google Cloud autenticada
        (`gcloud auth login`) con un proyecto configurado.
      </p>
      <StatusBanner status={status} />

      {status?.available && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <button onClick={onRun} disabled={running}>
            {running ? 'Corriendo en Firebase Test Lab (puede tardar varios minutos)…' : 'Correr en Firebase Test Lab'}
          </button>
          <button className="secondary" onClick={onLoadDevices}>
            Ver catálogo de dispositivos
          </button>
        </div>
      )}

      {devices?.models && (
        <div style={{ marginBottom: 16, maxHeight: 200, overflowY: 'auto' }}>
          {devices.models.slice(0, 30).map((m: any) => (
            <div key={m.id} className="url-row">
              <span>{m.name} ({m.id})</span>
              <span className="muted">{(m.supportedVersionIds || []).join(', ')}</span>
            </div>
          ))}
        </div>
      )}

      {result?.error && <div className="finding risk">{result.error}</div>}
      {result?.matrix && (
        <div>
          <div className="grid">
            <div className="stat">
              <div className="value">{result.score}/100</div>
              <div className="label">Puntaje de compatibilidad</div>
            </div>
            <div className="stat">
              <div className="value" style={{ fontSize: 14 }}>{result.summary}</div>
            </div>
          </div>
          {result.matrix.map((m: any, i: number) => (
            <div key={i} className="url-row">
              <span>
                Modelo <strong>{m.model}</strong> · Android API {m.version}
              </span>
              <span className={`badge ${m.passed ? 'ok' : 'risk'}`}>{m.outcome}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RendimientoView({ status, result, running, duration, onDurationChange, onRun }: any) {
  return (
    <div>
      <p className="muted">
        Graba una traza de sistema con Perfetto mientras la app corre en el emulador/dispositivo
        conectado, y mide CPU, memoria y renderizado (frames/jank) consultando la traza con SQL.
      </p>
      <StatusBanner status={status} />

      {status?.available && (
        <div className="manual-scan" style={{ marginBottom: 16 }}>
          <label className="muted">
            Duración (s):{' '}
            <input
              type="number"
              value={duration}
              onChange={(e) => onDurationChange(Number(e.target.value))}
              style={{ width: 60, marginLeft: 4 }}
            />
          </label>
          <button onClick={onRun} disabled={running}>
            {running ? 'Grabando traza…' : 'Medir con Perfetto'}
          </button>
        </div>
      )}

      {result?.error && <div className="finding risk">{result.error}</div>}
      {result?.available && (
        <div>
          <div className="grid">
            <div className="stat">
              <div className="value">{result.cpu?.available ? `${result.cpu.totalCpuMs} ms` : '—'}</div>
              <div className="label">CPU total usada</div>
            </div>
            <div className="stat">
              <div className="value">{result.memory?.available ? `${result.memory.maxRssMb} MB` : '—'}</div>
              <div className="label">Memoria pico (RSS)</div>
            </div>
            <div className="stat">
              <div className="value">
                {result.rendering?.available ? `${result.rendering.jankyPercent}%` : '—'}
              </div>
              <div className="label">Frames con jank</div>
            </div>
          </div>
          {!result.cpu?.available && <div className="finding warning">{result.cpu?.note}</div>}
          {!result.memory?.available && <div className="finding warning">{result.memory?.note}</div>}
          {!result.rendering?.available && <div className="finding warning">{result.rendering?.note}</div>}
        </div>
      )}
    </div>
  );
}

function FuncionalView({ status, result, running, flowYaml, onFlowYamlChange, onRun }: any) {
  return (
    <div>
      <p className="muted">
        Instala la app, corre un flujo de Maestro (por defecto solo la abre y saca una captura;
        opcionalmente pegá un flujo YAML propio con los pasos de tu app) y revisa si crasheó.
      </p>
      <StatusBanner status={status} />

      <textarea
        placeholder={'appId: com.tu.app\n---\n- launchApp\n- tapOn: "Buscar"\n- inputText: "zapatillas"'}
        value={flowYaml}
        onChange={(e) => onFlowYamlChange(e.target.value)}
        style={{ marginBottom: 8 }}
      />
      <button onClick={onRun} disabled={running} style={{ marginBottom: 16 }}>
        {running ? 'Instalando y corriendo el flujo…' : 'Correr prueba funcional'}
      </button>

      {result?.error && <div className="finding risk">{result.error}</div>}
      {result?.steps && (
        <div>
          <div className={`finding ${result.passed ? 'ok' : 'risk'}`} style={{ borderLeftColor: result.passed ? 'var(--ok)' : 'var(--risk)' }}>
            {result.summary}
          </div>
          <h2 style={{ marginTop: 16 }}>Pasos</h2>
          {result.steps.map((s: any, i: number) => (
            <div key={i} className="url-row">
              <span>{s.step}</span>
              <span className={`badge ${s.ok ? 'ok' : 'risk'}`}>{s.ok ? 'ok' : 'falló'}</span>
            </div>
          ))}
          {result.screenshot && (
            <>
              <h2 style={{ marginTop: 16 }}>Captura de pantalla</h2>
              <img
                src={`${process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:3001'}${result.screenshot}`}
                style={{ maxWidth: 300, borderRadius: 8, border: '1px solid var(--border)' }}
                alt="Screenshot de la app"
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}
