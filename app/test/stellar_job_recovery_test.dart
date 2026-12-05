import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:clockin/core/database/app_database.dart';
import 'package:clockin/core/database/stellar_job_repository.dart';
import 'package:clockin/core/stellar/stellar_job.dart';
import 'package:clockin/core/stellar/stellar_job_flow.dart';
import 'package:clockin/core/stellar/stellar_mobile_api.dart';
import 'package:clockin/core/stellar/stellar_usdc_readiness.dart';
import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:stellar_flutter_sdk/stellar_flutter_sdk.dart'
    show KeyPair, StrKey;

final _client = KeyPair.random().accountId;
final _worker = KeyPair.random().accountId;
final _escrow = StrKey.encodeContractId(Uint8List(32));
final _hash = '1' * 64;
final _amount = BigInt.from(20000001);

void main() {
  test(
    'version 14 Solana records survive the Stellar table migration',
    () async {
      final directory = await Directory.systemTemp.createTemp(
        'clockin-db-v14-',
      );
      addTearDown(() => directory.delete(recursive: true));
      final file = File('${directory.path}/clockin.sqlite');
      var db = AppDatabase(NativeDatabase(file));
      await db
          .into(db.escrowContracts)
          .insert(
            EscrowContractsCompanion.insert(
              contractId: 'existing-solana-contract',
              employer: 'existing-client',
              worker: 'existing-worker',
              amount: BigInt.from(12345),
              termsHash: 'terms',
              status: 'funded',
              deadline: BigInt.zero,
              createdAt: BigInt.zero,
              fundedAt: BigInt.zero,
              completedAt: BigInt.zero,
              rating: 0,
            ),
          );
      await db.customStatement('DROP TABLE stellar_jobs');
      await db.customStatement('PRAGMA user_version = 14');
      await db.close();

      db = AppDatabase(NativeDatabase(file));
      addTearDown(db.close);
      final repository = StellarJobRepository(db);
      final id = await repository.createDraft(
        client: _client,
        worker: _worker,
        amountUnits: _amount,
      );
      final stellar = await repository.get(id);
      final solana = await db.select(db.escrowContracts).getSingle();
      expect(solana.contractId, 'existing-solana-contract');
      expect(solana.status, 'funded');
      expect(solana.amount, BigInt.from(12345));
      expect(stellar?.network, stellarTestnet);
      expect(stellar?.issuer, stellarUsdcIssuer);
      expect(stellar?.amountUnits, _amount);
    },
  );

  test(
    'a restarted app recovers the signed transaction without asking for a second signature',
    () async {
      final directory = await Directory.systemTemp.createTemp(
        'clockin-recovery-',
      );
      addTearDown(() => directory.delete(recursive: true));
      final file = File('${directory.path}/clockin.sqlite');
      var db = AppDatabase(NativeDatabase(file));
      var repository = StellarJobRepository(db);
      final id = await repository.createDraft(
        client: _client,
        worker: _worker,
        amountUnits: _amount,
      );
      expect(
        await repository.savePending(
          id: id,
          action: StellarJobAction.create,
          hash: _hash,
          signedXdr: 'saved-envelope',
        ),
        isTrue,
      );
      expect(
        await repository.savePending(
          id: id,
          action: StellarJobAction.create,
          hash: '2' * 64,
          signedXdr: 'other-envelope',
        ),
        isFalse,
      );
      await db.close();

      db = AppDatabase(NativeDatabase(file));
      addTearDown(db.close);
      repository = StellarJobRepository(db);
      final signed = await repository.get(id);
      expect(signed?.pendingHash, _hash);
      expect(signed?.pendingSignedXdr, 'saved-envelope');
      final origin = Uri.parse('https://clockin.example');
      var walletProofs = 0;
      var submissions = 0;
      var checks = 0;
      final httpClient = MockClient((request) async {
        final path = request.url.path;
        final time = DateTime.now().millisecondsSinceEpoch ~/ 1000 + 100;
        final nonce = 'a' * 43;
        if (path.endsWith('/auth/challenge')) {
          final expires = DateTime.fromMillisecondsSinceEpoch(
            time * 1000,
            isUtc: true,
          ).toIso8601String();
          return _json({
            'nonce': nonce,
            'message':
                'Sign in to ClockIn on Stellar Testnet\n'
                'Audience: https://clockin.example\nWallet: $_client\n'
                'Network: stellar:testnet\nNonce: $nonce\nExpires: $expires',
            'expiresAt': time,
          });
        }
        if (path.endsWith('/auth/verify')) {
          expect(jsonDecode(request.body)['wallet'], _client);
          return _json({'token': 'b' * 43, 'expiresAt': time});
        }
        expect(request.headers['authorization'], 'Bearer ${'b' * 43}');
        if (path.endsWith('/submit')) {
          submissions++;
          expect(jsonDecode(request.body), {
            'hash': _hash,
            'xdr': 'saved-envelope',
          });
          return _json({
            'status': 'pending',
            'hash': _hash,
            'job': _job(id, 'draft'),
          });
        }
        expect(path, '/mobile/v1/tx');
        expect(request.url.queryParameters['hash'], _hash);
        checks++;
        return _json({
          'status': checks == 1 ? 'pending' : 'confirmed',
          'hash': _hash,
          'job': _job(id, checks == 1 ? 'draft' : 'created'),
        });
      });
      addTearDown(httpClient.close);
      final api = StellarMobileApi(
        origin: origin,
        client: httpClient,
        activeWallet: () => _client,
        signMessage: (_, _) async {
          walletProofs++;
          return 'proof';
        },
      );
      final flow = StellarJobFlow(
        repository: repository,
        api: api,
        readiness: StellarUsdcReadinessService(client: httpClient),
        activeWallet: () => _client,
        signXdr: (_, _) async => throw StateError(
          'A transaction must not be re-signed during recovery.',
        ),
      );
      await flow.refresh(id, retrySigned: true);
      expect((await repository.get(id))?.pendingHash, _hash);
      await flow.refresh(id, retrySigned: true);
      final created = await repository.get(id);
      expect(created?.stage, StellarJobStage.created);
      expect(created?.escrowAddress, _escrow);
      expect(created?.createHash, _hash);
      expect(created?.pendingHash, isNull);
      expect(created?.pendingSignedXdr, isNull);
      expect(walletProofs, 1);
      expect(submissions, 1);
      await repository.saveSnapshot(
        StellarJobSnapshot.fromJson(_job(id, 'draft')),
      );
      expect((await repository.get(id))?.stage, StellarJobStage.created);
    },
  );
}

Map<String, dynamic> _job(String id, String stage) => {
  'id': id,
  'network': stellarTestnet,
  'asset': stellarUsdc,
  'issuer': stellarUsdcIssuer,
  'client': _client,
  'worker': _worker,
  'amount': _amount.toString(),
  'stage': stage,
  if (stage == 'created') ...{'escrow': _escrow, 'createHash': _hash},
};

http.Response _json(Map<String, dynamic> body) => http.Response(
  jsonEncode(body),
  200,
  headers: {'content-type': 'application/json'},
);
