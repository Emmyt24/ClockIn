import 'package:clockin/core/stellar/stellar_signing_request.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:stellar_flutter_sdk/stellar_flutter_sdk.dart';

void main() {
  final signer = KeyPair.random();
  final other = KeyPair.random();

  Transaction transaction({int sequence = 100}) =>
      TransactionBuilder(Account(signer.accountId, BigInt.from(sequence)))
          .addOperation(
            ManageDataOperationBuilder('clockin-test', null).build(),
          )
          .build();

  test('verifies a signature from the connected wallet on Testnet', () {
    final tx = transaction();
    final request = StellarSigningRequest(
      tx.toEnvelopeXdrBase64(),
      signer.accountId,
    );
    tx.sign(signer, Network.TESTNET);
    final signed = tx.toEnvelopeXdrBase64();

    expect(request.verifyResponse({'signedXDR': signed}), signed);
  });

  test('rejects a wallet response for the wrong network or signer', () {
    final unsigned = transaction().toEnvelopeXdrBase64();
    final request = StellarSigningRequest(unsigned, signer.accountId);
    for (final (key, network) in [
      (signer, Network.PUBLIC),
      (other, Network.TESTNET),
    ]) {
      final tx = transaction()..sign(key, network);
      expect(
        () => request.verifyResponse({'signedXDR': tx.toEnvelopeXdrBase64()}),
        throwsA(isA<StellarWalletException>()),
      );
    }
  });

  test('rejects an altered transaction even if it is correctly signed', () {
    final request = StellarSigningRequest(
      transaction().toEnvelopeXdrBase64(),
      signer.accountId,
    );
    final different = transaction(sequence: 101)..sign(signer, Network.TESTNET);
    expect(
      () => request.verifyResponse({
        'signedXDR': different.toEnvelopeXdrBase64(),
      }),
      throwsA(isA<StellarWalletException>()),
    );
  });

  test('rejects a different source wallet before requesting a signature', () {
    expect(
      () => StellarSigningRequest(
        transaction().toEnvelopeXdrBase64(),
        other.accountId,
      ),
      throwsA(isA<StellarWalletException>()),
    );
  });
}
