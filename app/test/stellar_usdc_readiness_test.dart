import 'dart:async';
import 'dart:convert';

import 'package:clockin/core/stellar/stellar_usdc_readiness.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:stellar_flutter_sdk/stellar_flutter_sdk.dart' show KeyPair;

final _client = KeyPair.random().accountId;
final _worker = KeyPair.random().accountId;
final _funding = BigInt.from(150000001);
final _fee = BigInt.from(1000000);

void main() {
  test(
    'accepts exact spendable USDC and fee after liabilities and reserves',
    () async {
      final result = await _check(_service(), fee: _fee);

      expect(result.passesPreflight, isTrue);
      expect(result.client.spendableUsdcUnits, _funding);
      expect(result.client.spendableXlmStroops, _fee);
      expect(result.client.checkedFeeStroops, _fee);
      expect(result.usedNetworkMinimumFee, isFalse);
    },
  );

  test('reports the ledger minimum as a preliminary fee check', () async {
    final result = await _check(_service());

    expect(result.passesPreflight, isTrue);
    expect(result.usedNetworkMinimumFee, isTrue);
    expect(result.client.checkedFeeStroops, BigInt.from(100));
  });

  test('accounts for USDC committed to open sell offers', () async {
    final result = await _check(_service(), funding: _funding + BigInt.one);

    expect(result.passesPreflight, isFalse);
    expect(result.client.issues, [StellarReadinessIssue.insufficientUsdc]);
    expect(result.worker.issues, isEmpty);
  });

  test(
    'reports insufficient XLM even when the raw XLM balance covers the fee',
    () async {
      final result = await _check(
        _service(client: _account(_client, xlmBalance: '4.1999999')),
        fee: _fee,
      );

      expect(result.passesPreflight, isFalse);
      expect(result.client.issues, [StellarReadinessIssue.insufficientXlm]);
      expect(result.client.spendableXlmStroops, _fee - BigInt.one);
    },
  );

  test('matches Circle Testnet USDC by issuer as well as code', () async {
    final result = await _check(
      _service(
        worker: _account(_worker, usdc: _trustline(issuer: _client)),
      ),
    );

    expect(result.passesPreflight, isFalse);
    expect(result.client.issues, isEmpty);
    expect(result.worker.issues, [StellarReadinessIssue.missingUsdcTrustline]);
  });

  test('distinguishes missing and unauthorized USDC trustlines', () async {
    final result = await _check(
      _service(
        client: _account(_client, omitUsdc: true),
        worker: _account(_worker, usdc: _trustline(authorized: false)),
      ),
    );

    expect(result.client.issues, [StellarReadinessIssue.missingUsdcTrustline]);
    expect(result.worker.issues, [
      StellarReadinessIssue.unauthorizedUsdcTrustline,
    ]);
    expect(result.client.spendableUsdcUnits, isNull);
  });

  test('checks the worker trustline limit after buying liabilities', () async {
    final service = _service(
      worker: _account(
        _worker,
        usdc: _trustline(balance: '5', selling: '0', buying: '5', limit: '25'),
      ),
    );
    final beforeQuote = await _check(service);
    final afterQuote = await _check(
      service,
      workerPayout: BigInt.from(150000000),
    );

    expect(beforeQuote.worker.issues, [
      StellarReadinessIssue.insufficientUsdcCapacity,
    ]);
    expect(afterQuote.passesPreflight, isTrue);
  });

  test('distinguishes an unfunded account from a Horizon outage', () async {
    final result = await _check(_service(clientStatus: 404, workerStatus: 503));

    expect(result.client.issues, [StellarReadinessIssue.unfundedAccount]);
    expect(result.worker.issues, [StellarReadinessIssue.serviceUnavailable]);
  });

  test('reports malformed account data as a service failure', () async {
    final result = await _check(
      _service(
        worker: _account(_worker, usdc: _trustline()..remove('is_authorized')),
      ),
    );

    expect(result.client.issues, isEmpty);
    expect(result.worker.issues, [StellarReadinessIssue.serviceUnavailable]);
  });

  test('keeps the worker check when ledger data is unavailable', () async {
    final result = await _check(_service(ledgerStatus: 429));

    expect(result.client.issues, [StellarReadinessIssue.serviceUnavailable]);
    expect(result.worker.issues, isEmpty);
  });

  test('returns retry guidance when Stellar Testnet times out', () async {
    final service = StellarUsdcReadinessService(
      client: MockClient((_) => Completer<http.Response>().future),
      timeout: const Duration(milliseconds: 5),
    );
    final result = await _check(service);

    expect(result.client.issues, [StellarReadinessIssue.serviceUnavailable]);
    expect(result.worker.issues, [StellarReadinessIssue.serviceUnavailable]);
    expect(result.worker.issues.single.guidance, contains('Try again'));
  });

  test(
    'distinguishes an invalid local address from an unfunded account',
    () async {
      final result = await _service().check(
        clientAddress: 'G_NOT_A_VALID_ACCOUNT',
        workerAddress: _worker,
        fundingUsdcUnits: _funding,
      );

      expect(result.client.issues, [StellarReadinessIssue.invalidAddress]);
      expect(result.worker.issues, isEmpty);
    },
  );
}

