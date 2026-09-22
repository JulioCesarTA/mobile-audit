import 'package:flutter/material.dart';
import 'login_screen.dart';
import 'report_screen.dart';
import 'session.dart';

void main() {
  runApp(const MobileAuditApp());
}

class MobileAuditApp extends StatelessWidget {
  const MobileAuditApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Mobile Audit',
      theme: ThemeData(colorSchemeSeed: Colors.blue, useMaterial3: true),
      home: const _StartupGate(),
    );
  }
}

class _StartupGate extends StatelessWidget {
  const _StartupGate();

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<String?>(
      future: Session.token(),
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Scaffold(body: Center(child: CircularProgressIndicator()));
        }
        return snapshot.data == null ? const LoginScreen() : const ReportScreen();
      },
    );
  }
}
