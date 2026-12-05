import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/stellar/stellar_signing_request.dart';
import '../../core/stellar/stellar_wallet.dart';

class StellarWalletScreen extends ConsumerStatefulWidget {
  const StellarWalletScreen({super.key});

  @override
  ConsumerState<StellarWalletScreen> createState() =>
      _StellarWalletScreenState();
}

class _StellarWalletScreenState extends ConsumerState<StellarWalletScreen> {
  final _xdr = TextEditingController();
  String? _message;

  @override
  void dispose() {
    _xdr.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() operation) async {
    setState(() => _message = null);
    try {
      await operation();
    } on StellarWalletException catch (error) {
      if (mounted) setState(() => _message = error.message);
    } catch (_) {
      if (mounted) {
        setState(
          () => _message =
              'Could not reach Varial. Check your connection and try again.',
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final wallet = ref.watch(stellarWalletProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Stellar wallet')),
      body: ListenableBuilder(
        listenable: wallet,
        builder: (context, _) {
          final address = wallet.address;
          return ListView(
            padding: const EdgeInsets.all(16),
            children: [
              const Text('Stellar Testnet'),
              const SizedBox(height: 16),
              if (address == null) ...[
                const Text('Switch Varial to Testnet before connecting.'),
                const SizedBox(height: 12),
                FilledButton(
                  onPressed: wallet.busy ? null : () => _run(wallet.connect),
                  child: const Text('Connect Varial'),
                ),
              ] else ...[
                const Text('Connected address'),
                SelectableText(address),
                const SizedBox(height: 12),
                OutlinedButton(
                  onPressed: wallet.busy ? null : () => _run(wallet.disconnect),
                  child: const Text('Disconnect'),
                ),
                if (kDebugMode) ...[
                  const SizedBox(height: 24),
                  TextField(
                    controller: _xdr,
                    enabled: !wallet.busy,
                    minLines: 2,
                    maxLines: 4,
                    autocorrect: false,
                    enableSuggestions: false,
                    decoration: const InputDecoration(
                      labelText: 'Unsigned Testnet XDR',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 12),
                  FilledButton(
                    onPressed: wallet.busy
                        ? null
                        : () => _run(() async {
                            await wallet.signTransaction(
                              _xdr.text,
                              address: address,
                            );
                            if (mounted) {
                              setState(
                                () => _message =
                                    'Testnet signature verified in ClockIn.',
                              );
                            }
                          }),
                    child: const Text('Sign Testnet transaction'),
                  ),
                ],
              ],
              if (wallet.busy) ...[
                const SizedBox(height: 12),
                const LinearProgressIndicator(),
                const SizedBox(height: 8),
                const Text('Waiting for Varial.'),
              ],
              if (_message case final message?) ...[
                const SizedBox(height: 12),
                Semantics(liveRegion: true, child: Text(message)),
              ],
            ],
          );
        },
      ),
    );
  }
}
