export const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:3001';

// Con la sesión iniciada, las pruebas se guardan en el historial del usuario (para los reportes).
function jsonConSesion(): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = typeof window !== 'undefined' ? localStorage.getItem('mobile-audit-token') : null;
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

async function handle(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || `Error ${res.status}`);
  }
  return data;
}

// --- Auth ---

export async function login(email: string, password: string) {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return handle(res);
}

export async function register(email: string, password: string) {
  const res = await fetch(`${API_BASE}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return handle(res);
}

export async function uploadApk(file: File) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API_BASE}/apk/upload`, { method: 'POST', body: form });
  return handle(res);
}

// --- Funcional (Maestro) + rendimiento tied al mismo flujo ---

export async function getFunctionalStatus() {
  const res = await fetch(`${API_BASE}/functional-test/status`);
  return handle(res);
}

export async function runFunctionalTest(apkId: string, flowYaml?: string) {
  const res = await fetch(`${API_BASE}/functional-test/apk/${apkId}`, {
    method: 'POST',
    headers: jsonConSesion(),
    body: JSON.stringify({ flowYaml }),
  });
  return handle(res);
}

// --- Portabilidad en tus dispositivos USB ---

export async function getConnectedDevices() {
  const res = await fetch(`${API_BASE}/functional-test/devices`);
  return handle(res);
}

export async function runMultiDevice(apkId: string, flowYaml?: string) {
  const res = await fetch(`${API_BASE}/functional-test/apk/${apkId}/multi`, {
    method: 'POST',
    headers: jsonConSesion(),
    body: JSON.stringify({ flowYaml }),
  });
  return handle(res);
}

// --- Portabilidad en 3 dispositivos reales (AWS Device Farm) ---

export async function getDeviceFarmStatus() {
  const res = await fetch(`${API_BASE}/device-farm/status`);
  return handle(res);
}

export async function getDeviceFarmDevices() {
  const res = await fetch(`${API_BASE}/device-farm/devices`);
  return handle(res);
}

export async function runDeviceFarm(apkId: string, flowYaml: string, deviceArns?: string[]) {
  const res = await fetch(`${API_BASE}/device-farm/apk/${apkId}`, {
    method: 'POST',
    headers: jsonConSesion(),
    body: JSON.stringify({ flowYaml, deviceArns }),
  });
  return handle(res);
}

export async function getDeviceFarmRun(runArn: string) {
  const res = await fetch(`${API_BASE}/device-farm/run/${encodeURIComponent(runArn)}`);
  return handle(res);
}

export async function getDeviceFarmRunDevices(runArn: string) {
  const res = await fetch(`${API_BASE}/device-farm/run/${encodeURIComponent(runArn)}/devices`);
  return handle(res);
}

// --- Análisis Estático de Seguridad (MobSF) ---

export async function getMobSfStatus() {
  const res = await fetch(`${API_BASE}/mobsf/status`);
  return handle(res);
}

export async function runMobSfScan(apkId: string) {
  const res = await fetch(`${API_BASE}/mobsf/scan/${apkId}`, {
    method: 'POST',
  });
  return handle(res);
}

export async function getMobSfReport(apkId: string) {
  const res = await fetch(`${API_BASE}/mobsf/report/${apkId}`);
  return handle(res);
}

export function getMobSfPdfUrl(apkId: string) {
  return `${API_BASE}/mobsf/report/${apkId}/pdf`;
}

export function getMobSfJsonUrl(apkId: string) {
  return `${API_BASE}/mobsf/report/${apkId}/json`;
}

export function getMobSfMarkdownUrl(apkId: string) {
  return `${API_BASE}/mobsf/report/${apkId}/markdown`;
}

