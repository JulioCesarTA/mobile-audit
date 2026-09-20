'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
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

  function refreshUsbDevices() {
    getConnectedDevices().then(setUsbDevices).catch(() => setUsbDevices([]));
  }

  useEffect(() => {
    getFunctionalStatus().then(setFuncionalStatus).catch(() => {});
    getDeviceFarmStatus().then((s) => {
      setDeviceFarmStatus(s);
      if (s?.available) {
        setDeviceFarmDevicesLoading(true);
        getDeviceFarmDevices()
          .then((d) => setDeviceFarmDevices(d?.devices || []))
          .catch(() => {})
          .finally(() => setDeviceFarmDevicesLoading(false));
      }
    }).catch(() => {});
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
      setFuncionalResult(await runFunctionalTest(apk.id, flowYaml || undefined));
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
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
        {userEmail ? (
          <span className="muted">
            {userEmail} · <a href="#" onClick={(e) => { e.preventDefault(); logout(); }}>Cerrar sesión</a>
          </span>
        ) : (
          <a href="/login">Iniciar sesión</a>
        )}
      </div>
      <h1>Mobile Audit</h1>
      <p className="subtitle">
        Subí un APK: instala y corre un flujo de Maestro, mide rendimiento real del teléfono
        durante ese mismo uso, y probá portabilidad en 3 dispositivos reales de AWS.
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
          <FuncionalView
            status={funcionalStatus}
            result={funcionalResult}
            running={funcionalRunning}
            flowYaml={flowYaml}
            onFlowYamlChange={setFlowYaml}
            onRun={runFuncional}
            usbDevices={usbDevices}
            onRefreshUsbDevices={refreshUsbDevices}
            usbRunning={usbRunning}
            usbResult={usbResult}
            onCorrerEnUsb={correrEnUsb}
            deviceFarmStatus={deviceFarmStatus}
            deviceFarmRun={deviceFarmRun}
            deviceFarmDevices={deviceFarmDevices}
            deviceFarmDevicesLoading={deviceFarmDevicesLoading}
            onCorrerEnAws={correrEnAws}
          />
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

function FuncionalView({
  status,
  result,
  running,
  flowYaml,
  onFlowYamlChange,
  onRun,
  usbDevices,
  onRefreshUsbDevices,
  usbRunning,
  usbResult,
  onCorrerEnUsb,
  deviceFarmStatus,
  deviceFarmRun,
  deviceFarmDevices,
  deviceFarmDevicesLoading,
  onCorrerEnAws,
}: any) {
  return (
    <div>
      <p className="muted">
        Instala la app, corre un flujo de Maestro (por defecto solo la abre y saca una captura;
        opcionalmente pegá un flujo YAML propio con los pasos de tu app), revisa si crasheó, y de
        paso mide rendimiento real del teléfono (CPU, memoria, batería, arranque y frames) durante
        ese mismo uso.
      </p>
      <StatusBanner status={status} />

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
          {result.performance && <RendimientoDeEsteFlujo perf={result.performance} />}
        </div>
      )}

      <PortabilidadUsb
        devices={usbDevices}
        onRefresh={onRefreshUsbDevices}
        running={usbRunning}
        result={usbResult}
        flowYaml={flowYaml}
        onRun={onCorrerEnUsb}
      />

      <PortabilidadAws
        status={deviceFarmStatus}
        run={deviceFarmRun}
        flowYaml={flowYaml}
        devices={deviceFarmDevices}
        devicesLoading={deviceFarmDevicesLoading}
        onRun={onCorrerEnAws}
      />
    </div>
  );
}

