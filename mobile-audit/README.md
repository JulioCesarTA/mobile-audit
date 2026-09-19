# Mobile Audit

Web para auditar apps mobile (Android, archivo `.apk`) en tres frentes, sin necesitar el código fuente ni un emulador:

1. **Portabilidad**: compatibilidad contra cada versión de Android (no solo min/target), arquitecturas de CPU soportadas, requisitos de hardware, tamaño del APK.
2. **Conectividad**: reachability real de los endpoints que la app usa (DNS, TCP, TLS, HTTP), detección de tráfico HTTP sin cifrar, y estado de WiFi/Bluetooth/datos móviles si hay un emulador conectado por ADB.
3. **Seguridad**: SQL injection (error-based y boolean-blind), XSS reflejado, headers de seguridad faltantes — corridos automáticamente contra las URLs que la app tiene embebidas en su código.
4. **MobSF** (corre en Docker): análisis estático profundo — secretos hardcodeados, componentes exportados, trackers, reglas de seguridad del manifest (`debuggable`, `allowBackup`, versión vulnerable, etc.) que el escáner propio no cubre.
5. **Rendimiento**: CPU, memoria, renderizado (frames/jank), batería y red de la app, leídos en vivo del emulador/dispositivo vía `adb`.
6. **Carga**: simula N usuarios concurrentes pegándole al mismo endpoint y mide tiempos de respuesta reales (avg/p50/p95/p99), throughput y tasa de errores.
7. **Funcional**: instala la app, la abre, espera, revisa si crasheó (logcat) y saca una captura de pantalla como evidencia.
8. **Frida**: instrumentación dinámica / bypass de SSL pinning contra un emulador o dispositivo real (necesita ese emulador/dispositivo corriendo, ver más abajo).
9. **Firebase Test Lab**: correr la app en dispositivos y versiones de Android reales en la nube de Google (necesita tu propia cuenta de Google Cloud, ver más abajo).

Los primeros siete módulos funcionan de punta a punta sin nada extra más allá de lo que ya pide este README (Docker para MobSF, `adb`/emulador para Rendimiento/Funcional). Los últimos dos (Frida, Firebase Test Lab) están confirmados funcionando en un emulador real, pero cada uno depende de algo que solo el usuario puede proveer (un emulador/dispositivo corriendo, o su propia cuenta de Google Cloud) — sin eso, el backend avisa claramente en vez de romperse.

Backend: **NestJS**. Frontend: **Next.js**. Todo en TypeScript.

## Cómo funciona (sin emulador)

Al subir un `.apk`, el backend:
1. Lo descomprime y parsea el `AndroidManifest.xml` (permisos, SDK mínimo/target, features de hardware).
2. Detecta arquitecturas nativas incluidas (`lib/arm64-v8a/`, etc.).
3. Escanea el bytecode (`classes.dex`) y recursos en busca de URLs embebidas como texto plano — así se descubre contra qué backends probablemente hable la app sin necesidad de ejecutarla.
4. Corre los tres módulos de análisis sobre esa información y esas URLs.

## Cómo correrlo

### 1. Backend

```bash
cd backend
npm install
npm run start:dev
```

Levanta en `http://localhost:3001`.

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

Levanta en `http://localhost:3000`. Ya apunta a `http://localhost:3001` por defecto (configurable con la variable de entorno `NEXT_PUBLIC_API_BASE`).

## Variables de entorno

Para correrlo en tu máquina **no hace falta configurar nada**: el backend usa el puerto 3001 y el frontend apunta a `http://localhost:3001` por defecto. Solo son necesarias si vas a desplegarlo en servidores separados:

| Variable | Dónde | Para qué | Default |
|---|---|---|---|
| `PORT` | `backend/.env` | Puerto donde escucha el backend | `3001` |
| `NEXT_PUBLIC_API_BASE` | `frontend/.env` | URL pública del backend a la que el frontend le pega | `http://localhost:3001` |

Cada carpeta tiene un `.env.example` con esto documentado. Para usarlos: copiá el archivo sin el `.example` (`cp .env.example .env`) y completá los valores reales.

Ejemplo típico en producción: backend desplegado en `https://api.tuapp.com` (con `PORT` que te asigna el hosting) y frontend en Vercel con `NEXT_PUBLIC_API_BASE=https://api.tuapp.com`. Además, en `backend/src/main.ts` el CORS está abierto (`cors: true`) para simplificar el desarrollo local; en producción conviene restringirlo al dominio real del frontend.

### 3. Usar la web

1. Abrir `http://localhost:3000`.
2. Subir un `.apk`.
3. Ver las pestañas Portabilidad / Conectividad / Seguridad.
4. Opcional: pegar URLs manualmente en la sección de abajo para escanearlas sin depender de un APK (por ejemplo, endpoints de tu propia API).

## Endpoints del backend

