import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:mobile_audit_app/main.dart';

void main() {
  testWidgets('La app arranca sin crashear', (WidgetTester tester) async {
    await tester.pumpWidget(const MobileAuditApp());
    await tester.pump();
    expect(find.byType(MaterialApp), findsOneWidget);
  });
}
