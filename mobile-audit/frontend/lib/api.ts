export const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:3001';

async function handle(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || `Error ${res.status}`);
  }
  return data;
}

export async function uploadApk(file: File) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API_BASE}/apk/upload`, { method: 'POST', body: form });
  return handle(res);
}

// --- Portabilidad (Firebase Test Lab) ---

export async function getPortabilityStatus() {
  const res = await fetch(`${API_BASE}/portability/status`);
  return handle(res);
}

export async function getPortabilityDevices() {
  const res = await fetch(`${API_BASE}/portability/devices`);
  return handle(res);
}

export async function runPortabilityTest(apkId: string, devices?: { model: string; version: string }[]) {
  const res = await fetch(`${API_BASE}/portability/apk/${apkId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ devices }),
  });
  return handle(res);
}

export async function getPortabilityStatic(apkId: string) {
  const res = await fetch(`${API_BASE}/portability/apk/${apkId}/static`);
  return handle(res);
}

// --- Rendimiento (Perfetto) ---

export async function getPerformanceStatus() {
  const res = await fetch(`${API_BASE}/performance/status`);
  return handle(res);
}

export async function runPerformanceTest(apkId: string, durationSeconds = 10) {
  const res = await fetch(`${API_BASE}/performance/apk/${apkId}?duration=${durationSeconds}`);
  return handle(res);
}

// --- Funcional (Maestro) ---

export async function getFunctionalStatus() {
  const res = await fetch(`${API_BASE}/functional-test/status`);
  return handle(res);
}

export async function runFunctionalTest(apkId: string, flowYaml?: string) {
  const res = await fetch(`${API_BASE}/functional-test/apk/${apkId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ flowYaml }),
  });
  return handle(res);
}

export async function startRecording(apkId: string) {
  const res = await fetch(`${API_BASE}/functional-test/apk/${apkId}/record`, { method: 'POST' });
  return handle(res);
}

export async function getRecording(recordingId: string) {
  const res = await fetch(`${API_BASE}/functional-test/record/${recordingId}`);
  return handle(res);
}

export async function stopRecording(recordingId: string) {
  const res = await fetch(`${API_BASE}/functional-test/record/${recordingId}/stop`, { method: 'POST' });
  return handle(res);
}

// --- AWS Device Farm (4 dispositivos reales) ---

export async function getDeviceFarmStatus() {
  const res = await fetch(`${API_BASE}/device-farm/status`);
  return handle(res);
}

export async function runDeviceFarm(apkId: string, flowYaml: string) {
  const res = await fetch(`${API_BASE}/device-farm/apk/${apkId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ flowYaml }),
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
