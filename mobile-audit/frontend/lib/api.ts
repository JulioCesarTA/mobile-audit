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

export async function getPortability(apkId: string) {
  const res = await fetch(`${API_BASE}/portability/${apkId}`);
  return handle(res);
}

export async function getConnectivityForApk(apkId: string) {
  const res = await fetch(`${API_BASE}/connectivity/apk/${apkId}`);
  return handle(res);
}

export async function getSecurityForApk(apkId: string) {
  const res = await fetch(`${API_BASE}/security/apk/${apkId}`);
  return handle(res);
}

export async function scanUrlsSecurity(urls: string[]) {
  const res = await fetch(`${API_BASE}/security/scan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ urls }),
  });
  return handle(res);
}

export async function scanUrlsConnectivity(urls: string[]) {
  const res = await fetch(`${API_BASE}/connectivity/scan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ urls }),
  });
  return handle(res);
}

export async function getDeviceStatus() {
  const res = await fetch(`${API_BASE}/connectivity/device`);
  return handle(res);
}

export async function getMobsfStatus() {
  const res = await fetch(`${API_BASE}/mobsf/status`);
  return handle(res);
}

export async function scanMobsf(apkId: string) {
  const res = await fetch(`${API_BASE}/mobsf/scan/${apkId}`, { method: 'POST' });
  return handle(res);
}

export async function getFridaStatus() {
  const res = await fetch(`${API_BASE}/frida/status`);
  return handle(res);
}

export async function runFridaBypass(packageName: string, durationSeconds = 20) {
  const res = await fetch(`${API_BASE}/frida/ssl-bypass`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ packageName, durationSeconds }),
  });
  return handle(res);
}

export async function getFtlStatus() {
  const res = await fetch(`${API_BASE}/firebase-test-lab/status`);
  return handle(res);
}

export async function getFtlDevices() {
  const res = await fetch(`${API_BASE}/firebase-test-lab/devices`);
  return handle(res);
}

export async function runFtlTest(apkId: string, devices: { model: string; version: string }[]) {
  const res = await fetch(`${API_BASE}/firebase-test-lab/run/${apkId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ devices }),
  });
  return handle(res);
}

export async function getPerformance(apkId: string) {
  const res = await fetch(`${API_BASE}/performance/apk/${apkId}`);
  return handle(res);
}

export async function runLoadTest(apkId: string, connections = 20, duration = 10) {
  const res = await fetch(`${API_BASE}/load-test/apk/${apkId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ connections, duration }),
  });
  return handle(res);
}

export async function runFunctionalTest(apkId: string, wait = 6) {
  const res = await fetch(`${API_BASE}/functional-test/apk/${apkId}?wait=${wait}`, { method: 'POST' });
  return handle(res);
}
