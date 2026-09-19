# Guía: Web de Análisis de Portabilidad, Conectividad y Seguridad

> Nota de alcance: esta guía es para uso en **entornos propios o con autorización explícita** (laboratorios, dispositivos propios, redes propias, o pentesting contratado). Escanear redes/dispositivos de terceros sin permiso es ilegal en la mayoría de países.

## 1. Qué vas a construir

Una aplicación web (frontend + backend) con tres módulos:

1. **Portabilidad**: analizar si una app/sitio funciona bien en distintos dispositivos, navegadores, resoluciones y sistemas operativos.
2. **Conectividad**: escanear y diagnosticar redes WiFi y dispositivos Bluetooth cercanos.
3. **Seguridad**: detectar vulnerabilidades web (SQL injection, XSS, CSRF, etc.) tipo OWASP.

El punto clave: **Bluetooth y WiFi no se pueden escanear desde el navegador directamente** (salvo excepciones limitadas). Necesitás un backend/agente local que tenga acceso al hardware, y la web solo muestra los resultados.

---

## 2. Arquitectura recomendada

```
[ Frontend web (React/Next.js) ]
            │  REST / WebSocket
            ▼
[ Backend API (Node.js o Python/FastAPI) ]
            │
   ┌────────┼─────────────┐
   ▼        ▼             ▼
[Módulo   [Módulo       [Módulo
Seguridad] Conectividad] Portabilidad]
   │        │             │
OWASP ZAP  nmap/bleak    BrowserStack API /
sqlmap     scapy         Playwright
```

- **Frontend**: React, Vue o Next.js. Se conecta al backend vía API REST o WebSocket (para resultados en tiempo real, ej. progreso de un escaneo).
- **Backend**: Python (FastAPI) es ideal porque casi todas las librerías de seguridad y redes son Python. Alternativa: Node.js con `express`.
- **Agente local**: si el usuario va a escanear WiFi/Bluetooth de su propia máquina, el backend debe correr **localmente** (no en un servidor cloud), porque necesita acceso a las interfaces de red y Bluetooth del equipo.

---

## 3. Módulo de Seguridad (SQLi, XSS, CSRF, etc.)

### Opciones de herramientas open source ya hechas (las integrás, no reinventás la rueda)

| Herramienta | Qué hace | Cómo integrarla |
|---|---|---|
| **OWASP ZAP** | Escáner de vulnerabilidades web completo (SQLi, XSS, headers inseguros, etc.) | Tiene una API REST (`zap-api-python` / `zaproxy`). Corrés ZAP en modo daemon y tu backend le manda requests. |
| **sqlmap** | Detección y explotación de SQL injection | Se ejecuta por CLI; tu backend lo llama con `subprocess` y parsea el output (o usás `sqlmap --api` que expone una API REST). |
| **Nikto** | Escáner de vulnerabilidades en servidores web | CLI, se invoca igual que sqlmap. |
| **Nuclei** (ProjectDiscovery) | Escáner basado en plantillas YAML para miles de vulnerabilidades conocidas | Muy rápido, tiene modo JSON output fácil de parsear. |
| **testssl.sh** | Analiza configuración TLS/SSL | CLI, output parseable. |
| **w3af** | Framework de pentesting web en Python | Se puede importar como librería Python directamente. |

### Recomendación práctica
- Empezá con **OWASP ZAP en modo API** (`zap-api-python`) + **Nuclei** (rápido y con muchísimas plantillas de la comunidad). Con eso cubrís SQLi, XSS, CSRF, headers de seguridad, certificados, etc.
- Tu backend expone un endpoint tipo `POST /scan/security` con la URL objetivo, lanza ZAP/Nuclei en background (usando una cola como `Celery` o `RQ` para no bloquear), y guarda resultados en una base de datos (SQLite/Postgres) para mostrarlos en el frontend.

