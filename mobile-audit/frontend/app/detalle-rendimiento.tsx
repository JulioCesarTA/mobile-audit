'use client';

import { useState } from 'react';

type Punto = { seg: number; valor: number };

const HILOS: Record<string, string> = {
  main: 'Hilo principal (pantalla y toques)',
  RenderThread: 'Dibujo de la pantalla',
  'Jit thread pool': 'Compilación de código (JIT)',
  HeapTaskDaemon: 'Limpieza de memoria',
  InsetsAnimation: 'Animación del teclado y las barras',
};

const TAREAS: Record<string, string> = {
  'Choreographer#doFrame': 'Preparar un cuadro de la pantalla',
  inflate: 'Construir una pantalla desde su diseño',
  deliverInputEvent: 'Atender un toque o una tecla',
  ViewPostImeInputStage: 'Atender un toque o una tecla en la vista',
  setSystemFontMap: 'Cargar las fuentes del sistema',
};

type Nivel = 'ok' | 'warning' | 'risk';
const NIVEL: Record<Nivel, string> = { ok: '✓ Bueno', warning: '! Regular', risk: '✕ Malo' };

/** Límites propios de Mobile Audit: hasta `bueno` está bien, hasta `regular` es aceptable y más que eso, malo. */
const LIMITES = {
  arranque: { bueno: 1500, regular: 5000, unidad: ' ms' },
  cpu: { bueno: 30, regular: 80, unidad: '%' },
  memoria: { bueno: 250, regular: 400, unidad: ' MB' },
  jank: { bueno: 5, regular: 15, unidad: '%' },
};

export function evaluar(perf: any): Partial<Record<keyof typeof LIMITES, { nivel: Nivel; limite: string }>> {
  const valores: Record<keyof typeof LIMITES, number | undefined> = {
    arranque: perf.arranque?.totalTimeMs,
    cpu: perf.detalle?.cpu?.promedioPct,
    memoria: perf.memoria?.maxRssMb,
    jank: perf.rendering?.jankyPercent,
  };
  return Object.fromEntries(
    (Object.keys(LIMITES) as (keyof typeof LIMITES)[])
      .filter((k) => typeof valores[k] === 'number')
      .map((k) => {
        const { bueno, regular, unidad } = LIMITES[k];
        const v = valores[k]!;
        return [k, { nivel: v < bueno ? 'ok' : v < regular ? 'warning' : 'risk', limite: `Bueno: menos de ${bueno}${unidad}` }];
      }),
  );
}

export function Veredicto({ nivel, limite }: { nivel: Nivel; limite: string }) {
  return (
    <div style={{ marginTop: 10 }}>
      <span className={`badge ${nivel}`}>{NIVEL[nivel]}</span>
      <div className="perf-limite">{limite}</div>
    </div>
  );
}

const nombreHilo = (h: string) => HILOS[h] ?? (h.startsWith('mali') ? 'Gráficos (GPU)' : h.startsWith('binder') ? 'Comunicación con Android' : 'Otro hilo');

