#!/bin/bash
# Compila la app de ejemplo a un APK real, instalable, sin usar Gradle
# (aapt2 + javac + d8 + zipalign + apksigner, todo desde Android command line tools).
set -euo pipefail

SDK=${ANDROID_SDK_ROOT}
BUILD_TOOLS="$SDK/build-tools/30.0.3"
ANDROID_JAR="$SDK/platforms/android-30/android.jar"

rm -rf build && mkdir -p build/gen build/obj build/dex
cd build

echo "== 1. Compilando/linkeando recursos y manifest con aapt2 =="
"$BUILD_TOOLS/aapt2" link \
  -I "$ANDROID_JAR" \
  --manifest ../AndroidManifest.xml \
  -o app-unsigned.apk \
  --java gen \
  -v

echo "== 2. Compilando código Java =="
JAVA_SOURCES=$(find gen ../src -name "*.java")
javac -source 8 -target 8 -Xlint:-options -classpath "$ANDROID_JAR" -d obj $JAVA_SOURCES

echo "== 3. Convirtiendo a bytecode Dalvik (D8) =="
CLASS_FILES=$(find obj -name "*.class")
"$BUILD_TOOLS/d8" --lib "$ANDROID_JAR" --output dex $CLASS_FILES

echo "== 4. Empaquetando classes.dex dentro del APK =="
cp dex/classes.dex .
zip -j app-unsigned.apk classes.dex

echo "== 5. Alineando el APK (zipalign) =="
"$BUILD_TOOLS/zipalign" -f 4 app-unsigned.apk app-aligned.apk

echo "== 6. Generando keystore de debug y firmando =="
keytool -genkeypair -v \
  -keystore debug.keystore -storepass android \
  -alias androiddebugkey -keypass android \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=Mobile Audit,O=Test,C=AR" >/dev/null

"$BUILD_TOOLS/apksigner" sign \
  --ks debug.keystore --ks-pass pass:android \
  --key-pass pass:android --ks-key-alias androiddebugkey \
  --out app-signed.apk app-aligned.apk

mkdir -p /output
cp app-signed.apk /output/mobile-audit-sample.apk
echo "== LISTO: /output/mobile-audit-sample.apk =="
ls -la /output/