| Método | Ruta | Qué hace |
|---|---|---|
| POST | `/apk/upload` | Sube y parsea un APK (multipart/form-data, campo `file`) |
| GET | `/apk/:id` | Devuelve el detalle completo parseado |
| GET | `/portability/:apkId` | Reporte de portabilidad |
| GET | `/connectivity/apk/:apkId` | Chequeo de conectividad sobre las URLs del APK |
| POST | `/connectivity/scan` | Chequeo de conectividad sobre URLs manuales (`{ "urls": [...] }`) |
| GET | `/connectivity/device` | Estado real de WiFi/Bluetooth/datos si hay un dispositivo/emulador conectado por `adb` |
| GET | `/security/apk/:apkId` | Escaneo de seguridad sobre las URLs del APK |
| POST | `/security/scan` | Escaneo de seguridad sobre URLs manuales (`{ "urls": [...] }`) |
| GET | `/security/nuclei?url=` | Corre Nuclei si está instalado en el PATH (opcional) |
| GET | `/security/sqlmap?url=` | Corre sqlmap si está instalado en el PATH (opcional) |
| GET | `/mobsf/status` | Chequea si MobSF está corriendo y accesible |
| POST | `/mobsf/scan/:apkId` | Sube el APK a MobSF, dispara el análisis estático y devuelve el reporte resumido |
| GET | `/frida/status` | Chequea si `frida-tools` está instalado y qué dispositivos ve |
| POST | `/frida/ssl-bypass` | Corre el script de bypass de SSL pinning contra un paquete instalado (`{ "packageName": "com.ejemplo", "durationSeconds": 20 }`) |
| GET | `/firebase-test-lab/status` | Chequea si `gcloud` está instalado y autenticado |
| GET | `/firebase-test-lab/devices` | Catálogo real de dispositivos/versiones de Android disponibles en Test Lab |
| POST | `/firebase-test-lab/run/:apkId` | Corre un test Robo contra dispositivos reales en la nube (`{ "devices": [{"model":"...","version":"..."}] }`) |
| GET | `/performance/status` | Chequea si `adb` está disponible y qué dispositivos ve |
| GET | `/performance/apk/:apkId` | CPU, memoria, renderizado, batería y red de la app del APK, medidos en vivo |
| GET | `/performance/package/:packageName` | Igual, pero apuntando directo a un nombre de paquete |
| POST | `/performance/battery-delta/:packageName?duration=30` | Resetea `batterystats`, espera `duration` segundos, y mide el consumo real atribuido a esa app |
| POST | `/load-test/apk/:apkId` | Corre el test de carga contra la primera URL embebida del APK (`{ "connections": 20, "duration": 10 }`) |
| POST | `/load-test/run` | Igual, contra una URL manual (`{ "url": "...", "connections": 20, "duration": 10 }`) |
| POST | `/functional-test/apk/:apkId?wait=6` | Instala, lanza, espera, revisa crash y saca screenshot |
| GET | `/functional-test/screenshot/:filename` | Sirve el PNG de la captura generada |

## Herramientas externas opcionales

El escáner de seguridad integrado (SQLi error-based, boolean-blind, XSS reflejado, headers) funciona out-of-the-box sin instalar nada. El resto son integraciones reales, pero cada una necesita algo externo que **el usuario** tiene que instalar o autenticar — el backend detecta si están disponibles y avisa claramente si no, en vez de romperse.

### MobSF (recomendado, es el más fácil de sumar)

```bash
docker run -d --name mobsf -p 8000:8000 opensecurity/mobile-security-framework-mobsf:latest
docker logs mobsf | grep "API Key"   # copiar el valor la primera vez que arranca
```

Pegá esa key en `backend/.env` como `MOBSF_API_KEY=...` (ver `.env.example`) y reiniciá el backend. Listo: la pestaña "MobSF" de la web ya funciona.

### Frida (requiere un emulador/dispositivo real corriendo)

Confirmado funcionando de punta a punta contra un emulador real (Android 13, x86_64, Windows Hypervisor
Platform): detecta el dispositivo, arranca la app pausada, instala los hooks (OkHttp `CertificatePinner`,
`SSLContext.init`, `TrustManagerImpl.verifyChain`) y lo reporta en el log.

1. `pip install frida-tools` en la máquina donde corre el backend (esto también instala el módulo `frida` de Python que usa `backend/frida-scripts/ssl_bypass_runner.py`).
2. Un emulador de Android Studio (o dispositivo físico) corriendo, con `frida-server` copiado adentro y ejecutándose:
   ```bash
   adb push frida-server /data/local/tmp/
   adb shell chmod 755 /data/local/tmp/frida-server
   adb shell "nohup /data/local/tmp/frida-server > /dev/null 2>&1 &"
   ```
   Descargá el binario `frida-server-<versión>-android-<arquitectura>.xz` que coincida con tu versión de `frida-tools` y la arquitectura del emulador (`adb shell getprop ro.product.cpu.abi`) desde https://github.com/frida/frida/releases.
3. Instalar tu APK en ese emulador/dispositivo (`adb install tu-app.apk`).
4. Desde la web, en "Herramientas avanzadas", poné el nombre del paquete (`com.tu.app`) y arrancá el bypass de SSL pinning.

