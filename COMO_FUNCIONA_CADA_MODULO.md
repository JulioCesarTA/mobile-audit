# Cómo funciona cada módulo: Rendimiento, Portabilidad, MobSF, Carga y Frida

Explicación técnica de qué hace cada uno por dentro, paso a paso, con los archivos y comandos
reales que usa. Los cinco corren dentro de `mobile-audit/backend`.

---

## 1. Rendimiento (`src/performance/performance.service.ts`)

**Qué mide:** CPU, memoria, renderizado (frames/jank), batería y red de una app, leídos en vivo
de un emulador/dispositivo Android conectado por `adb`. No son estimaciones: son los mismos
comandos `dumpsys` que usa el Android Studio Profiler por dentro.

**Cómo lo hace, paso a paso:**

1. Busca el binario `adb` probando varias rutas típicas (variable de entorno `ADB_PATH`, el
   `PATH`, o la instalación default del SDK en `%LOCALAPPDATA%\Android\Sdk\platform-tools`).
2. Corre 5 comandos `adb shell` en paralelo, uno por métrica:

   | Métrica | Comando real | Qué extrae con regex |
   |---|---|---|
   | CPU | `adb shell dumpsys cpuinfo` | Busca la línea que tiene el nombre del paquete y saca el `%` de uso |
   | Memoria | `adb shell dumpsys meminfo <paquete>` | Busca la línea `TOTAL PSS` y devuelve los KB |
   | Renderizado | `adb shell dumpsys gfxinfo <paquete> reset` → espera 3s → `adb shell dumpsys gfxinfo <paquete>` | Total de frames, % de frames "jank" (tardaron +16ms), percentiles p50/p90/p95/p99 del tiempo de frame |
   | Batería | `adb shell dumpsys battery` | Nivel de carga y si está cargando/descargando |
   | Red | `adb shell dumpsys package <paquete> \| grep userId=` para sacar el UID, después `adb shell dumpsys netstats detail` filtrado por ese UID | Bytes recibidos/enviados |

3. Devuelve todo junto en un JSON. Si algo no se puede leer (por ejemplo, la app no está en
   pantalla y por eso no hay frames), devuelve un mensaje honesto en vez de inventar un número
   (ver `note` en cada campo).

**Función extra — consumo de batería real por app** (`measureBatteryDelta`): un snapshot único de
batería no te dice cuánto gastó una app en particular. Para eso existe un modo aparte que:
`adb shell dumpsys batterystats --reset` → espera `durationSeconds` (vos usás la app mientras
tanto) → `adb shell dumpsys batterystats <paquete>` → parsea la sección "Estimated power use".

**Limitación real que encontramos probándolo:** el renderizado solo se puede medir si la app está
*visible en pantalla* (no recién lanzada, no en background) — Android no acumula datos de
`gfxinfo` si no hay nada dibujándose. Por eso a veces vas a ver "sin frames registrados todavía".

**Endpoints:**
- `GET /performance/status` → si hay `adb` y qué dispositivos ve
- `GET /performance/apk/:apkId` → mide usando el package name sacado del APK subido
- `GET /performance/package/:packageName` → apunta directo a un paquete
- `POST /performance/battery-delta/:packageName?duration=30`

---

## 2. Portabilidad (`src/portability/portability.service.ts`)

**Qué mide:** compatibilidad del APK contra cada versión de Android, arquitecturas de CPU
soportadas, requisitos de hardware y tamaño del archivo. **No necesita ningún dispositivo ni
emulador** — es 100% análisis estático sobre el archivo APK.

**Cómo lo hace, paso a paso:**

1. Cuando subís el APK (`POST /apk/upload`), `apk.service.ts` ya lo descomprimió y parseó el
   `AndroidManifest.xml` con la librería `app-info-parser`, sacando `minSdkVersion`,
   `targetSdkVersion`, permisos y `uses-feature`.
2. `portability.service.ts` toma esos datos y arma una **matriz completa contra las 15 versiones
   de Android conocidas** (API 21 a 35). Para cada una calcula:
   - `installable`: `api >= minSdkVersion` (así decide Android si te deja instalar)
   - `testedByTargetSdk`: `api <= targetSdkVersion` (si el desarrollador la probó contra esa
     versión, o si corre en "modo compatibilidad" sin haber sido validada ahí)
   - Una nota cualitativa de qué tan vigente está esa versión hoy (por antigüedad, ya que Google
     dejó de publicar el dashboard oficial de distribución)