function PortabilidadUsb({ devices, onRefresh, running, result, flowYaml, onRun }: any) {
  const base = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:3001';
  return (
    <div style={{ marginTop: 32 }}>
      <h2>Portabilidad en tus dispositivos USB</h2>
      <p className="muted">
        Conectá varios teléfonos por USB (con un hub si hace falta) e instala y corre el mismo YAML
        de arriba en todos al mismo tiempo, para ver si tu app es compatible en cada uno.
      </p>
      <div className="url-row">
        <span className="muted">
          {devices?.length
            ? `${devices.length} dispositivo(s) conectado(s): ${devices.map((d: any) => d.model).join(', ')}`
            : 'No hay ningún dispositivo conectado por USB.'}
        </span>
        <button className="secondary" onClick={onRefresh}>Actualizar</button>
      </div>
      <button
        onClick={onRun}
        disabled={!devices?.length || !flowYaml.trim() || running}
        style={{ marginTop: 12, marginBottom: 16 }}
      >
        {running ? 'Corriendo en los dispositivos conectados…' : `Correr portabilidad en ${devices?.length || 0} dispositivo(s)`}
      </button>
      {!flowYaml.trim() && devices?.length > 0 && (
        <p className="muted" style={{ fontSize: 13 }}>Escribí o generá un YAML arriba primero.</p>
      )}
      {result?.available === false && <div className="finding warning">{result.message}</div>}
      {result?.devices && (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          {result.devices.map((d: any, i: number) => (
            <div key={i} className="stat" style={{ textAlign: 'left' }}>
              <div className="value" style={{ fontSize: 15 }}>{d.model}</div>
              <div className="label mono">{d.serial}</div>
              <span className={`badge ${d.passed ? 'ok' : 'risk'}`} style={{ display: 'inline-block', marginTop: 4 }}>
                {d.passed ? 'Compatible' : 'No pasó'}
              </span>
              {d.error && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{d.error}</div>}
              {d.screenshot ? (
                <img
                  src={`${base}${d.screenshot}`}
                  alt={`Captura en ${d.model}`}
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

function PortabilidadAws({ status, run, flowYaml, devices, devicesLoading, onRun }: any) {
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

  return (
    <div style={{ marginTop: 32 }}>
      <h2>Portabilidad en dispositivos reales (AWS Device Farm)</h2>
      <p className="muted">
        Elegí uno o más dispositivos Android reales disponibles en AWS Device Farm, corré el mismo
        YAML de arriba en cada uno, y traé la captura final (o la pantalla del error, si falló ahí).
      </p>
      <StatusBanner status={status} />
      {status?.available && (
        <>
          {devicesLoading && <p className="muted">Cargando dispositivos disponibles en AWS…</p>}
          {!devicesLoading && lista.length === 0 && (
            <p className="muted">No se encontraron dispositivos Android disponibles en tu cuenta de AWS.</p>
          )}
          {!devicesLoading && lista.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <input
                type="text"
                placeholder="Buscar por nombre, marca, modelo o Android…"
                value={filtro}
                onChange={(e) => setFiltro(e.target.value)}
                style={{ width: '100%', marginBottom: 8, padding: 8 }}
              />
              <div
                style={{
                  maxHeight: 260,
                  overflowY: 'auto',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  padding: 8,
                }}
              >
                {filtrados.map((d) => (
                  <label key={d.arn} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0' }}>
                    <input
                      type="checkbox"
                      checked={seleccionados.includes(d.arn)}
                      onChange={() => toggle(d.arn)}
                    />
                    <span>
                      {d.manufacturer} {d.model} — Android {d.os} ({d.formFactor})
                    </span>
                  </label>
                ))}
                {filtrados.length === 0 && <p className="muted" style={{ margin: 0 }}>Sin resultados para "{filtro}".</p>}
              </div>
              <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>
                {seleccionados.length} dispositivo(s) elegido(s)
              </p>
            </div>
          )}
          <button
            onClick={() => onRun(seleccionados)}
            disabled={!flowYaml.trim() || busy || !seleccionados.length}
            style={{ marginBottom: 16 }}
          >
            {busy
              ? `Corriendo en AWS… (${run.status || 'agendando'})`
              : `Probar en ${seleccionados.length || ''} dispositivo(s) elegido(s)`}
          </button>
        </>
      )}
      {!flowYaml.trim() && status?.available && (
        <p className="muted" style={{ fontSize: 13 }}>Escribí o generá un YAML arriba primero.</p>
      )}
      {run?.consoleUrl && (
        <p className="muted" style={{ fontSize: 13 }}>
          <a href={run.consoleUrl} target="_blank" rel="noreferrer">Ver en la consola de AWS →</a>
        </p>
      )}
      {run?.status === 'COMPLETED' && run.devices && (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          {run.devices.map((d: any, i: number) => (
            <div key={i} className="stat" style={{ textAlign: 'left' }}>
              <div className="value" style={{ fontSize: 15 }}>{d.device}</div>
              <div className="label">
                Gama {d.tier || '—'} · Android {d.os}
              </div>
              <span className={`badge ${d.result === 'PASSED' ? 'ok' : 'risk'}`} style={{ display: 'inline-block', marginTop: 4 }}>
                {d.result === 'PASSED' ? 'Compatible' : d.result || d.status}
              </span>
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                {d.deviceMinutes ? `${d.deviceMinutes} min de dispositivo` : ''}
              </div>
              {d.screenshotUrl ? (
                <img
                  src={`${base}${d.screenshotUrl}`}
                  alt={`Captura en ${d.device}${d.result === 'PASSED' ? '' : ' (pantalla del error)'}`}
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

function RendimientoDeEsteFlujo({ perf }: { perf: any }) {
  if (!perf?.available) {
    return (
      <>
        <h2 style={{ marginTop: 16 }}>Rendimiento durante este flujo</h2>
        <div className="finding warning">{perf?.message || 'No se pudo medir rendimiento en esta corrida.'}</div>
      </>
    );
  }
  return (
    <>
      <h2 style={{ marginTop: 16 }}>Rendimiento durante este flujo (teléfono real)</h2>
      <div className="grid">
        <div className="stat">
          <div className="value">{perf.arranque?.available ? `${perf.arranque.totalTimeMs} ms` : '—'}</div>
          <div className="label">Tiempo de arranque</div>
        </div>
        <div className="stat">
          <div className="value">{perf.cpu?.available ? `${perf.cpu.totalCpuMs} ms` : '—'}</div>
          <div className="label">CPU total usada</div>
        </div>
        <div className="stat">
          <div className="value">{perf.memoria?.maxRssMb ? `${perf.memoria.maxRssMb} MB` : perf.memoria?.pssFinalMb ? `${perf.memoria.pssFinalMb} MB` : '—'}</div>
          <div className="label">Memoria {perf.memoria?.maxRssMb ? 'pico (RSS)' : 'final (PSS)'}</div>
        </div>
        <div className="stat">
          <div className="value">
            {perf.bateria?.antes !== undefined ? `${perf.bateria.antes}% → ${perf.bateria.despues}%` : '—'}
          </div>
          <div className="label">Batería (antes → después)</div>
        </div>
        <div className="stat">
          <div className="value">{perf.rendering?.available ? `${perf.rendering.jankyPercent}%` : '—'}</div>
          <div className="label">Frames con jank</div>
        </div>
      </div>
      {perf.bateria?.antes !== undefined && (
        <p className="muted" style={{ fontSize: 12 }}>
          Si el teléfono está cargando por USB (lo normal mientras se prueba), el nivel puede subir
          en vez de bajar — no es un error, es la carga compensando el consumo real.
        </p>
      )}
      {!perf.cpu?.available && <div className="finding warning" style={{ fontSize: 13 }}>{perf.cpu?.note}</div>}
      {!perf.rendering?.available && <div className="finding warning" style={{ fontSize: 13 }}>{perf.rendering?.note}</div>}
    </>
  );
}