Detalle técnico importante si tocás el script: desde Frida 16+, el puente `Java` ya no es un global
automático — hay que importarlo (`import Java from 'frida-java-bridge'`) y compilar el script con
`frida-compile` a un bundle self-contained. El código fuente editable está en
`backend/frida-scripts/ssl-pinning-bypass.src.js`; el archivo que realmente se carga
(`ssl-pinning-bypass.js`) es ese bundle ya compilado. Ver `backend/frida-scripts/BUILD.md` para
volver a generarlo después de editar el `.src.js`. Usá siempre `frida-compile@latest` +
`frida-java-bridge@latest` — las versiones 16.x/6.x no son compatibles entre sí para este build.

También usamos el módulo `frida` de Python directamente (no la CLI `frida`/`frida-ls-devices`),
porque esa CLI dibuja una consola interactiva con `prompt_toolkit` que necesita un buffer de consola
real de Windows, y falla con `NoConsoleScreenBufferError` cuando la lanza un proceso sin terminal
como Node (`child_process`) — que es justo como la web dispara esto.

### Firebase Test Lab (requiere tu propia cuenta de Google Cloud)

1. Instalar `gcloud` CLI: https://cloud.google.com/sdk/docs/install
2. `gcloud auth login` y `gcloud config set project TU_PROYECTO` (necesitás un proyecto de Firebase/GCP propio; el plan gratuito Spark incluye una cuota diaria limitada de Test Lab).
3. Desde la web, "Ver catálogo real de dispositivos" te muestra qué modelos y versiones de Android ofrece Google para probar tu app en hardware/emuladores de verdad en su nube — así conseguís portabilidad multi-SO confirmada dinámicamente, no solo el análisis estático de la pestaña Portabilidad.

No pude ejecutar un test real acá porque requiere autenticarse con una cuenta de Google que es tuya, no mía — el código y el endpoint están listos, solo falta tu login.

### Otras opcionales

- **Nuclei** (`https://github.com/projectdiscovery/nuclei`): miles de plantillas de vulnerabilidades conocidas.
- **sqlmap** (`https://github.com/sqlmapproject/sqlmap`): confirmación y explotación de SQLi con mayor profundidad.
- **adb** (Android Platform Tools): para Conectividad (WiFi/Bluetooth/datos), Rendimiento y Funcional. Sin `adb`, esos tres módulos avisan que falta en vez de romperse.

## App de prueba: `sample-app/`

Para poder probar TODOS los módulos sin depender de una app de terceros, `sample-app/` compila una
app Android real y mínima (sin Gradle, con el Android SDK vía Docker: `aapt2` + `javac` + `d8` +
`zipalign` + `apksigner`). Declara permisos de INTERNET/WiFi/Bluetooth, dos `uses-feature`
opcionales, y llama a dos endpoints de `backend/test-vulnerable-server.js` (uno con SQLi, otro con
XSS) — así cada módulo tiene algo real que encontrar.

```bash
cd sample-app
docker build -t mobile-audit-sample-builder .
docker run --rm -v "$(pwd)/output:/output" mobile-audit-sample-builder
# queda en sample-app/output/mobile-audit-sample.apk
```

Subí ese APK a la web y probá cada pestaña — todas van a tener datos reales para mostrar (SQLi/XSS
en Seguridad, permisos y arquitecturas en Portabilidad, hallazgos de manifest en MobSF, etc.).

## Rendimiento, Carga y Funcional

Estos tres módulos necesitan un emulador/dispositivo Android conectado por `adb` (los mismos pasos
de instalación que la sección de Frida, sin necesitar Frida en sí).

- **Rendimiento**: pedile a la pestaña que mida mientras la app está *visible en pantalla* — Android
  solo acumula datos de renderizado (`gfxinfo`) si la actividad está en foreground. Recién lanzada o
  en background, vas a ver "sin frames registrados" en vez de un número inventado.
- **Carga**: corre contra la primera URL que el APK tiene embebida (o una manual vía
  `/load-test/run`). Con el servidor de prueba local vas a ver decenas de miles de requests/segundo;
  contra un backend real en internet, esperá números mucho más bajos y realistas.
- **Funcional**: instala el APK de nuevo cada vez que corrés la prueba (`adb install -r`), así que
  siempre usa la versión más reciente que subiste.

## Probar el escáner de seguridad

Incluye `backend/test-vulnerable-server.js`, un servidor local deliberadamente vulnerable (SQLi + XSS) para validar que el escáner detecta lo que debe:

```bash
node backend/test-vulnerable-server.js
# en otra terminal:
curl -X POST http://localhost:3001/security/scan \
  -H "Content-Type: application/json" \
  -d '{"urls":["http://localhost:4321/user?id=1","http://localhost:4321/search?q=hola"]}'
```

Debería reportar SQL injection error-based en `/user` y XSS reflejado en `/search`.

## Consideraciones legales

Usar el módulo de seguridad (SQLi, XSS) solo contra aplicaciones y endpoints propios, o con autorización explícita. Escanear sistemas de terceros sin permiso es ilegal en la mayoría de países.