/** Detalle de la traza de Perfetto. Todo sale de la corrida: lo que no se pudo medir no se muestra. */
export default function DetalleRendimiento({ detalle }: { detalle: any }) {
  if (!detalle) return null;
  const { cpu, memoria, cuadros, tareas, repartoMemoria, temperatura } = detalle;

  return (
    <div style={{ marginTop: 4 }}>
      {detalle.available === false && detalle.note && <div className="finding warning">{detalle.note}</div>}

      {detalle.available && (
        <>
          <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
            Medido durante {detalle.segundos} s de uso de la app
            {temperatura && ` · Temperatura de la batería: ${temperatura.antes} °C → ${temperatura.despues} °C`}
          </p>
          {!detalle.trazaCompleta && (
            <div className="finding warning">
              La grabación se llenó antes de terminar: puede faltar parte de la CPU y de las tareas del final del flujo.
            </div>
          )}

          <div className="perf-grid">
            <Panel titulo="Uso de CPU por segundo" nota={`Promedio ${cpu.promedioPct}% · Pico ${cpu.picoPct}%. 100% es un núcleo completo; puede pasarse si usa varios.`}>
              <Curva puntos={cpu.porSegundo} unidad="%" nombre="CPU" />
            </Panel>
            {memoria && (
              <Panel titulo="Memoria por segundo (RSS)" nota={`Empezó en ${memoria.inicialMb} MB y terminó en ${memoria.finalMb} MB · Promedio ${memoria.promedioMb} MB.`}>
                <Curva puntos={memoria.porSegundo} unidad=" MB" nombre="Memoria" />
              </Panel>
            )}
          </div>
        </>
      )}

      <div className="perf-grid">
        {cuadros && (
          <Panel titulo="Fluidez de la pantalla" nota={`${cuadros.total} cuadros dibujados. Un cuadro congelado es el que tarda más de 700 ms.`}>
            <dl className="perf-datos">
              <Dato nombre="Cuadro típico (mediana)" valor={`${cuadros.medianaMs} ms`} />
              <Dato nombre="9 de cada 10 tardaron menos de" valor={`${cuadros.p90Ms} ms`} />
              <Dato nombre="El más lento" valor={`${cuadros.peorMs} ms`} />
              <Dato nombre="Demorados por la app" valor={`${cuadros.porLaApp}`} />
              <Dato nombre="Congelados" valor={`${cuadros.congelados}`} />
            </dl>
            {cuadros.causas.length > 0 && (
              <>
                <h5 className="perf-subtitulo">Cuadros fuera de tiempo, por causa</h5>
                <Barras filas={cuadros.causas.map((c: any) => ({ nombre: c.causa, valor: c.n, texto: `${c.n}` }))} />
              </>
            )}
          </Panel>
        )}
        {cpu?.hilos?.length > 0 && (
          <Panel titulo="En qué se usó la CPU" nota="Los hilos de la app que más trabajaron.">
            <Barras filas={cpu.hilos.map((h: any) => ({ nombre: nombreHilo(h.nombre), tecnico: h.nombre, valor: h.ms, texto: `${h.ms} ms · ${h.pct}%` }))} />
          </Panel>
        )}
        {repartoMemoria?.length > 0 && (
          <Panel titulo="En qué se usó la memoria" nota="Reparto de la memoria final (PSS).">
            <Barras
              filas={[...repartoMemoria].sort((a: any, b: any) => b.mb - a.mb).map((m: any) => ({ nombre: m.nombre, valor: m.mb, texto: `${m.mb} MB` }))}
            />
          </Panel>
        )}
        {tareas?.length > 0 && (
          <Panel ancho titulo="Tareas más largas del hilo principal" nota="Mientras dura una de estas tareas, la app no responde a los toques.">
            <div style={{ overflowX: 'auto' }}>
              <table className="perf-tabla">
                <thead>
                  <tr><th>Tarea</th><th>Veces</th><th>La peor</th><th>Total</th></tr>
                </thead>
                <tbody>
                  {tareas.map((t: any) => (
                    <tr key={t.nombre}>
                      <td>{TAREAS[t.nombre] ?? t.nombre}{TAREAS[t.nombre] && <span className="perf-tecnico">{t.nombre}</span>}</td>
                      <td>{t.veces}</td><td>{t.peorMs} ms</td><td>{t.totalMs} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}

function Panel({ titulo, nota, ancho, children }: { titulo: string; nota: string; ancho?: boolean; children: React.ReactNode }) {
  return (
    <section className="perf-panel" style={ancho ? { gridColumn: '1 / -1' } : undefined}>
      <h4>{titulo}</h4>
      <p className="perf-nota">{nota}</p>
      {children}
    </section>
  );
}

function Dato({ nombre, valor }: { nombre: string; valor: string }) {
  return <div><dt>{nombre}</dt><dd>{valor}</dd></div>;
}

function Barras({ filas }: { filas: { nombre: string; tecnico?: string; valor: number; texto: string }[] }) {
  const max = Math.max(...filas.map((f) => f.valor), 1);
  return (
    <ul className="perf-barras">
      {filas.map((f, i) => (
        <li key={i}>
          <div className="perf-barra-texto">
            <span>{f.nombre}{f.tecnico && f.tecnico !== 'main' && <span className="perf-tecnico">{f.tecnico}</span>}</span>
            <strong>{f.texto}</strong>
          </div>
          <div className="perf-barra-fondo"><div style={{ width: `${(f.valor / max) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}

/** Tope del eje: el primer número redondo que deja entrar todos los valores. */
function tope(max: number) {
  const base = 10 ** Math.floor(Math.log10(Math.max(max, 1)));
  return [1, 2, 4, 5, 10].map((m) => m * base).find((t) => t >= max)!;
}

function Curva({ puntos, unidad, nombre }: { puntos: Punto[]; unidad: string; nombre: string }) {
  const [activo, setActivo] = useState<number | null>(null);
  const W = 400, H = 170, IZQ = 44, DER = 12, ARR = 10, ABA = 24;
  const maxY = tope(Math.max(...puntos.map((p) => p.valor)));
  const maxX = Math.max(puntos[puntos.length - 1].seg, 1);
  const x = (s: number) => IZQ + (s / maxX) * (W - IZQ - DER);
  const y = (v: number) => H - ABA - (v / maxY) * (H - ARR - ABA);
  const linea = puntos.map((p, i) => `${i ? 'L' : 'M'}${x(p.seg).toFixed(1)},${y(p.valor).toFixed(1)}`).join('');
  const area = `${linea}L${x(puntos[puntos.length - 1].seg)},${y(0)}L${x(puntos[0].seg)},${y(0)}Z`;
  const p = activo === null ? null : puntos[activo];

  function mover(e: React.PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const seg = ((((e.clientX - r.left) / r.width) * W - IZQ) / (W - IZQ - DER)) * maxX;
    setActivo(puntos.reduce((mejor, q, i) => (Math.abs(q.seg - seg) < Math.abs(puntos[mejor].seg - seg) ? i : mejor), 0));
  }
  function tecla(e: React.KeyboardEvent) {
    const paso = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!paso) return;
    e.preventDefault();
    setActivo((a) => Math.min(puntos.length - 1, Math.max(0, (a ?? (paso > 0 ? -1 : puntos.length)) + paso)));
  }

  return (
    <>
      <div style={{ position: 'relative' }}>
        <svg
          viewBox={`0 0 ${W} ${H}`} className="perf-curva" role="img" tabIndex={0}
          aria-label={`${nombre} por segundo. Los valores están en la tabla de abajo.`}
          onPointerMove={mover} onPointerLeave={() => setActivo(null)} onKeyDown={tecla} onBlur={() => setActivo(null)}
        >
          {[0, maxY / 2, maxY].map((v) => (
            <g key={v}>
              <line x1={IZQ} x2={W - DER} y1={y(v)} y2={y(v)} stroke="var(--border)" />
              <text x={IZQ - 6} y={y(v) + 4} textAnchor="end">{v}{unidad === '%' ? '%' : ''}</text>
            </g>
          ))}
          {[0, Math.round(maxX / 2), maxX].map((s, i) => (
            <text key={i} x={x(s)} y={H - 6} textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}>{s} s</text>
          ))}
          <path d={area} fill="var(--perf-serie)" opacity={0.1} />
          <path d={linea} fill="none" stroke="var(--perf-serie)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {p && (
            <>
              <line x1={x(p.seg)} x2={x(p.seg)} y1={ARR} y2={y(0)} stroke="var(--muted)" />
              <circle cx={x(p.seg)} cy={y(p.valor)} r={5} fill="var(--perf-serie)" stroke="var(--panel-solid)" strokeWidth={2} />
            </>
          )}
        </svg>
        {p && (
          <div className="perf-globo" style={{ left: `${(x(p.seg) / W) * 100}%`, transform: `translateX(${p.seg > maxX / 2 ? 'calc(-100% - 10px)' : '10px'})` }}>
            <strong>{p.valor}{unidad}</strong> <span>segundo {p.seg}</span>
          </div>
        )}
      </div>
      <details className="perf-detalle">
        <summary>Ver los valores</summary>
        <div style={{ maxHeight: 180, overflowY: 'auto' }}>
          <table className="perf-tabla">
            <thead><tr><th>Segundo</th><th>{nombre}</th></tr></thead>
            <tbody>{puntos.map((q) => <tr key={q.seg}><td>{q.seg}</td><td>{q.valor}{unidad}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </>
  );
}
