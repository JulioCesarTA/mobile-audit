# E-commerce: qué de lo que ya tenés cubre Funcionalidad y Rendimiento

Mapeo directo entre los dos aspectos que pediste y los módulos que ya están construidos y
funcionando en `mobile-audit/backend`. No hay nada nuevo que construir: es cuestión de apuntar lo
que ya existe a los flujos típicos de una app de e-commerce.

---

## 1. Funcionalidad

**Qué significa "funcionalidad" en un e-commerce:** que la app arranque sin crashear, y que los
flujos que generan plata (login, búsqueda, carrito, checkout) efectivamente respondan lo que
tienen que responder.

### Lo que ya tenés: `src/functional-test/functional-test.service.ts`

Hace esto, en este orden, contra un emulador/dispositivo real:

1. Instala el APK (`adb install -r`)
2. Lo lanza (`adb shell monkey -p <paquete> -c android.intent.category.LAUNCHER 1`)
3. Espera unos segundos y revisa si el proceso sigue vivo (`adb shell pidof`)
4. Revisa el log de crashes (`adb logcat -d -b crash`) buscando `FATAL EXCEPTION`
5. Saca una captura de pantalla como evidencia

**Endpoint:** `POST /functional-test/apk/:apkId?wait=6`

**Cómo aplicarlo a e-commerce:** hoy este test confirma "la app arranca sin explotar". Para
e-commerce, el chequeo que más importa es que no crashee específicamente durante el flujo de
compra, no solo al abrir. Se puede extender fácil: en vez de solo lanzar la app y esperar,
automatizar con Appium (o con `adb shell input tap`) los toques que llevan a un usuario desde
"abrir app" → "buscar un producto" → "agregarlo al carrito" → "ir a pagar", y correr el mismo
chequeo de crash-log al final de esa secuencia. La lógica de detección de crash ya está hecha, lo
que falta es la secuencia de taps específica de tu app.

### Lo que ya tenés: `src/security/security.service.ts` (como señal de funcionalidad, no solo de seguridad)

Cuando escaneás un endpoint, además de buscar SQLi/XSS, el escáner ya registra el `status` HTTP de
la respuesta base (`baseRes.status` en `scanUrl`). Eso es gratis como señal funcional: si tu
endpoint de búsqueda o de login devuelve un 500 en vez de un 200, ya te enterás corriendo el mismo
escaneo de seguridad que ya tenés.

**Endpoint:** `POST /security/scan` con las URLs de búsqueda, login, carrito, checkout.

### Lo que ya tenés: `src/connectivity/connectivity.service.ts`

Confirma si cada endpoint es alcanzable (`reachable: true/false`) y cuánto tarda en responder
(DNS/TCP/HTTP). Para e-commerce, correr esto contra `/login`, `/cart`, `/checkout`,
`/payment-gateway-callback` te dice de entrada si alguno de esos puntos críticos está caído o
inalcanzable desde la red del cliente, antes de que un usuario real se tope con eso a mitad de una
compra.

**Endpoint:** `POST /connectivity/scan`

### Resumen — Funcionalidad

| Herramienta que ya tenés | Qué te confirma en un e-commerce |
|---|---|
| `functional-test` | La app no crashea al abrir (extensible a "no crashea en checkout" con automatización de taps) |
| `security.scanUrl` (status code) | Los endpoints de login/búsqueda/carrito devuelven 200, no 500 |
| `connectivity` | Los endpoints críticos están vivos y responden en un tiempo razonable |

---

## 2. Rendimiento

**Qué significa "rendimiento" en un e-commerce:** que la app no se sienta trabada durante la
navegación (afecta directamente el abandono de carrito), y que el backend aguante el tráfico de
una campaña o liquidación sin caerse.

### Lo que ya tenés: `src/performance/performance.service.ts`

Mide, en vivo contra un emulador/dispositivo, vía `adb dumpsys`:

| Métrica | Cómo se mide | Por qué importa en e-commerce |
|---|---|---|
| Memoria (PSS) | `dumpsys meminfo <paquete>` | Apps de e-commerce con muchas imágenes de producto en memoria son las que más sufren en celulares de gama baja |
| CPU | `dumpsys cpuinfo` | Picos de CPU al cargar un listado de productos con muchas imágenes/animaciones |
| Renderizado (frames/jank) | `dumpsys gfxinfo` | El scroll trabado en un listado de productos es una de las causas de abandono más típicas — esto te da el % exacto de frames "jank" |
| Batería | `dumpsys battery` / `measureBatteryDelta` | Apps que consumen mucha batería navegando el catálogo generan reviews negativas |
| Red | `dumpsys netstats` | Cuánto tráfico de datos consume cargar el catálogo — relevante para usuarios con plan de datos limitado |

**Endpoints:** `GET /performance/apk/:apkId`, `GET /performance/package/:packageName`

**Cómo aplicarlo a e-commerce:** medí rendimiento en dos momentos distintos de la navegación y
compará: (1) en la pantalla de inicio recién abierta, (2) después de scrollear un listado largo de
productos con imágenes. Si la memoria y el jank suben mucho entre esos dos puntos, ahí está el
problema de UX que probablemente ya ves reflejado en tasa de abandono.

### Lo que ya tenés: `src/load-test/load-test.service.ts`

Simula N usuarios concurrentes contra un endpoint y mide tiempos de respuesta reales, throughput y
tasa de error, con `autocannon`.

**Endpoint:** `POST /load-test/run` con `{ "url": "...", "connections": N, "duration": segundos }`

**Cómo aplicarlo a e-commerce (el caso de uso más directo de todo el proyecto):**

1. Corré el test contra el endpoint de **listado/búsqueda de productos** con una carga baja
   (20-50 usuarios) para tener una línea de base.
2. Corré el mismo test contra **checkout** — este endpoint suele tener menos margen porque valida
   stock, calcula precios, y a veces llama a la pasarela de pago; es normal que aguante menos
   carga que el listado.
3. Subí la cantidad de `connections` progresivamente (50 → 100 → 200 → 500) hasta encontrar el
   punto donde `errors + timeouts + non2xx` empieza a crecer — ese número es tu límite real de
   usuarios simultáneos en checkout, el dato que necesitás saber *antes* de lanzar una campaña de
   descuentos, no durante.
4. Mirá el campo `recommendation` de la respuesta: ya viene armado para avisarte si la tasa de
   error supera 10% o si la latencia p99 pasa los 2 segundos.

### Resumen — Rendimiento

| Herramienta que ya tenés | Qué te confirma en un e-commerce |
|---|---|
| `performance` (memoria/CPU/jank) | Si el scroll del catálogo se traba y por qué (memoria vs CPU vs frames) |
| `performance` (batería/red) | Costo real de navegar el catálogo para el usuario, en batería y datos móviles |
| `load-test` | Cuántos usuarios simultáneos aguanta tu checkout antes de empezar a fallar |

---

## Lo que no cambia: nada de esto es específico de e-commerce en el código

Ningún módulo tiene lógica de "e-commerce" adentro — son genéricos (miden cualquier APK, cualquier
URL). Lo único que hace falta para aplicarlos a tu caso es decidir **qué endpoints y qué pantallas**
de tu app corresponden a login/búsqueda/carrito/checkout, y apuntarles estas mismas herramientas.
Si me pasás las URLs reales de esos endpoints (o el APK), lo corro directo y te traigo los números
reales en vez de la teoría.
