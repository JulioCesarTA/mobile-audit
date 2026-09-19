'use client';

import { useEffect, useState } from 'react';
import {
  uploadApk,
  getPortability,
  getConnectivityForApk,
  getSecurityForApk,
  scanUrlsSecurity,
  scanUrlsConnectivity,
  getDeviceStatus,
  getMobsfStatus,
  scanMobsf,
  getFridaStatus,
  runFridaBypass,
  getFtlStatus,
  getFtlDevices,
  runFtlTest,
  getPerformance,
  runLoadTest,
  runFunctionalTest,
} from '@/lib/api';

type Tab = 'portabilidad' | 'conectividad' | 'seguridad' | 'mobsf' | 'rendimiento' | 'carga' | 'funcional';

export default function Home() {
  const [uploading, setUploading] = useState(false);
  const [apk, setApk] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('portabilidad');

  const [portabilidad, setPortabilidad] = useState<any>(null);
  const [conectividad, setConectividad] = useState<any>(null);
  const [seguridad, setSeguridad] = useState<any>(null);
  const [mobsf, setMobsf] = useState<any>(null);
  const [mobsfScanning, setMobsfScanning] = useState(false);
  const [performance, setPerformance] = useState<any>(null);
  const [performanceLoading, setPerformanceLoading] = useState(false);
  const [loadTestResult, setLoadTestResult] = useState<any>(null);
  const [loadTestRunning, setLoadTestRunning] = useState(false);
  const [loadTestConnections, setLoadTestConnections] = useState(20);
  const [loadTestDuration, setLoadTestDuration] = useState(10);
  const [functionalResult, setFunctionalResult] = useState<any>(null);
  const [functionalRunning, setFunctionalRunning] = useState(false);
  const [loadingTab, setLoadingTab] = useState(false);
  const [deviceStatus, setDeviceStatus] = useState<any>(null);

  const [manualUrls, setManualUrls] = useState('');
  const [manualSecurity, setManualSecurity] = useState<any>(null);
  const [manualConnectivity, setManualConnectivity] = useState<any>(null);
  const [manualLoading, setManualLoading] = useState(false);

  const [fridaStatus, setFridaStatus] = useState<any>(null);
  const [ftlStatus, setFtlStatus] = useState<any>(null);
  const [ftlDevices, setFtlDevices] = useState<any>(null);
  const [fridaPackage, setFridaPackage] = useState('');
  const [fridaResult, setFridaResult] = useState<any>(null);
  const [fridaRunning, setFridaRunning] = useState(false);

  useEffect(() => {
    getFridaStatus().then(setFridaStatus).catch(() => {});
    getFtlStatus().then(setFtlStatus).catch(() => {});
  }, []);

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    setApk(null);
    setPortabilidad(null);
    setConectividad(null);
    setSeguridad(null);
    setMobsf(null);
    try {
      const result = await uploadApk(file);
      setApk(result);
      setTab('portabilidad');
      await loadTab('portabilidad', result.id);
    } catch (err: any) {
      setError(err.message || 'Error al subir el APK. ¿Está el backend corriendo en el puerto 3001?');
    } finally {
      setUploading(false);
    }
  }

  async function loadTab(t: Tab, apkId: string) {
    setLoadingTab(true);
    setError(null);
    try {
      if (t === 'portabilidad') setPortabilidad(await getPortability(apkId));
      if (t === 'conectividad') setConectividad(await getConnectivityForApk(apkId));
      if (t === 'seguridad') setSeguridad(await getSecurityForApk(apkId));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoadingTab(false);
    }
  }

  function switchTab(t: Tab) {
    setTab(t);
    if (!apk) return;
    if (t === 'portabilidad' && !portabilidad) loadTab(t, apk.id);
    if (t === 'conectividad' && !conectividad) loadTab(t, apk.id);
    if (t === 'seguridad' && !seguridad) loadTab(t, apk.id);
  }

  async function checkDevice() {
    setDeviceStatus(await getDeviceStatus());
  }

  async function runMobsfScan() {
    if (!apk) return;
    setMobsfScanning(true);
    setError(null);
    try {
      setMobsf(await scanMobsf(apk.id));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setMobsfScanning(false);
    }
  }

  async function loadFtlDevices() {
    setFtlDevices(await getFtlDevices());
  }

  async function runPerformance() {
    if (!apk) return;
    setPerformanceLoading(true);
    setError(null);
    try {
      setPerformance(await getPerformance(apk.id));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setPerformanceLoading(false);
    }
  }

  async function runLoad() {
    if (!apk) return;
    setLoadTestRunning(true);
    setError(null);
    try {
      setLoadTestResult(await runLoadTest(apk.id, loadTestConnections, loadTestDuration));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoadTestRunning(false);
    }
  }

  async function runFunctional() {
    if (!apk) return;
    setFunctionalRunning(true);
    setError(null);
    try {
      setFunctionalResult(await runFunctionalTest(apk.id));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setFunctionalRunning(false);
    }
  }

  async function runFrida() {
    if (!fridaPackage) return;
    setFridaRunning(true);
    try {
      setFridaResult(await runFridaBypass(fridaPackage));
    } catch (err: any) {
      setFridaResult({ error: err.message });
    } finally {
      setFridaRunning(false);
    }
  }

  async function runManualScan() {
    const urls = manualUrls
      .split('\n')
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length === 0) return;
    setManualLoading(true);
    try {
      const [sec, con] = await Promise.all([scanUrlsSecurity(urls), scanUrlsConnectivity(urls)]);
      setManualSecurity(sec);
      setManualConnectivity(con);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setManualLoading(false);
    }
  }

  return (
    <div className="container">
      <h1>Mobile Audit</h1>
      <p className="subtitle">
        Subí un APK para analizar portabilidad, conectividad (WiFi/Bluetooth/datos móviles) y vulnerabilidades
        (SQL injection, XSS, headers inseguros) sobre los endpoints que la app usa.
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
            <div className="stat">
              <div className="value">{apk.architectures?.length || 0}</div>
              <div className="label">Arquitecturas nativas</div>
            </div>
            <div className="stat">
              <div className="value">{apk.embeddedUrlsCount}</div>
              <div className="label">URLs detectadas en el código</div>
            </div>
          </div>
        )}
      </div>

      {error && <div className="error-box">{error}</div>}

      {apk && (
        <div className="card">
          <div className="tabs">
            <div className={`tab ${tab === 'portabilidad' ? 'active' : ''}`} onClick={() => switchTab('portabilidad')}>
              Portabilidad
            </div>
            <div className={`tab ${tab === 'conectividad' ? 'active' : ''}`} onClick={() => switchTab('conectividad')}>
              Conectividad
            </div>
            <div className={`tab ${tab === 'seguridad' ? 'active' : ''}`} onClick={() => switchTab('seguridad')}>
              Seguridad
            </div>
            <div className={`tab ${tab === 'mobsf' ? 'active' : ''}`} onClick={() => setTab('mobsf')}>
              MobSF (análisis profundo)
            </div>
            <div className={`tab ${tab === 'rendimiento' ? 'active' : ''}`} onClick={() => setTab('rendimiento')}>
              Rendimiento
            </div>
            <div className={`tab ${tab === 'carga' ? 'active' : ''}`} onClick={() => setTab('carga')}>
              Carga (usuarios simultáneos)
            </div>
            <div className={`tab ${tab === 'funcional' ? 'active' : ''}`} onClick={() => setTab('funcional')}>
              Funcional
            </div>
          </div>

          {loadingTab && <p className="muted">Cargando…</p>}

          {tab === 'portabilidad' && portabilidad && !loadingTab && (
            <PortabilityView data={portabilidad} />
          )}
          {tab === 'conectividad' && conectividad && !loadingTab && (
            <ConnectivityView data={conectividad} deviceStatus={deviceStatus} onCheckDevice={checkDevice} />
          )}
          {tab === 'seguridad' && seguridad && !loadingTab && <SecurityView data={seguridad} />}
          {tab === 'mobsf' && (
            <MobsfView data={mobsf} scanning={mobsfScanning} onScan={runMobsfScan} />
          )}
          {tab === 'rendimiento' && (
            <PerformanceView data={performance} loading={performanceLoading} onRun={runPerformance} />
          )}
          {tab === 'carga' && (
            <LoadTestView
              data={loadTestResult}
              running={loadTestRunning}
              connections={loadTestConnections}
              duration={loadTestDuration}
              onConnectionsChange={setLoadTestConnections}
              onDurationChange={setLoadTestDuration}
              onRun={runLoad}
            />
          )}
          {tab === 'funcional' && (
            <FunctionalView data={functionalResult} running={functionalRunning} onRun={runFunctional} />
          )}
        </div>
      )}

      <div className="card">
        <h2>Escaneo manual de URLs (sin APK)</h2>
        <p className="muted" style={{ marginTop: -6 }}>
          Pegá una URL por línea. Corre el mismo escáner de seguridad y conectividad contra esos endpoints.
        </p>
        <div className="manual-scan" style={{ flexDirection: 'column' }}>
          <textarea
            placeholder={'https://api.miapp.com/usuarios?id=1\nhttps://api.miapp.com/login'}
            value={manualUrls}
            onChange={(e) => setManualUrls(e.target.value)}
          />
          <div style={{ marginTop: 8 }}>
            <button onClick={runManualScan} disabled={manualLoading}>
              {manualLoading ? 'Escaneando…' : 'Escanear URLs'}
            </button>
          </div>
        </div>

        {manualConnectivity && (
          <>
            <h2 style={{ marginTop: 20 }}>Conectividad</h2>
            <ConnectivityReports reports={manualConnectivity.reports} />
          </>
        )}
        {manualSecurity && (
          <>
            <h2 style={{ marginTop: 20 }}>Seguridad</h2>
            <SecurityResults results={manualSecurity.results} />
          </>
        )}
      </div>

      <div className="card">
        <h2>Herramientas avanzadas: Frida y Firebase Test Lab</h2>
        <p className="muted" style={{ marginTop: -6 }}>
          Necesitan un emulador/dispositivo real (Frida) o tu propia cuenta de Google Cloud (Firebase Test Lab).
          Acá abajo ves el estado real de cada una en esta máquina.
        </p>

        <div className="grid" style={{ marginTop: 12 }}>
          <div className="stat">
            <div className="value" style={{ fontSize: 14, color: fridaStatus?.fridaInstalled ? 'var(--ok)' : 'var(--warning)' }}>
              {fridaStatus === null ? 'chequeando…' : fridaStatus.fridaInstalled ? 'Disponible' : 'No instalado'}
            </div>
            <div className="label">Frida</div>
          </div>
          <div className="stat">
            <div className="value" style={{ fontSize: 14, color: ftlStatus?.available ? 'var(--ok)' : 'var(--warning)' }}>
              {ftlStatus === null ? 'chequeando…' : ftlStatus.available ? `Listo (${ftlStatus.project})` : 'No configurado'}
            </div>
            <div className="label">Firebase Test Lab</div>
          </div>
        </div>

        {fridaStatus && !fridaStatus.fridaInstalled && <div className="finding warning">{fridaStatus.message}</div>}
        {fridaStatus?.fridaInstalled && (
          <div style={{ marginTop: 12 }}>
            <p className="muted">
              Dispositivos que Frida detecta: {fridaStatus.devices?.length ? fridaStatus.devices.join(', ') : 'ninguno conectado'}
            </p>
            <div className="manual-scan">
              <input
                type="text"
                placeholder="com.paquete.de.tu.app"
                value={fridaPackage}
                onChange={(e) => setFridaPackage(e.target.value)}
                style={{ flex: 1, background: 'var(--panel-2)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', padding: '10px' }}
              />
              <button onClick={runFrida} disabled={fridaRunning}>
                {fridaRunning ? 'Corriendo bypass (20s)…' : 'Bypass SSL pinning'}
              </button>
            </div>
            {fridaResult && (
              <pre className="mono" style={{ whiteSpace: 'pre-wrap', background: 'var(--panel-2)', padding: 12, borderRadius: 8, marginTop: 8, fontSize: 11 }}>
                {fridaResult.error || fridaResult.output || 'Sin salida.'}
              </pre>
            )}
          </div>
        )}

        {ftlStatus && !ftlStatus.available && <div className="finding warning">{ftlStatus.message}</div>}
        {ftlStatus?.available && (
          <div style={{ marginTop: 12 }}>
            <button className="secondary" onClick={loadFtlDevices}>
              Ver catálogo real de dispositivos/versiones de Android disponibles
            </button>
            {ftlDevices?.models && (
              <div style={{ marginTop: 8, maxHeight: 200, overflowY: 'auto' }}>
                {ftlDevices.models.slice(0, 30).map((m: any) => (
                  <div key={m.id} className="url-row">
                    <span>{m.name} ({m.id})</span>
                    <span className="muted">{(m.supportedVersionIds || []).join(', ')}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function levelClass(level: string) {
  return level;
}

function PortabilityView({ data }: { data: any }) {
  return (
    <div>
      <div className="grid">
        <div className="stat">
          <div className="value">{data.score}/100</div>
          <div className="label">Puntaje de portabilidad</div>
        </div>
        <div className="stat">
          <div className="value" style={{ fontSize: 14 }}>
            {data.summary}
          </div>
        </div>
      </div>
      {data.findings?.map((f: any, i: number) => (
        <div key={i} className={`finding ${levelClass(f.level)}`}>
          <span className={`badge ${f.level}`}>{f.level}</span>
          <strong>{f.area}:</strong> {f.message}
        </div>
      ))}

      {data.osMatrix && (
        <>
          <h2 style={{ marginTop: 20 }}>Compatibilidad contra cada versión de Android</h2>
          <div style={{ overflowX: 'auto' }}>
            {data.osMatrix.map((row: any) => (
              <div
                key={row.api}
                className="url-row"
                style={{ opacity: row.installable ? 1 : 0.5 }}
              >
                <span>
                  <strong>{row.name}</strong> (API {row.api}) · <span className="muted">{row.adoption}</span>
                </span>
                <span className={`badge ${row.installable ? (row.testedByTargetSdk ? 'ok' : 'warning') : 'risk'}`}>
                  {row.installable ? (row.testedByTargetSdk ? 'probada' : 'instalable, no probada') : 'no instalable'}
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      {data.architectureMatrix && (
        <>
          <h2 style={{ marginTop: 20 }}>Compatibilidad por arquitectura de CPU</h2>
          {data.architectureMatrix.map((row: any) => (
            <div key={row.arch} className="url-row">
              <span>
                <strong>{row.arch}</strong> · <span className="muted">{row.device}</span>
              </span>
              <span className={`badge ${row.supported ? 'ok' : 'risk'}`}>{row.supported ? 'soportada' : 'no soportada'}</span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function PerformanceView({ data, loading, onRun }: { data: any; loading: boolean; onRun: () => void }) {
  return (
    <div>
      <p className="muted">
        Métricas reales leídas del emulador/dispositivo vía adb: CPU, memoria, renderizado (frames/jank) y batería.
        Requiere la app instalada y corriendo en el emulador/dispositivo conectado.
      </p>
      <button onClick={onRun} disabled={loading} style={{ marginBottom: 16 }}>
        {loading ? 'Midiendo…' : 'Medir rendimiento ahora'}
      </button>

      {data && !data.available && <div className="finding warning">{data.message}</div>}

      {data?.available && (
        <div>
          <div className="grid">
            <div className="stat">
              <div className="value">{data.memory?.totalPssKb ? `${(data.memory.totalPssKb / 1024).toFixed(1)} MB` : '—'}</div>
              <div className="label">Memoria (PSS)</div>
            </div>
            <div className="stat">
              <div className="value">{data.cpu?.percent != null ? `${data.cpu.percent}%` : '—'}</div>
              <div className="label">CPU</div>
            </div>
            <div className="stat">
              <div className="value">{data.battery?.levelPercent != null ? `${data.battery.levelPercent}%` : '—'}</div>
              <div className="label">Batería ({data.battery?.status})</div>
            </div>
          </div>

          <h2 style={{ marginTop: 16 }}>Renderizado (frames)</h2>
          {data.rendering?.available ? (
            <div className="finding info">
              {data.rendering.totalFrames} frames · {data.rendering.jankyPercent}% con jank · p95:{' '}
              {data.rendering.frameTimeMs?.p95 ?? '—'}ms
              <div className="muted" style={{ marginTop: 4 }}>{data.rendering.recommendation}</div>
            </div>
          ) : (
            <div className="finding warning">{data.rendering?.note}</div>
          )}

          <h2 style={{ marginTop: 16 }}>Red</h2>
          {data.network?.available ? (
            <div className="finding info">
              UID {data.network.uid}: {(data.network.rxBytes / 1024).toFixed(1)} KB recibidos ·{' '}
              {(data.network.txBytes / 1024).toFixed(1)} KB enviados
            </div>
          ) : (
            <div className="finding warning">{data.network?.note}</div>
          )}
        </div>
      )}
    </div>
  );
}

function LoadTestView({
  data,
  running,
  connections,
  duration,
  onConnectionsChange,
  onDurationChange,
  onRun,
}: {
  data: any;
  running: boolean;
  connections: number;
  duration: number;
  onConnectionsChange: (n: number) => void;
  onDurationChange: (n: number) => void;
  onRun: () => void;
}) {
  return (
    <div>
      <p className="muted">
        Simula varios usuarios pegándole al mismo endpoint al mismo tiempo y mide tiempos de respuesta reales
        (no estimados), contra la primera URL que el APK tiene embebida.
      </p>
      <div className="manual-scan" style={{ marginBottom: 16 }}>
        <label className="muted">
          Usuarios simultáneos:{' '}
          <input
            type="number"
            value={connections}
            onChange={(e) => onConnectionsChange(Number(e.target.value))}
            style={{ width: 70, marginLeft: 4 }}
          />
        </label>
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
          {running ? 'Corriendo…' : 'Correr test de carga'}
        </button>
      </div>

      {data?.error && <div className="finding risk">{data.error}</div>}

      {data?.requestsCompleted != null && (
        <div>
          <div className="grid">
            <div className="stat">
              <div className="value">{data.requestsCompleted.toLocaleString()}</div>
              <div className="label">Requests completados</div>
            </div>
            <div className="stat">
              <div className="value">{data.requestsPerSecond?.toFixed(0)}</div>
              <div className="label">Requests/seg</div>
            </div>
            <div className="stat">
              <div className="value">{data.latencyMs?.p95 ?? '—'}ms</div>
              <div className="label">Latencia p95</div>
            </div>
            <div className="stat">
              <div className="value" style={{ color: data.errors + data.timeouts + data.non2xx > 0 ? 'var(--risk)' : 'var(--ok)' }}>
                {data.errors + data.timeouts + data.non2xx}
              </div>
              <div className="label">Errores/timeouts/no-2xx</div>
            </div>
          </div>
          <div className="finding info">{data.recommendation}</div>
        </div>
      )}
    </div>
  );
}

function FunctionalView({ data, running, onRun }: { data: any; running: boolean; onRun: () => void }) {
  return (
    <div>
      <p className="muted">
        Smoke test real: instala el APK en el emulador/dispositivo conectado, lo abre, espera unos segundos,
        revisa si crasheó y saca una captura de pantalla como evidencia.
      </p>
      <button onClick={onRun} disabled={running} style={{ marginBottom: 16 }}>
        {running ? 'Instalando y probando…' : 'Correr prueba funcional'}
      </button>

      {data && !data.available && <div className="finding warning">{data.message}</div>}
      {data?.error && <div className="finding risk">{data.error}</div>}

      {data?.steps && (
        <div>
          <div className={`finding ${data.crashed ? 'risk' : 'ok'}`} style={{ borderLeftColor: data.crashed ? 'var(--risk)' : 'var(--ok)' }}>
            {data.summary}
          </div>
          <h2 style={{ marginTop: 16 }}>Pasos</h2>
          {data.steps.map((s: any, i: number) => (
            <div key={i} className="url-row">
              <span>{s.step}</span>
              <span className={`badge ${s.ok ? 'ok' : 'risk'}`}>{s.ok ? 'ok' : 'falló'}</span>
            </div>
          ))}
          {data.screenshot && (
            <>
              <h2 style={{ marginTop: 16 }}>Captura de pantalla</h2>
              <img
                src={`${process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:3001'}${data.screenshot}`}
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

function MobsfView({ data, scanning, onScan }: { data: any; scanning: boolean; onScan: () => void }) {
  return (
    <div>
      <p className="muted">
        Análisis estático profundo con MobSF (open source): secretos hardcodeados, componentes exportados,
        trackers, certificado, y reglas de seguridad del manifest que el escáner propio no cubre.
      </p>
      <button onClick={onScan} disabled={scanning} style={{ marginBottom: 16 }}>
        {scanning ? 'Escaneando en MobSF (puede tardar 1-2 min)…' : 'Analizar con MobSF'}
      </button>

      {data && !data.available && <div className="finding warning">{data.message}</div>}
      {data?.error && <div className="finding risk">{data.error}</div>}

      {data?.summary && (
        <div>
          <div className="grid">
            <div className="stat">
              <div className="value">{data.summary.securityScore ?? '—'}/100</div>
              <div className="label">Puntaje de seguridad (MobSF)</div>
            </div>
            <div className="stat">
              <div className="value">{data.summary.permissionsDeclared}</div>
              <div className="label">Permisos declarados</div>
            </div>
            <div className="stat">
              <div className="value">{data.summary.trackers?.length || 0}</div>
              <div className="label">Trackers detectados</div>
            </div>
          </div>

          <h2 style={{ marginTop: 16 }}>Hallazgos del manifest y reglas de seguridad</h2>
          {data.summary.appsecFindings?.map((f: any, i: number) => (
            <div key={i} className={`finding ${f.severity === 'secure' ? 'info' : f.severity}`}>
              <span className={`badge ${f.severity === 'secure' ? 'ok' : f.severity}`}>{f.severity}</span>
              <strong>{f.title}</strong>
              <div className="muted" style={{ marginTop: 4 }}>{f.description}</div>
            </div>
          ))}

          {data.summary.hardcodedSecrets?.length > 0 && (
            <>
              <h2 style={{ marginTop: 16 }}>Secretos hardcodeados encontrados</h2>
              {data.summary.hardcodedSecrets.map((s: string, i: number) => (
                <div key={i} className="finding risk mono">{s}</div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ConnectivityView({ data, deviceStatus, onCheckDevice }: any) {
  return (
    <div>
      <div className="grid">
        <div className="stat">
          <div className="value">{data.reachable}</div>
          <div className="label">Endpoints alcanzables</div>
        </div>
        <div className="stat">
          <div className="value">{data.unreachable}</div>
          <div className="label">No alcanzables</div>
        </div>
        <div className="stat">
          <div className="value">{data.insecureHttp}</div>
          <div className="label">Endpoints en HTTP plano</div>
        </div>
      </div>
      <div className="finding warning" style={{ marginBottom: 16 }}>
        {data.recommendation}
      </div>

      <h2>Estado real del dispositivo/emulador (vía adb)</h2>
      <button className="secondary" onClick={onCheckDevice} style={{ marginBottom: 12 }}>
        Consultar WiFi / Bluetooth / Datos móviles
      </button>
      {deviceStatus && (
        <div className="finding info" style={{ marginBottom: 16 }}>
          {deviceStatus.adbAvailable === false && deviceStatus.message}
          {deviceStatus.adbAvailable && !deviceStatus.deviceConnected && deviceStatus.message}
          {deviceStatus.deviceConnected && (
            <>
              WiFi: <strong>{deviceStatus.wifiEnabled ? 'activado' : 'desactivado'}</strong> · Bluetooth:{' '}
              <strong>{deviceStatus.bluetoothEnabled ? 'activado' : 'desactivado'}</strong> · Datos móviles:{' '}
              <strong>{deviceStatus.mobileDataEnabled ? 'activado' : 'desactivado'}</strong>
            </>
          )}
        </div>
      )}

      <h2>Endpoints analizados</h2>
      <ConnectivityReports reports={data.reports} />
    </div>
  );
}

function ConnectivityReports({ reports }: { reports: any[] }) {
  if (!reports?.length) return <p className="muted">No hay URLs para analizar.</p>;
  return (
    <div>
      {reports.map((r: any, i: number) => (
        <div key={i} className="finding" style={{ borderLeftColor: r.reachable ? 'var(--ok)' : 'var(--risk)' }}>
          <div className="mono" style={{ marginBottom: 6, wordBreak: 'break-all' }}>
            {r.url}
          </div>
          {r.error && <div style={{ color: 'var(--risk)' }}>{r.error}</div>}
          {!r.error && (
            <div className="muted">
              DNS: {r.dnsMs ?? '—'}ms · TCP: {r.tcpConnectMs ?? '—'}ms · TLS: {r.tlsHandshakeMs ?? '—'}ms · HTTP:{' '}
              {r.httpMs ?? '—'}ms · Status: {r.httpStatus ?? '—'}
              {r.insecureProtocol && <span className="badge risk" style={{ marginLeft: 8 }}>HTTP inseguro</span>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function SecurityView({ data }: { data: any }) {
  return (
    <div>
      <div className="grid">
        <div className="stat">
          <div className="value">{data.scannedUrls}</div>
          <div className="label">Endpoints escaneados</div>
        </div>
        <div className="stat">
          <div className="value">{data.totalFindings}</div>
          <div className="label">Hallazgos totales</div>
        </div>
        <div className="stat">
          <div className="value" style={{ color: data.highSeverity > 0 ? 'var(--risk)' : 'var(--ok)' }}>
            {data.highSeverity}
          </div>
          <div className="label">Severidad alta</div>
        </div>
      </div>
      <SecurityResults results={data.results} />
    </div>
  );
}

function SecurityResults({ results }: { results: any[] }) {
  if (!results?.length) return <p className="muted">No hay URLs para analizar.</p>;
  return (
    <div>
      {results.map((r: any, i: number) => (
        <div key={i} style={{ marginBottom: 20 }}>
          <div className="mono" style={{ marginBottom: 8, wordBreak: 'break-all' }}>
            {r.url} {r.status && <span className="muted">(status {r.status})</span>}
          </div>
          {r.error && <div className="finding risk">{r.error}</div>}
          {r.findings?.map((f: any, j: number) => (
            <div key={j} className={`finding ${f.severity}`}>
              <span className={`badge ${f.severity}`}>{f.severity}</span>
              {f.detail}
              {f.evidenceUrl && (
                <div className="mono muted" style={{ marginTop: 4, fontSize: 11 }}>
                  Evidencia: {f.evidenceUrl}
                </div>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