### Ejemplo de flujo (Python + FastAPI)
```python
from fastapi import FastAPI, BackgroundTasks
from zapv2 import ZAPv2

app = FastAPI()
zap = ZAPv2(apikey="TU_API_KEY", proxies={'http': 'http://127.0.0.1:8080'})

def run_scan(target_url: str):
    zap.urlopen(target_url)
    zap.spider.scan(target_url)
    zap.ascan.scan(target_url)  # active scan: incluye pruebas de SQLi, XSS, etc.
    # luego: zap.core.alerts() para obtener resultados

@app.post("/scan/security")
async def scan_security(target_url: str, background_tasks: BackgroundTasks):
    background_tasks.add_task(run_scan, target_url)
    return {"status": "scan started"}
```

---

## 4. Módulo de Conectividad (WiFi y Bluetooth)

### WiFi
| Herramienta/Librería | Uso |
|---|---|
| **scapy** (Python) | Sniffing y análisis de paquetes de red, incluye soporte para tramas 802.11 (WiFi) en modo monitor. |
| **nmcli** / **iwlist** (Linux) | Listar redes WiFi disponibles, señal, seguridad (WPA2/WPA3/abierta). |
| **netsh wlan** (Windows) | Equivalente en Windows para listar redes y su configuración. |
| **speedtest-cli** | Medir velocidad de conexión (útil para "conectividad"). |
| **nmap** | Escaneo de dispositivos en la red local (qué hosts están conectados, puertos abiertos). |

Tu backend ejecuta estos comandos vía `subprocess` (según el SO detectado) y devuelve JSON parseado al frontend.

### Bluetooth
| Herramienta/Librería | Uso |
|---|---|
| **bleak** (Python) | Librería multiplataforma (Windows/Linux/Mac) para escanear y conectar dispositivos BLE (Bluetooth Low Energy). Es la opción más simple hoy en día. |
| **PyBluez** | Bluetooth clásico (no BLE), más limitado en soporte de plataformas actuales. |
| **bluetoothctl** (Linux CLI) | Alternativa por línea de comandos si preferís no usar librería. |

### Ejemplo con `bleak` (escaneo BLE)
```python
import asyncio
from bleak import BleakScanner

async def scan_bluetooth():
    devices = await BleakScanner.discover(timeout=5.0)
    return [{"name": d.name, "address": d.address, "rssi": d.rssi} for d in devices]

@app.get("/scan/bluetooth")
async def bluetooth_endpoint():
    return await scan_bluetooth()
```

### Ejemplo de escaneo WiFi (Windows, vía netsh)
```python
import subprocess

@app.get("/scan/wifi")
def scan_wifi():
    result = subprocess.run(
        ["netsh", "wlan", "show", "networks", "mode=Bssid"],
        capture_output=True, text=True
    )
    return {"raw": result.stdout}  # después lo parseás a JSON estructurado
```

> Importante: escanear WiFi en modo "monitor" para ver tráfico ajeno (no solo listar redes) requiere hardware compatible y permisos de administrador/root, y en muchos países capturar tráfico de terceros sin consentimiento es ilegal. Para tu caso de uso (auditar tu propia red), listar redes y dispositivos conectados alcanza y es legal.

---

## 5. Módulo de Portabilidad (compatibilidad multi-dispositivo/navegador)

| Herramienta | Uso |
|---|---|
| **Playwright** (Microsoft, open source) | Automatiza pruebas en Chromium, Firefox y WebKit, simulando distintos dispositivos (viewport, user-agent, touch). Ideal para capturar screenshots y detectar errores de renderizado. |
| **Lighthouse** (Google) | Audita rendimiento, accesibilidad, SEO y compatibilidad de una página. Tiene API programática (`lighthouse` npm package). |
| **BrowserStack / Sauce Labs** | Si necesitás probar en dispositivos y navegadores *reales* (no simulados). Tienen tiers gratuitos limitados, no son 100% open source pero se integran fácil vía API. |
| **Can I Use API** | Para chequear compatibilidad de features CSS/JS específicas según navegador. |