3. Arma otra matriz para arquitecturas de CPU (`armeabi-v7a`, `arm64-v8a`, `x86`, `x86_64`)
   mirando qué carpetas `lib/<arch>/` trae el APK. Si no trae ninguna, la app es 100%
   Java/Kotlin/Dart y corre en cualquier arquitectura sin recompilar.
4. Revisa los `<uses-feature>` del manifest: si alguno de hardware (bluetooth, wifi, cámara,
   etc.) está marcado `required="true"`, lo marca como riesgo de portabilidad porque esos
   dispositivos sin ese hardware ni siquiera van a poder instalar la app.
5. Con todos los hallazgos, calcula un puntaje: `100 - (riesgos × 25) - (advertencias × 10)`.

**Endpoint:** `GET /portability/:apkId`

---

## 3. MobSF (`src/mobsf/mobsf.service.ts`)

**Qué hace:** análisis estático profundo (secretos hardcodeados, componentes exportados,
trackers, reglas de seguridad del manifest) usando [MobSF](https://github.com/MobSF/Mobile-Security-Framework-MobSF),
una herramienta open source completa que corre aparte, en Docker.

**Cómo lo hace, paso a paso:**

1. **Vos** levantás MobSF una sola vez con Docker:
   ```
   docker run -d --name mobsf -p 8000:8000 opensecurity/mobile-security-framework-mobsf
   ```
   MobSF imprime una API Key en sus logs la primera vez que arranca (`docker logs mobsf | grep "API Key"`),
   que va en `backend/.env` como `MOBSF_API_KEY`.
2. Cuando pedís analizar un APK (`POST /mobsf/scan/:apkId`), el backend:
   - Busca el archivo del APK que ya tenías subido a Mobile Audit, en `apkStore` (`apk-store.ts`).
   - Se lo manda a MobSF por su propia API REST, en tres pasos HTTP:
     1. `POST http://localhost:8000/api/v1/upload` (multipart, el archivo) → devuelve un `hash`
     2. `POST http://localhost:8000/api/v1/scan` con ese `hash` → dispara el análisis (MobSF
        descompila el APK internamente, esto puede tardar 1-2 minutos)
     3. `POST http://localhost:8000/api/v1/report_json` con el mismo `hash` → devuelve el reporte
        completo en JSON (puede pesar varios MB)
3. El backend toma ese JSON gigante y lo resume a lo que importa: puntaje de seguridad,
   permisos peligrosos, trackers, hallazgos del manifest (`debuggable`, `allowBackup`,
   `usesCleartextTraffic`, versión vulnerable), y secretos hardcodeados encontrados.

**Limitación real que encontramos probándolo:** el analizador de secretos de MobSF mira el código
Java descompilado y binarios nativos — en una app Flutter, el código Dart real vive en otro lugar
(`kernel_blob.bin` en un build debug), así que MobSF no encuentra secretos que sí están ahí, y en
cambio reporta cientos de falsos positivos sacados de tablas hexadecimales de las librerías
nativas del motor de Flutter (Skia/Vulkan).

**Endpoints:** `GET /mobsf/status`, `POST /mobsf/scan/:apkId`

---

## 4. Test de carga (`src/load-test/load-test.service.ts`)

**Qué hace:** simula muchos usuarios pegándole al mismo endpoint al mismo tiempo y mide tiempos
de respuesta reales, throughput y tasa de errores — para saber si el backend de la app aguanta
uso concurrente.

**Cómo lo hace, paso a paso:**

1. Usa [`autocannon`](https://github.com/mcollina/autocannon), una librería open source de
   benchmarking HTTP (el mismo motor que usa el propio framework Fastify para sus benchmarks).
2. Vos le pasás una URL (manualmente, o automáticamente la primera URL que el APK tiene
   embebida) más dos parámetros: `connections` (usuarios simultáneos simulados, default 20) y
   `duration` (segundos que dura el test, default 10).
3. `autocannon` abre esas N conexiones en paralelo y les hace pegarle al endpoint sin parar
   durante todo el tiempo configurado, midiendo cada respuesta individual.
4. Al terminar, devuelve estadísticas reales: total de requests completados, requests/segundo,
   latencia (promedio, p50, p95, p99), throughput en bytes/segundo, y cuántos terminaron en
   error/timeout/status no-2xx.
5. El backend arma una recomendación automática: si más del 10% de los requests fallaron, avisa
   que el backend no aguanta esa carga; si la latencia p99 supera 2 segundos, avisa que hay
   usuarios sufriendo demoras notables.

**Endpoints:**
- `POST /load-test/run` con `{ "url": "...", "connections": 20, "duration": 10 }`
- `POST /load-test/apk/:apkId` (usa la primera URL embebida del APK)

---

## 5. Frida (`src/frida/frida.service.ts` + `frida-scripts/`)

**Qué hace:** instrumentación dinámica sobre una app corriendo de verdad — puntualmente, bypass
de certificate/SSL pinning, para poder interceptar su tráfico HTTPS con herramientas como
mitmproxy/Burp aunque la app intente bloquearlo.

**Cómo lo hace, paso a paso (esta es la parte con más piezas):**

1. **Requisito:** un emulador o dispositivo Android corriendo, con `frida-server` (el binario
   que corre *dentro* del dispositivo) copiado y ejecutándose:
   ```
   adb push frida-server /data/local/tmp/
   adb shell chmod 755 /data/local/tmp/frida-server
   adb shell "nohup /data/local/tmp/frida-server &"
   ```
2. El backend **no usa la CLI de `frida`** (el comando `frida` que instala `pip install
   frida-tools`). La probamos y falla con `NoConsoleScreenBufferError` cuando la lanza un proceso
   sin terminal como Node — porque esa CLI dibuja una consola interactiva con `prompt_toolkit`
   que necesita un buffer de consola real de Windows.
3. En cambio, usa el **módulo Python `frida` directamente**, con un script propio
   (`frida-scripts/ssl_bypass_runner.py`) que:
   - Se conecta al dispositivo (`frida.get_usb_device()`)
   - Arranca la app **pausada** (`device.spawn([package_name])`) — así el script se inyecta antes
     de que la app termine de inicializar
   - Le carga el script de bypass (`session.create_script(...)`)
   - Recién ahí la deja correr (`device.resume(pid)`)
   - Espera `durationSeconds` (mientras tanto, vos usás la app a mano) y termina
4. El script de bypass en sí (`ssl-pinning-bypass.js`) hookea tres puntos donde Android valida
   certificados TLS, reemplazándolos por versiones que confían en cualquier certificado:
   - `SSLContext.init()` — le inyecta un `TrustManager` que acepta todo
   - `okhttp3.CertificatePinner.check()` — la librería HTTP más común en apps Android, la
     neutraliza directamente
   - `TrustManagerImpl.verifyChain()` — la validación interna de Android, usada por
     `HttpsURLConnection`
5. **Detalle importante que se resolvió en el camino:** desde Frida 16+, el objeto `Java` (el
   puente para llamar a clases Android) ya no es un global automático del script — hay que
   importarlo (`import Java from 'frida-java-bridge'`) y **compilar** el script con
   `frida-compile` a un único archivo autocontenido. Por eso en `frida-scripts/` hay dos archivos:
   `ssl-pinning-bypass.src.js` (el código fuente editable) y `ssl-pinning-bypass.js` (el bundle ya
   compilado, que es el que realmente se carga). El paso a paso para recompilarlo después de
   editar el `.src.js` está en `mobile-audit/backend/frida-scripts/BUILD.md`.

**Limitación real que encontramos:** este script hookea clases **Java** de Android. Una app
Flutter no las usa para su tráfico de red — Dart tiene su propio `HttpClient` con TLS resuelto
por BoringSSL nativo, sin pasar por `javax.net.ssl`. Contra una app Flutter, este mismo script no
intercepta nada; haría falta un script distinto que hookee funciones de BoringSSL a nivel nativo.

**Endpoints:**
- `GET /frida/status` → si hay Python+`frida` y qué dispositivos ve
- `POST /frida/ssl-bypass` con `{ "packageName": "com.tu.app", "durationSeconds": 20 }`
