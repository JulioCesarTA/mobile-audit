# Mobile Audit

Web para auditar apps mobile (Android, archivo `.apk`) con tres herramientas open source reales,
cada una resolviendo un aspecto distinto:

1. **Portabilidad → Firebase Test Lab**: instala y corre la app de verdad en dispositivos y
   versiones de Android reales en la nube de Google, y reporta si efectivamente arrancó en cada
   combinación. Necesita tu propia cuenta de Google Cloud.
2. **Rendimiento → Perfetto**: graba una traza de sistema mientras la app corre en el
   emulador/dispositivo conectado, y mide CPU, memoria y renderizado (frames/jank) consultando
   la traza con SQL. Es el mismo motor de tracing que usa el Profiler de Android Studio.
3. **Funcionalidad → Maestro**: instala la app y corre un flujo de UI real (tocar botones,
   escribir texto, verificar que algo aparezca en pantalla) definido en YAML, revisa si crasheó
   y saca una captura de pantalla como evidencia.

Backend: **NestJS**. Frontend: **Next.js**. Todo en TypeScript.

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

### 3. Usar la web

1. Abrir `http://localhost:3000`.
2. Subir un `.apk`.
3. Elegir la pestaña (Portabilidad / Rendimiento / Funcional) y correr la prueba.

Cada pestaña muestra primero el estado real de su herramienta (instalada/no instalada,
autenticada/no autenticada) — si algo falta, la web te dice exactamente qué instalar en vez de
fallar en silencio.

## Variables de entorno

No hace falta configurar nada para correrlo en tu máquina: el backend usa el puerto 3001 y el
frontend apunta a `http://localhost:3001` por defecto.

| Variable | Dónde | Para qué | Default |
|---|---|---|---|
| `PORT` | `backend/.env` | Puerto donde escucha el backend | `3001` |
| `NEXT_PUBLIC_API_BASE` | `frontend/.env` | URL pública del backend a la que el frontend le pega | `http://localhost:3001` |

## Endpoints del backend

| Método | Ruta | Qué hace |
|---|---|---|
| POST | `/apk/upload` | Sube y parsea un APK (multipart/form-data, campo `file`) |
| GET | `/apk/:id` | Devuelve el detalle completo parseado |
| GET | `/portability/status` | Chequea si `gcloud` está instalado, autenticado y con proyecto configurado |
| GET | `/portability/devices` | Catálogo real de dispositivos/versiones de Android disponibles en Firebase Test Lab |
| POST | `/portability/apk/:apkId` | Corre la app en Firebase Test Lab (`{ "devices": [{"model":"...","version":"..."}] }`, opcional — si no se manda, elige un spread automático de versiones) |
| GET | `/performance/status` | Chequea si `adb` y `trace_processor_shell` están disponibles |
| GET | `/performance/apk/:apkId?duration=10` | Graba una traza con Perfetto y devuelve CPU/memoria/frames |
| GET | `/performance/package/:packageName?duration=10` | Igual, apuntando directo a un nombre de paquete |
| GET | `/functional-test/status` | Chequea si Maestro y `adb` están disponibles |
| POST | `/functional-test/apk/:apkId` | Instala, corre el flujo de Maestro (`{ "flowYaml": "..." }`, opcional), revisa crash y saca screenshot |
| GET | `/functional-test/screenshot/:filename` | Sirve el PNG de la captura generada |

## Instalar las tres herramientas

Cada una necesita algo que **el usuario** tiene que instalar/autenticar — el backend detecta si
están disponibles y avisa claramente si no, en vez de romperse.

### Firebase Test Lab (requiere tu propia cuenta de Google Cloud)

```bash
gcloud auth login
gcloud config set project TU_PROYECTO
```

Necesitás un proyecto de Firebase/GCP propio (el plan gratuito Spark alcanza, con cuota diaria
limitada). Sin esto, `/portability/status` avisa qué falta en vez de fallar.

### Perfetto (`trace_processor_shell`)

Binario oficial de Google, no se versiona en git (pesa ~14MB, es específico por sistema
operativo). Instrucciones exactas en `backend/tools/perfetto/README.md`. Resumen para Windows:

```bash
curl -L -o backend/tools/perfetto/trace_processor_shell.exe https://commondatastorage.googleapis.com/perfetto-luci-artifacts/v58.2/windows-amd64/trace_processor_shell.exe
```

También necesita `adb` (Android Platform Tools) y un emulador/dispositivo conectado.

**Detalle técnico si tocás este módulo:** la API HTTP de `trace_processor_shell` (`-D
--http-port`) devuelve `application/x-protobuf`, no JSON — algo que solo se descubre probándola
con curl. Por eso el backend usa en cambio el subcomando `query` (`tp query trace.pb "SELECT..."`),
que imprime CSV plano por stdout. Ojo también con `exec` de Node en Windows: corre todo a través
de `cmd.exe`, que corrompe SQL multilínea con comillas embebidas — hay que usar `execFile` pasando
la query como un argumento de array, no como un string armado a mano.

### Maestro

No se versiona en git (pesa ~300MB). Instrucciones exactas en `backend/tools/maestro/README.md`:

```bash
curl -L -o maestro.zip https://github.com/mobile-dev-inc/Maestro/releases/latest/download/maestro.zip
unzip maestro.zip -d backend/tools/maestro
```

Necesita Java 17+ (podés usar el que trae Android Studio en
`C:\Program Files\Android\Android Studio\jbr`).

**Detalle técnico si tocás este módulo:** en Windows, `child_process.spawn()` no puede ejecutar
`maestro.bat` directo (falla con `spawn EINVAL`), y ni `shell: true` ni `cmd.exe /c` lo resuelven
bien cuando la ruta del proyecto tiene espacios — `cmd.exe` corta el comando ahí sin importar cómo
se citen los argumentos. La solución real es no usar el `.bat` en absoluto: se invoca `java.exe`
directo con el mismo classpath que arma el `.bat` por dentro (`-classpath tools/maestro/lib/*
maestro.cli.AppKt test flow.yaml`), evitando `cmd.exe` por completo.

## App de prueba: `sample-app/`

Para poder probar los tres módulos sin depender de una app de terceros, `sample-app/` compila una
app Android real y mínima (sin Gradle, con el Android SDK vía Docker: `aapt2` + `javac` + `d8` +
`zipalign` + `apksigner`).

```bash
cd sample-app
docker build -t mobile-audit-sample-builder .
docker run --rm -v "$(pwd)/output:/output" mobile-audit-sample-builder
# queda en sample-app/output/mobile-audit-sample.apk
```

También hay una segunda app de prueba en Dart/Flutter en `dart-sample-app-source/` (ver su propio
README para reconstruirla).

## Consideraciones legales

Correr pruebas de funcionalidad/rendimiento/portabilidad solo contra aplicaciones propias o con
autorización explícita del dueño de la app.
