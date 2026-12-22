// Dispositivo Android simulado para las pruebas unitarias: reemplaza exec, execFile y spawn de child_process.
// Cada prueba define qué responde cada comando (adb, aws, java, trace_processor_shell) con responder().
import { EventEmitter } from 'events';
import * as fs from 'fs';
import { promisify } from 'util';

type Respuesta = string | Buffer | Error | ((cmd: string) => string | Buffer);
export const reglas: { patron: RegExp; respuesta: Respuesta }[] = [];
export const comandos: string[] = [];
export const flujos: string[] = [];
export let codigoSalidaSpawn = 0;
export let salidaSpawn = '';

export function responder(patron: RegExp, respuesta: Respuesta) {
  reglas.unshift({ patron, respuesta });
}

export function spawnTermina(codigo: number, salida = '') {
  codigoSalidaSpawn = codigo;
  salidaSpawn = salida;
}

export function reiniciar() {
  reglas.length = 0;
  comandos.length = 0;
  flujos.length = 0;
  codigoSalidaSpawn = 0;
  salidaSpawn = '';
}

function resolver(cmd: string): string | Buffer {
  comandos.push(cmd);
  const r = reglas.find((x) => x.patron.test(cmd));
  if (!r) throw new Error(`comando no encontrado: ${cmd}`);
  const v = typeof r.respuesta === 'function' ? r.respuesta(cmd) : r.respuesta;
  if (v instanceof Error) throw v;
  return v;
}

function exec(cmd: string, ...resto: any[]) {
  const cb = resto.find((x) => typeof x === 'function');
  try {
    cb(null, resolver(cmd), '');
  } catch (e) {
    cb(e);
  }
}
(exec as any)[promisify.custom] = (cmd: string) =>
  new Promise((ok, mal) => {
    try {
      ok({ stdout: resolver(cmd), stderr: '' });
    } catch (e) {
      mal(e);
    }
  });

function execFile(file: string, args: string[] = [], ...resto: any[]) {
  exec([file, ...args].join(' '), ...resto);
}
(execFile as any)[promisify.custom] = (file: string, args: string[] = []) => (exec as any)[promisify.custom]([file, ...args].join(' '));

function spawn(file: string, args: string[] = []) {
  comandos.push([file, ...args].join(' '));
  const ultimo = args[args.length - 1];
  if (ultimo && ultimo.endsWith('.yaml') && fs.existsSync(ultimo)) flujos.push(fs.readFileSync(ultimo, 'utf-8'));
  const p: any = new EventEmitter();
  p.stdout = new EventEmitter();
  p.stderr = new EventEmitter();
  p.stdin = { write: () => true, end: () => undefined };
  p.kill = () => undefined;
  setImmediate(() => {
    if (salidaSpawn) p.stdout.emit('data', Buffer.from(salidaSpawn));
    p.emit('close', codigoSalidaSpawn);
  });
  return p;
}

export const childProcessFalso = { exec, execFile, spawn };
