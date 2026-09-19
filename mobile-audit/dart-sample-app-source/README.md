# App de prueba en Dart/Flutter

Fuente de referencia de `mobile_audit_dart_sample`, la app Flutter con vulnerabilidades
deliberadas usada para probar Mobile Audit contra una app Dart real (no solo Java/Kotlin).

El detalle completo de cada vulnerabilidad (archivo, línea, por qué está mal, cómo la detectó
cada módulo) está en `../../INFORME_MOBILE_AUDIT.md`.

- `main.dart` → código fuente completo, con cada vulnerabilidad marcada `VULN-N`.
- `AndroidManifest.xml` → permisos + `usesCleartextTraffic`/`allowBackup` inseguros.
- `build.gradle.kts` → `minSdk`/`targetSdk` deliberadamente desactualizados.
- `pubspec.yaml` → dependencias (`http`, `shared_preferences`).
- `mobile_audit_dart_sample-debug.apk` → el APK debug ya compilado y probado (153 MB).

## Cómo reconstruir el proyecto completo desde cero

Estos archivos son solo el código fuente clave; el proyecto Flutter completo (con `.dart_tool`,
`build/`, etc.) no se versiona acá por tamaño. Para recrearlo:

```bash
flutter create --org com.mobileaudit --project-name mobile_audit_dart_sample mobile_audit_dart_sample
cd mobile_audit_dart_sample
# copiar estos 4 archivos a sus rutas correspondientes dentro del proyecto:
#   main.dart          -> lib/main.dart
#   AndroidManifest.xml -> android/app/src/main/AndroidManifest.xml
#   build.gradle.kts    -> android/app/build.gradle.kts
#   pubspec.yaml        -> pubspec.yaml (reemplazar)
flutter pub get
flutter build apk --debug
```

El APK queda en `build/app/outputs/flutter-apk/app-debug.apk`, listo para subir a Mobile Audit.
