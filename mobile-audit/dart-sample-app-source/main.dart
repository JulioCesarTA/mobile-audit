import 'dart:async';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

// ---------------------------------------------------------------------------
// App de prueba en Dart/Flutter para Mobile Audit.
// Contiene vulnerabilidades DELIBERADAS para poder probar y documentar el
// pipeline de análisis (portabilidad, conectividad, seguridad, MobSF, etc.)
// contra una app real escrita en Dart, no solo Java/Kotlin.
//
// Cada vulnerabilidad está señalada con un comentario "VULN-N:" y se explica
// en detalle, con número de línea, en INFORME_MOBILE_AUDIT.md.
// ---------------------------------------------------------------------------

// VULN-1: Secreto hardcodeado en el código fuente. Cualquiera que descompile
// el APK (o mire el binario libapp.so con `strings`) encuentra esta clave.
const String kBackendApiKey = 'sk_live_51H8x2KJ9fA0z7QvLmN3pXrTdWy6bC4E';

// VULN-2: Endpoint de backend hardcodeado en texto plano por HTTP (no HTTPS).
// 10.0.2.2 es el alias que usa el emulador Android para llegar al localhost
// de la máquina host, donde corre backend/test-vulnerable-server.js.
const String kUsersEndpoint = 'http://10.0.2.2:4321/user?id=1';
const String kSearchEndpoint = 'http://10.0.2.2:4321/search?q=hola';

void main() {
  runApp(const MobileAuditDartApp());
}

class MobileAuditDartApp extends StatelessWidget {
  const MobileAuditDartApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Mobile Audit Dart Sample',
      home: const HomePage(),
    );
  }
}

class HomePage extends StatefulWidget {
  const HomePage({super.key});
  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  String _log = 'Sin actividad todavía.';

  @override
  void initState() {
    super.initState();
    // VULN-6: llamada de red disparada automáticamente al abrir la app,
    // exactamente lo que el módulo de Conectividad/Seguridad de Mobile Audit
    // necesita ver para descubrir el endpoint y probar SQLi/XSS contra él.
    _callUsersEndpoint();
  }

  Future<void> _callUsersEndpoint() async {
    try {
      final res = await http.get(Uri.parse(kUsersEndpoint));
      setState(() => _log = 'GET /user -> ${res.statusCode}: ${res.body}');
    } catch (e) {
      setState(() => _log = 'Error: $e');
    }
  }

  Future<void> _callSearchEndpoint() async {
    try {
      final res = await http.get(Uri.parse(kSearchEndpoint));
      setState(() => _log = 'GET /search -> ${res.statusCode}: ${res.body}');
    } catch (e) {
      setState(() => _log = 'Error: $e');
    }
  }

  // VULN-3: guarda datos sensibles (un "token de sesión") en SharedPreferences
  // sin cifrar. SharedPreferences en Android es un XML plano en
  // /data/data/<paquete>/shared_prefs/, legible por cualquiera con acceso
  // root o que pueda hacer un backup (ver VULN-5, allowBackup=true).
  Future<void> _saveInsecureToken() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('session_token', 'plain-text-token-12345');
    await prefs.setString('backend_api_key', kBackendApiKey);
    setState(() => _log = 'Token guardado en texto plano en SharedPreferences.');
  }

  // VULN-4: HttpClient que acepta CUALQUIER certificado TLS, incluidos
  // certificados vencidos, autofirmados o de un atacante haciendo
  // man-in-the-middle. Es el equivalente Dart de deshabilitar el pinning.
  Future<void> _callWithBrokenTls() async {
    final client = HttpClient()
      ..badCertificateCallback = (X509Certificate cert, String host, int port) {
        return true; // VULN-4: siempre confía, sin importar el certificado.
      };
    try {
      final req = await client.getUrl(Uri.parse('https://self-signed.badssl.com/'));
      final res = await req.close();
      setState(() => _log = 'HTTPS con validación de certificado deshabilitada -> ${res.statusCode}');
    } catch (e) {
      setState(() => _log = 'Error TLS: $e');
    } finally {
      client.close();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Mobile Audit Dart Sample')),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            ElevatedButton(
              onPressed: _callUsersEndpoint,
              child: const Text('Llamar endpoint /user (SQLi)'),
            ),
            const SizedBox(height: 8),
            ElevatedButton(
              onPressed: _callSearchEndpoint,
              child: const Text('Llamar endpoint /search (XSS)'),
            ),
            const SizedBox(height: 8),
            ElevatedButton(
              onPressed: _saveInsecureToken,
              child: const Text('Guardar token inseguro'),
            ),
            const SizedBox(height: 8),
            ElevatedButton(
              onPressed: _callWithBrokenTls,
              child: const Text('HTTPS con TLS roto a propósito'),
            ),
            const SizedBox(height: 24),
            Text(_log, style: const TextStyle(fontFamily: 'monospace')),
          ],
        ),
      ),
    );
  }
}
