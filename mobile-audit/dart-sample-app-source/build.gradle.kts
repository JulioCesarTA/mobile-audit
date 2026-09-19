plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "com.mobileaudit.mobile_audit_dart_sample"
    compileSdk = flutter.compileSdkVersion
    // Sin ndkVersion: esta app no tiene código nativo (C/C++/JNI), así que no hace falta
    // descargar el NDK completo (varios GB) solo para compilar Dart/Kotlin puro.

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // TODO: Specify your own unique Application ID (https://developer.android.com/studio/build/application-id.html).
        applicationId = "com.mobileaudit.mobile_audit_dart_sample"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        // VULN-7: targetSdk fijado deliberadamente viejo (Android 11) en vez del máximo
        // soportado por este Flutter, para probar/documentar cómo lo detecta MobSF y el
        // módulo de Portabilidad (pierde las protecciones de seguridad de versiones más
        // nuevas de Android, y Google Play puede rechazar o limitar la publicación).
        minSdk = 24
        targetSdk = 30
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    buildTypes {
        release {
            // TODO: Add your own signing config for the release build.
            // Signing with the debug keys for now, so `flutter run --release` works.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