### Ejemplo con Playwright (capturar cómo se ve un sitio en distintos dispositivos)
```python
from playwright.sync_api import sync_playwright

def test_portability(url: str):
    resultados = []
    with sync_playwright() as p:
        for device_name in ["iPhone 13", "Pixel 5", "Desktop Chrome"]:
            device = p.devices[device_name]
            browser = p.chromium.launch()
            page = browser.new_page(**device)
            page.goto(url)
            screenshot_path = f"screenshots/{device_name}.png"
            page.screenshot(path=screenshot_path)
            resultados.append({"device": device_name, "screenshot": screenshot_path})
            browser.close()
    return resultados
```

---

## 6. Stack completo sugerido

- **Frontend**: React + TailwindCSS (dashboard con pestañas: Seguridad / Conectividad / Portabilidad)
- **Backend**: Python + FastAPI (facilita integrar todas las librerías anteriores, que son mayormente Python)
- **Cola de tareas**: Celery + Redis (los escaneos tardan, no podés bloquear el request HTTP)
- **Base de datos**: PostgreSQL o SQLite para guardar historial de escaneos
- **Comunicación en tiempo real**: WebSockets (mostrar progreso del escaneo en vivo)
- **Contenedores**: Docker para empaquetar ZAP, Nuclei, etc. junto con tu app

---

## 7. Estructura de carpetas sugerida

```
mi-app/
├── backend/
│   ├── main.py                 # FastAPI app
│   ├── modules/
│   │   ├── security.py         # integración ZAP, sqlmap, nuclei
│   │   ├── connectivity.py     # wifi + bluetooth (scapy, bleak)
│   │   └── portability.py      # playwright, lighthouse
│   ├── workers/
│   │   └── celery_tasks.py
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── pages/
│   │   │   ├── Security.jsx
│   │   │   ├── Connectivity.jsx
│   │   │   └── Portability.jsx
│   │   └── components/
│   └── package.json
└── docker-compose.yml
```

---

## 8. Requirements.txt inicial (backend Python)

```
fastapi
uvicorn
python-zap-api
bleak
scapy
playwright
celery
redis
sqlalchemy
requests
```

Instalar herramientas externas por separado (no son pip packages):
- OWASP ZAP: descargar de https://www.zaproxy.org/download/
- Nuclei: https://github.com/projectdiscovery/nuclei
- sqlmap: https://github.com/sqlmapproject/sqlmap
- nmap: https://nmap.org/download.html

---

## 9. Orden de implementación sugerido (pasos)

1. Armar el esqueleto: FastAPI + React comunicándose (endpoint de prueba).
2. Implementar módulo de Portabilidad con Playwright (es el más simple, no requiere hardware especial).
3. Implementar módulo de Conectividad WiFi (listar redes con `netsh`/`nmcli`) — funciona en cualquier máquina sin instalar nada extra.
4. Implementar módulo Bluetooth con `bleak` (requiere adaptador Bluetooth en la máquina).
5. Implementar módulo de Seguridad integrando Nuclei primero (más simple que ZAP de configurar), luego sumar ZAP y sqlmap para escaneo activo.
6. Agregar cola de tareas (Celery) para que los escaneos largos no bloqueen la UI.
7. Agregar dashboard con historial y comparación de resultados.

---

## 10. Consideraciones legales y éticas

- Solo escaneá/atacá sistemas propios o con autorización escrita explícita.
- Las funciones de "seguridad ofensiva" (sqlmap, ZAP en modo activo) pueden generar tráfico que tumbe servicios mal configurados: usalas primero contra entornos de prueba (ej. **DVWA** - Damn Vulnerable Web Application, o **OWASP Juice Shop**, ambos diseñados para practicar).
- Considerá agregar un checkbox de "confirmo que tengo autorización para escanear este objetivo" antes de lanzar cualquier escaneo activo, como buena práctica y protección legal para vos como desarrollador.

---

## 11. Recursos para practicar / probar tu propia app

- **OWASP Juice Shop**: app intencionalmente vulnerable para probar tu módulo de seguridad. https://github.com/juice-shop/juice-shop
- **DVWA**: similar, enfocado en SQLi/XSS clásicos. https://github.com/digininja/DVWA
- **WebGoat**: otra app vulnerable de OWASP para practicar. https://github.com/WebGoat/WebGoat