Future<StellarUsdcReadiness> _check(
  StellarUsdcReadinessService service, {
  BigInt? fee,
  BigInt? funding,
  BigInt? workerPayout,
}) => service.check(
  clientAddress: _client,
  workerAddress: _worker,
  fundingUsdcUnits: funding ?? _funding,
  clientFeeStroops: fee,
  workerPayoutUsdcUnits: workerPayout,
);

StellarUsdcReadinessService _service({
  Map<String, dynamic>? client,
  Map<String, dynamic>? worker,
  int clientStatus = 200,
  int workerStatus = 200,
  int ledgerStatus = 200,
}) => StellarUsdcReadinessService(
  client: MockClient((request) async {
    expect(request.url.scheme, 'https');
    expect(request.url.host, 'horizon-testnet.stellar.org');
    expect(request.method, 'GET');
    if (request.url.path == '/ledgers') {
      expect(request.url.queryParameters, {'order': 'desc', 'limit': '1'});
      return _response({
        '_embedded': {
          'records': [
            {'base_reserve_in_stroops': 5000000, 'base_fee_in_stroops': 100},
          ],
        },
      }, ledgerStatus);
    }
    if (request.url.path == '/accounts/$_client') {
      return _response(client ?? _account(_client), clientStatus);
    }
    expect(request.url.path, '/accounts/$_worker');
    return _response(worker ?? _account(_worker), workerStatus);
  }),
);

http.Response _response(Map<String, dynamic> body, int status) => http.Response(
  jsonEncode(body),
  status,
  headers: {'Content-Type': 'application/json'},
);

Map<String, dynamic> _account(
  String address, {
  String xlmBalance = '4.2000000',
  bool omitUsdc = false,
  Map<String, dynamic>? usdc,
}) => {
  'account_id': address,
  'subentry_count': 3,
  'num_sponsoring': 2,
  'num_sponsored': 1,
  'balances': [
    {
      'asset_type': 'native',
      'balance': xlmBalance,
      'selling_liabilities': '1.1000000',
    },
    if (!omitUsdc) usdc ?? _trustline(),
  ],
};

Map<String, dynamic> _trustline({
  String issuer = StellarUsdcReadinessService.usdcIssuer,
  bool authorized = true,
  String balance = '25.0000001',
  String selling = '10.0000000',
  String buying = '0.0000000',
  String limit = '922337203685.4775807',
}) => {
  'asset_type': 'credit_alphanum4',
  'asset_code': 'USDC',
  'asset_issuer': issuer,
  'is_authorized': authorized,
  'is_authorized_to_maintain_liabilities': true,
  'balance': balance,
  'selling_liabilities': selling,
  'buying_liabilities': buying,
  'limit': limit,
};
