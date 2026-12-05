import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:stellar_flutter_sdk/stellar_flutter_sdk.dart';

const stellarTestnetChain = 'stellar:testnet';
const stellarSignXdrMethod = 'stellar_signXDR';

class StellarWalletException implements Exception {
  const StellarWalletException(this.message);

  final String message;
}

/// An unsigned ClockIn transaction and the exact Testnet signature expected.
class StellarSigningRequest {
  StellarSigningRequest(String xdr, this.address) : xdr = xdr.trim() {
    final transaction = _parse(this.xdr);
    if (transaction.signatures.isNotEmpty) {
      throw const StellarWalletException(
        'Use an unsigned Stellar transaction.',
      );
    }
    if (MuxedAccount.fromXdr(transaction.tx.sourceAccount).ed25519AccountId !=
        address) {
      throw const StellarWalletException(
        'This transaction is for a different Stellar wallet.',
      );
    }
    _hash = _testnetHash(transaction.tx);
  }

  final String xdr;
  final String address;
  late final Uint8List _hash;

  String verifyResponse(Object? response) {
    if (response is! Map || response['signedXDR'] is! String) {
      throw const StellarWalletException(
        'Varial did not return a signed Stellar transaction.',
      );
    }
    final signedXdr = response['signedXDR'] as String;
    final transaction = _parse(signedXdr);
    if (!listEquals(_hash, _testnetHash(transaction.tx))) {
      throw const StellarWalletException('The signed transaction was changed.');
    }
    final signer = KeyPair.fromAccountId(address);
    final valid = transaction.signatures.any(
      (signature) =>
          listEquals(
            signature.hint.signatureHint,
            signer.signatureHint.signatureHint,
          ) &&
          signature.signature.signature.length == 64 &&
          signer.verify(_hash, signature.signature.signature),
    );
    if (!valid) {
      throw const StellarWalletException(
        'The signature did not match this wallet on Stellar Testnet.',
      );
    }
    return signedXdr;
  }

  static Uint8List _testnetHash(XdrTransaction transaction) {
    final payload = XdrDataOutputStream()
      ..write(Network.TESTNET.networkId!)
      ..writeInt(XdrEnvelopeType.ENVELOPE_TYPE_TX.value);
    XdrTransaction.encode(payload, transaction);
    return Uint8List.fromList(sha256.convert(payload.bytes).bytes);
  }

  static XdrTransactionV1Envelope _parse(String xdr) {
    if (xdr.isNotEmpty && xdr.length <= 262144) {
      try {
        final envelope = XdrTransactionEnvelope.fromEnvelopeXdrString(xdr);
        final transaction = envelope.v1;
        if (transaction != null &&
            envelope.toEnvelopeXdrBase64() == base64.normalize(xdr)) {
          return transaction;
        }
      } on Object {
        // The SDK can throw several exception types for malformed XDR.
      }
    }
    throw const StellarWalletException(
      'Enter a valid Stellar transaction XDR.',
    );
  }
}
