import 'dart:convert';

import 'package:clockin/features/settings/stellar_receipt_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  final endpoint = Uri.https('clockin.test', '/api/receipt');
  const reference = {
    'hash': '85f7aa8bfda425b98c0e53ffe56796ffd8865ec2fcc3ad71abf120801e2a14e5',
    'escrow': 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
    'worker': 'GDXAMD42PZV5MN67U6LLXLTVD53VB3LLB2KN54ROWLDAHYAEVIAVO22Y',
    'amount': '12500000',
  };

  Future<void> verify(WidgetTester tester, http.Client client) async {
    addTearDown(client.close);
    await tester.pumpWidget(
      MaterialApp(
        home: StellarReceiptScreen(endpoint: endpoint, client: client),
      ),
    );
    await tester.enterText(find.byType(TextField), jsonEncode(reference));
    await tester.tap(find.text('Verify receipt'));
    await tester.pumpAndSettle();
  }

  testWidgets('shows a receipt only after confirming all payout details', (
    tester,
  ) async {
    await verify(
      tester,
      MockClient((request) async {
        expect(request.url, endpoint);
        expect(jsonDecode(request.body), reference);
        return http.Response(
          jsonEncode({
            ...reference,
            'status': 'verified',
            'asset': 'USDC',
            'network': 'testnet',
            'amountBaseUnits': reference['amount'],
          }),
          200,
        );
      }),
    );
    expect(find.text('Verified 1.25 USDC'), findsOneWidget);
    final explorer = find.text('Copy Stellar Explorer link');
    await tester.scrollUntilVisible(
      explorer,
      200,
      scrollable: find
          .descendant(
            of: find.byType(ListView),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    expect(explorer, findsOneWidget);
  });

  testWidgets('a pending release does not show a verified receipt', (
    tester,
  ) async {
    await verify(
      tester,
      MockClient((_) async => http.Response('{"status":"unconfirmed"}', 200)),
    );
    expect(
      find.text('Stellar has yet to confirm this release.'),
      findsOneWidget,
    );
    expect(find.text('Copy Stellar Explorer link'), findsNothing);
  });

  testWidgets('refuses a verified response for a different amount', (
    tester,
  ) async {
    await verify(
      tester,
      MockClient(
        (_) async => http.Response(
          jsonEncode({
            ...reference,
            'status': 'verified',
            'asset': 'USDC',
            'network': 'testnet',
            'amountBaseUnits': '12500001',
          }),
          200,
        ),
      ),
    );
    expect(
      find.text('The verified payout details did not match this receipt.'),
      findsOneWidget,
    );
    expect(find.text('Copy Stellar Explorer link'), findsNothing);
  });
}
