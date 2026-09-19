'use client';

import { useEffect, useState } from 'react';
import {
  uploadApk,
  getPortabilityStatus,
  getPortabilityDevices,
  getPortabilityStatic,
  runPortabilityTest,
  getPerformanceStatus,
  runPerformanceTest,
  getFunctionalStatus,
  runFunctionalTest,
  startRecording,
  getRecording,
  stopRecording,
  getDeviceFarmStatus,
  runDeviceFarm,
  getDeviceFarmRun,
  getDeviceFarmRunDevices,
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
  const [portabilidadStatic, setPortabilidadStatic] = useState<any>(null);

  const [rendimientoResult, setRendimientoResult] = useState<any>(null);
  const [rendimientoRunning, setRendimientoRunning] = useState(false);
  const [duration, setDuration] = useState(10);

  const [funcionalResult, setFuncionalResult] = useState<any>(null);
  const [funcionalRunning, setFuncionalRunning] = useState(false);
  const [flowYaml, setFlowYaml] = useState('');
  const [recording, setRecording] = useState<any>(null);

  const [deviceFarmStatus, setDeviceFarmStatus] = useState<any>(null);
  const [deviceFarmRun, setDeviceFarmRun] = useState<any>(null);

  useEffect(() => {
    getPortabilityStatus().then(setPortabilidadStatus).catch(() => {});
    getPerformanceStatus().then(setRendimientoStatus).catch(() => {});
    getFunctionalStatus().then(setFuncionalStatus).catch(() => {});
    getDeviceFarmStatus().then(setDeviceFarmStatus).catch(() => {});
  }, []);

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    setApk(null);
    setPortabilidadResult(null);
    setPortabilidadStatic(null);
    setRendimientoResult(null);
    setFuncionalResult(null);
    try {
      const result = await uploadApk(file);
      setApk(result);
      getPortabilityStatic(result.id).then(setPortabilidadStatic).catch(() => {});
      // Ya no se dispara sola la prueba funcional al subir el APK: si esto corre mientras hay una
      // grabación en vivo activa (o justo antes), reinstala y relanza la app a mitad de la
      // navegación real del usuario, reseteándola y arruinando lo que se estaba grabando.
      // Ahora "Correr prueba funcional" y "Instalar y empezar a grabar" son 100% manuales.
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

  async function runFuncional(apkIdOverride?: string) {
    const id = apkIdOverride || apk?.id;
    if (!id) return;
    setFuncionalRunning(true);
    setError(null);
    try {
      setFuncionalResult(await runFunctionalTest(id, flowYaml || undefined));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setFuncionalRunning(false);
    }
  }

  async function grabarNavegacion() {
    if (!apk) return;
    setError(null);
    try {
      const started = await startRecording(apk.id);
      if (!started.available) { setError(started.message); return; }
      setRecording({ status: 'recording', recordingId: started.recordingId });
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function cortarGrabacion() {
    if (!recording?.recordingId) return;
    try {
      await stopRecording(recording.recordingId);
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => {
    if (!recording || recording.status === 'done') return;
    const timer = setInterval(async () => {
      const r = await getRecording(recording.recordingId).catch(() => null);
      if (r && r.available === false) {
        // El backend se reinició (o se cayó) y perdió la grabación en memoria: si no
        // avisamos esto explícitamente, el botón se queda diciendo "Grabando…" para
        // siempre sin que se note que ya no hay nada corriendo del otro lado.
        setRecording({ status: 'error', error: r.message || 'Se perdió la conexión con la grabación.' });
        return;
      }
      if (r) setRecording({ ...recording, ...r });
    }, 2000);
    return () => clearInterval(timer);
  }, [recording]);

  async function correrEnAws() {
    if (!apk || !flowYaml.trim()) return;
    setError(null);
    try {
      const started = await runDeviceFarm(apk.id, flowYaml);
      if (!started.available) { setError(started.message); return; }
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
              staticResult={portabilidadStatic}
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
              onRun={() => runFuncional()}
              recording={recording}
              onGrabar={grabarNavegacion}
              onCortar={cortarGrabacion}
              deviceFarmStatus={deviceFarmStatus}
              deviceFarmRun={deviceFarmRun}
              onCorrerEnAws={correrEnAws}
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

function PortabilidadView({ status, result, running, onRun, devices, onLoadDevices, staticResult }: any) {
  return (
    <div>
      <h2>Compatibilidad declarada (análisis estático, instantáneo)</h2>
      <p className="muted">
        Lee directamente lo que el APK declara (AndroidManifest.xml + librerías nativas) — no
        ejecuta nada, no depende de gcloud ni de cuota de Firebase Test Lab. Dice qué debería andar
        según lo declarado; la sección de abajo confirma si REALMENTE arranca en un dispositivo real.
      </p>
      {staticResult?.error && <div className="finding warning">{staticResult.error}</div>}
      {staticResult?.available && (
        <div style={{ marginBottom: 24 }}>
          <div className="finding ok" style={{ borderLeftColor: 'var(--ok)' }}>
            <strong>Corre en:</strong> {staticResult.runsOn}
          </div>
          {staticResult.doesNotRunOn && (
            <div className="finding risk">
              <strong>No corre en:</strong> {staticResult.doesNotRunOn}
            </div>
          )}
          {staticResult.targetSdkNote && <div className="finding warning">{staticResult.targetSdkNote}</div>}
          <div className="grid" style={{ marginTop: 12 }}>
            <div className="stat">
              <div className="value mono" style={{ fontSize: 13 }}>
                {staticResult.osRange?.minAndroid || '—'}
              </div>
              <div className="label">Android mínimo</div>
            </div>
            <div className="stat">
              <div className="value mono" style={{ fontSize: 13 }}>
                {staticResult.osRange?.targetAndroid || '—'}
              </div>
              <div className="label">Android target</div>
            </div>
            <div className="stat">
              <div className="value mono" style={{ fontSize: 13 }}>
                {staticResult.architectures?.length
                  ? staticResult.architectures.map((a: any) => a.abi).join(', ')
                  : 'cualquiera (ART)'}
              </div>
              <div className="label">Arquitecturas de CPU</div>
            </div>
          </div>
          {staticResult.architectures?.map((a: any) => (
            <div key={a.abi} className="url-row">
              <span className="mono">{a.abi}</span>
              <span className="muted">{a.description}</span>
            </div>
          ))}
          {staticResult.nativeCodeNote && <div className="finding warning">{staticResult.nativeCodeNote}</div>}
          {staticResult.requiredFeatures?.length > 0 && (
            <>
              <h2 style={{ marginTop: 16 }}>Hardware obligatorio (excluye dispositivos sin esto)</h2>
              {staticResult.requiredFeatures.map((f: any) => (
                <div key={f.name} className="url-row">
                  <span className="mono">{f.name}</span>
                  <span className="badge risk">requerido</span>
                </div>
              ))}
            </>
          )}
          {staticResult.optionalFeatures?.length > 0 && (
            <>
              <h2 style={{ marginTop: 16 }}>Hardware opcional (detectado en runtime)</h2>
              {staticResult.optionalFeatures.map((f: any) => (
                <div key={f.name} className="url-row">
                  <span className="mono">{f.name}</span>
                  <span className="badge ok">opcional</span>
                </div>
              ))}
            </>
          )}
        </div>
      )}

      <h2>Compatibilidad real (Firebase Test Lab)</h2>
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

function LiveScreen() {
  const [tick, setTick] = useState(0);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1200);
    return () => clearInterval(timer);
  }, [visible]);

  const base = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:3001';
  return (
    <div style={{ marginBottom: 16 }}>
      <button className="secondary" onClick={() => setVisible((v) => !v)}>
        {visible ? 'Ocultar pantalla en vivo' : 'Ver pantalla en vivo del dispositivo'}
      </button>
      {visible && (
        <div style={{ marginTop: 8 }}>
          <img
            src={`${base}/functional-test/live-screenshot?t=${tick}`}
            style={{ maxWidth: 260, borderRadius: 8, border: '1px solid var(--border)', display: 'block' }}
            alt="Pantalla en vivo del dispositivo"
          />
          <p className="muted" style={{ fontSize: 12 }}>
            Se refresca cada ~1.2s (una captura nueva cada vez, no es video de verdad, pero alcanza
            para seguir la navegación).
          </p>
        </div>
      )}
    </div>
  );
}

function FuncionalView({
  status,
  result,
  running,
  flowYaml,
  onFlowYamlChange,
  onRun,
  recording,
  onGrabar,
  onCortar,
  deviceFarmStatus,
  deviceFarmRun,
  onCorrerEnAws,
}: any) {
  return (
    <div>
      <p className="muted">
        Instala la app, corre un flujo de Maestro (por defecto solo la abre y saca una captura;
        opcionalmente pegá un flujo YAML propio con los pasos de tu app) y revisa si crasheó.
      </p>
      <StatusBanner status={status} />

      <h2>Grabar navegación en vivo</h2>
      <LiveScreen />
      <p className="muted">
        Instala y abre la app en tu emulador. Navegala vos a mano (registrarte, crear un producto,
        comprar, lo que quieras) y cuando cierres sesión, el sistema corta solo y te dice qué
        flujos de punta a punta encontró.
      </p>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <button onClick={onGrabar} disabled={recording?.status === 'recording' || recording?.status === 'processing'}>
          {recording?.status === 'recording'
            ? 'Grabando… navegá en el emulador'
            : recording?.status === 'processing'
              ? 'Clasificando flujos con Ollama…'
              : recording?.status === 'error'
                ? 'Se perdió la grabación — reintentar'
                : 'Instalar y empezar a grabar'}
        </button>
        {recording?.status === 'recording' && (
          <button className="secondary" onClick={onCortar}>
            Ya terminé — cortar grabación ahora
          </button>
        )}
      </div>
      {recording?.status === 'error' && <div className="finding risk">{recording.error}</div>}
      {recording?.fullYaml && (
        <div style={{ marginBottom: 24 }}>
          <h2>YAML completo de la sesión (garantizado, con todos los pasos y datos reales)</h2>
          <pre className="mono" style={{ background: 'var(--card, #11151c)', border: '1px solid var(--border)', borderRadius: 8, padding: 12, whiteSpace: 'pre-wrap', fontSize: 13 }}>
            {recording.fullYaml}
          </pre>
          <button className="secondary" onClick={() => onFlowYamlChange(recording.fullYaml)} style={{ marginTop: 4, marginBottom: 16 }}>
            Usar este YAML abajo
          </button>
        </div>
      )}
      {recording?.flows && (
        <div style={{ marginBottom: 24 }}>
          <h2>Flujos identificados dentro de esa sesión</h2>
          <p className="muted" style={{ fontSize: 13 }}>
            Solo el primer flujo arranca la app desde cero. Los siguientes continúan desde donde
            dejó el anterior (ya logueado) — para correrlos sueltos, primero llegá vos a mano a ese
            punto, o mejor usá el YAML completo de arriba.
          </p>
          {recording.flows.map((f: any, i: number) => (
            <div key={i} style={{ marginBottom: 16 }}>
              <div className="url-row">
                <span><strong>{f.nombre}</strong></span>
                <span className="muted">{f.resumen}</span>
              </div>
              {f.yaml ? (
                <>
                  <pre
                    className="mono"
                    style={{
                      background: 'var(--card, #11151c)',
                      border: '1px solid var(--border)',
                      borderRadius: 8,
                      padding: 12,
                      marginTop: 6,
                      whiteSpace: 'pre-wrap',
                      fontSize: 13,
                    }}
                  >
                    {f.yaml}
                  </pre>
                  <button className="secondary" onClick={() => onFlowYamlChange(f.yaml)} style={{ marginTop: 4 }}>
                    Usar este YAML abajo
                  </button>
                </>
              ) : (
                <div className="muted" style={{ fontSize: 13 }}>
                  No se pudo aislar el YAML exacto de este flujo por separado — usá el YAML completo de arriba, que sí incluye estos pasos.
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <h2>Flujo manual (YAML)</h2>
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
          {result.funcionalidad && (
            <div className="url-row">
              <span><strong>Funcionalidad (Ollama):</strong> {result.funcionalidad}</span>
              <span className="muted">{result.resultado}</span>
            </div>
          )}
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

      <h2 style={{ marginTop: 32 }}>Correr en AWS Device Farm (4 dispositivos reales)</h2>
      <p className="muted">
        Corre el mismo YAML de arriba contra 4 teléfonos reales distintos en la nube de AWS
        (Pixel 11 Pro XL, Pixel 10, Pixel 6 Pro y Pixel 8a), y trae la captura final de cada uno.
      </p>
      <StatusBanner status={deviceFarmStatus} />
      {deviceFarmStatus?.available && (
        <button onClick={onCorrerEnAws} disabled={!flowYaml.trim() || (deviceFarmRun && deviceFarmRun.status !== 'COMPLETED')} style={{ marginBottom: 16 }}>
          {deviceFarmRun && deviceFarmRun.status !== 'COMPLETED'
            ? `Corriendo en AWS… (${deviceFarmRun.status || 'agendando'})`
            : 'Correr este YAML en 4 dispositivos de AWS'}
        </button>
      )}
      {!flowYaml.trim() && deviceFarmStatus?.available && (
        <p className="muted" style={{ fontSize: 13 }}>
          Pegá o generá un YAML arriba primero (con el grabador o "Usar este YAML abajo").
        </p>
      )}
      {deviceFarmRun?.consoleUrl && (
        <p className="muted" style={{ fontSize: 13 }}>
          <a href={deviceFarmRun.consoleUrl} target="_blank" rel="noreferrer">Ver en la consola de AWS →</a>
        </p>
      )}
      {deviceFarmRun?.status === 'COMPLETED' && deviceFarmRun.devices && (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          {deviceFarmRun.devices.map((d: any, i: number) => (
            <div key={i} className="stat" style={{ textAlign: 'left' }}>
              <div className="value" style={{ fontSize: 15 }}>{d.device}</div>
              <div className="label">Android {d.os}</div>
              <span className={`badge ${d.result === 'PASSED' ? 'ok' : 'risk'}`} style={{ display: 'inline-block', marginTop: 4 }}>
                {d.result || d.status}
              </span>
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                {d.deviceMinutes ? `${d.deviceMinutes} min de dispositivo` : ''}
              </div>
              {d.screenshotUrl ? (
                <img
                  src={`${process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:3001'}${d.screenshotUrl}`}
                  alt={`Captura en ${d.device}`}
                  style={{ maxWidth: '100%', borderRadius: 8, marginTop: 8, border: '1px solid var(--border)' }}
                />
              ) : (
                <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>Sin captura disponible</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
