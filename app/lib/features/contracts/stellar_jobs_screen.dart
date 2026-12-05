import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/database/app_database.dart';
import '../../core/stellar/stellar_job.dart';
import '../../core/stellar/stellar_job_flow.dart';
import '../../core/stellar/stellar_mobile_api.dart';
import '../../core/stellar/stellar_signing_request.dart';
import '../../core/stellar/stellar_usdc_readiness.dart';
import '../../core/stellar/stellar_wallet.dart';

String _message(Object error) => switch (error) {
  StellarApiException(:final message) ||
  StellarWalletException(:final message) => message,
  StellarReadinessBlocked(:final result) => _guidance(result),
  FormatException(:final message) => message,
  _ =>
    'ClockIn could not update this Stellar job. Check its status before retrying.',
};

String _guidance(StellarUsdcReadiness readiness) => [
  ...readiness.client.issues.map((issue) => 'Client wallet. ${issue.guidance}'),
  ...readiness.worker.issues.map((issue) => 'Worker wallet. ${issue.guidance}'),
].join('\n');

Future<void> _openTransaction(BuildContext context, String hash) async {
  final opened = await launchUrl(
    Uri.https('stellar.expert', '/explorer/testnet/tx/$hash'),
    mode: LaunchMode.externalApplication,
  );
  if (!opened && context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Could not open the Stellar explorer.')),
    );
  }
}

class StellarJobCreateScreen extends ConsumerStatefulWidget {
  const StellarJobCreateScreen({super.key});

  @override
  ConsumerState<StellarJobCreateScreen> createState() =>
      _StellarJobCreateScreenState();
}

class _StellarJobCreateScreenState
    extends ConsumerState<StellarJobCreateScreen> {
  final _worker = TextEditingController();
  final _amount = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _worker.dispose();
    _amount.dispose();
    super.dispose();
  }

  Future<void> _create(StellarWallet wallet) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (wallet.address == null) {
        await wallet.connect();
        return;
      }
      final address = wallet.address!;
      final worker = _worker.text.trim();
      final amount = parseStellarUsdc(_amount.text);
      if (worker == address) {
        throw const FormatException(
          'Enter a different Stellar wallet for the worker.',
        );
      }
      final result = await ref
          .read(stellarUsdcReadinessProvider)
          .check(
            clientAddress: address,
            workerAddress: worker,
            fundingUsdcUnits: amount,
          );
      if (!result.passesPreflight) throw StellarReadinessBlocked(result);
      if (!mounted) return;
      if (wallet.address != address) {
        throw const StellarWalletException(
          'The client’s Stellar wallet changed. Check the wallet and try again.',
        );
      }
      final id = await ref
          .read(stellarJobRepositoryProvider)
          .createDraft(client: address, worker: worker, amountUnits: amount);
      if (!mounted) return;
      Navigator.of(context).pushReplacement(
        MaterialPageRoute<void>(builder: (_) => StellarJobScreen(id: id)),
      );
    } catch (error) {
      if (mounted) setState(() => _error = _message(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final wallet = ref.watch(stellarWalletProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('New Stellar contract')),
      body: ListenableBuilder(
        listenable: wallet,
        builder: (context, _) => ListView(
          padding: const EdgeInsets.all(16),
          children: [
            const Text('Stellar Testnet · Circle USDC'),
            const SizedBox(height: 16),
            if (wallet.address case final address?) ...[
              const Text('Client wallet'),
              SelectableText(address),
              const SizedBox(height: 16),
            ],
            TextField(
              controller: _worker,
              enabled: !_busy,
              decoration: const InputDecoration(
                labelText: 'Worker’s Stellar address',
                border: OutlineInputBorder(),
              ),
              autocorrect: false,
              enableSuggestions: false,
            ),
            const SizedBox(height: 16),
            TextField(
              controller: _amount,
              enabled: !_busy,
              decoration: const InputDecoration(
                labelText: 'USDC amount',
                border: OutlineInputBorder(),
              ),
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
            ),
            const SizedBox(height: 16),
            FilledButton(
              onPressed: _busy || wallet.busy ? null : () => _create(wallet),
              child: Text(
                wallet.address == null
                    ? 'Connect Varial'
                    : 'Check wallets and continue',
              ),
            ),
            _StellarJobFeedback(busy: _busy, error: _error),
          ],
        ),
      ),
    );
  }
}

class StellarJobsScreen extends ConsumerStatefulWidget {
  const StellarJobsScreen({super.key});

  @override
  ConsumerState<StellarJobsScreen> createState() => _StellarJobsScreenState();
}

class _StellarJobsScreenState extends ConsumerState<StellarJobsScreen> {
  final _escrow = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _escrow.dispose();
    super.dispose();
  }

  Future<void> _open(StellarWallet wallet) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (wallet.address == null) {
        await wallet.connect();
        return;
      }
      final id = await ref
          .read(stellarJobFlowProvider)
          .openEscrow(_escrow.text);
      if (mounted) _showJob(id);
    } catch (error) {
      if (mounted) setState(() => _error = _message(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _showJob(String id) => Navigator.of(
    context,
  ).push(MaterialPageRoute<void>(builder: (_) => StellarJobScreen(id: id)));

  @override
  Widget build(BuildContext context) {
    final wallet = ref.watch(stellarWalletProvider);
    final jobs = ref.watch(stellarJobsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Stellar jobs')),
      body: ListenableBuilder(
        listenable: wallet,
        builder: (context, _) => ListView(
          padding: const EdgeInsets.all(16),
          children: [
            TextField(
              controller: _escrow,
              enabled: !_busy,
              decoration: const InputDecoration(
                labelText: 'Shared Stellar escrow address',
                border: OutlineInputBorder(),
              ),
              autocorrect: false,
              enableSuggestions: false,
            ),
            const SizedBox(height: 12),
            OutlinedButton(
              onPressed: _busy || wallet.busy ? null : () => _open(wallet),
              child: Text(
                wallet.address == null
                    ? 'Connect Varial'
                    : 'Open shared escrow',
              ),
            ),
            _StellarJobFeedback(busy: _busy, error: _error),
            const SizedBox(height: 16),
            jobs.when(
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (_, _) => const Text('Could not load saved Stellar jobs.'),
              data: (records) => records.isEmpty
                  ? const Text('No Stellar jobs on this device.')
                  : Column(
                      children: [
                        for (final job in records)
                          ListTile(
                            title: Text(
                              '${formatStellarUsdc(job.amountUnits)} USDC',
                            ),
                            subtitle: Text(
                              job.pendingHash == null
                                  ? job.stage.label
                                  : 'Transaction pending',
                            ),
                            trailing: const Icon(Icons.chevron_right),
                            onTap: () => _showJob(job.id),
                          ),
                      ],
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

class StellarJobScreen extends ConsumerStatefulWidget {
  const StellarJobScreen({super.key, required this.id});

  final String id;

  @override
  ConsumerState<StellarJobScreen> createState() => _StellarJobScreenState();
}

class _StellarJobScreenState extends ConsumerState<StellarJobScreen> {
  bool _busy = false;
  String? _error;

  Future<void> _run(Future<void> Function() action) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (error) {
      if (mounted) setState(() => _error = _message(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final wallet = ref.watch(stellarWalletProvider);
    final job = ref.watch(stellarJobProvider(widget.id));
    return Scaffold(
      appBar: AppBar(title: const Text('Stellar contract')),
      body: ListenableBuilder(
        listenable: wallet,
        builder: (context, _) => job.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (_, _) =>
              const Center(child: Text('Could not load this Stellar job.')),
          data: (record) => record == null
              ? const Center(child: Text('This Stellar job is unavailable.'))
              : _details(record, wallet),
        ),
      ),
    );
  }

  Widget _details(StellarJobRecord job, StellarWallet wallet) {
    final action = StellarJobAction.forStage(job.stage);
    final member =
        wallet.address != null &&
        (wallet.address == job.client || wallet.address == job.worker);
    final signer =
        wallet.address ==
        (action?.workerSigns == true ? job.worker : job.client);
    final busy = _busy || wallet.busy;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        const Text('Stellar Testnet'),
        Text(
          '${formatStellarUsdc(job.amountUnits)} USDC',
          style: Theme.of(context).textTheme.headlineSmall,
        ),
        Semantics(
          liveRegion: true,
          child: Text(
            job.pendingHash == null ? job.stage.label : 'Transaction pending',
          ),
        ),
        const SizedBox(height: 16),
        const Text('Client wallet'),
        SelectableText(job.client),
        const SizedBox(height: 12),
        const Text('Worker wallet'),
        SelectableText(job.worker),
        if (job.escrowAddress case final escrow?) ...[
          const SizedBox(height: 12),
          const Text('Escrow address'),
          SelectableText(escrow),
          OutlinedButton.icon(
            onPressed: () async {
              await Clipboard.setData(ClipboardData(text: escrow));
              if (!mounted) return;
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(content: Text('Escrow address copied.')),
              );
            },
            icon: const Icon(Icons.copy_rounded),
            label: const Text('Copy escrow address'),
          ),
        ],
        if (job.stage == StellarJobStage.paid &&
            job.payoutUnits != null &&
            job.releaseHash != null)
          _StellarPayoutReceipt(job: job),
        if (job.createHash != null || job.pendingHash != null)
          ExpansionTile(
            title: const Text('Transaction history'),
            children: [
              for (final (label, hash) in [
                ('Create escrow', job.createHash),
                ('Fund escrow', job.fundHash),
                ('Mark work ready', job.deliverHash),
                ('Approve delivery', job.approveHash),
                ('Release payment', job.releaseHash),
                ('Pending transaction', job.pendingHash),
              ])
                if (hash != null)
                  ListTile(
                    title: Text(label),
                    trailing: const Icon(Icons.open_in_new),
                    onTap: () => _openTransaction(context, hash),
                  ),
            ],
          ),
        const SizedBox(height: 16),
        if (!member)
          FilledButton(
            onPressed: busy
                ? null
                : () => _run(() async {
                    if (wallet.address != null) await wallet.disconnect();
                    await wallet.connect();
                  }),
            child: Text(
              wallet.address == null
                  ? 'Connect Varial'
                  : 'Switch Stellar wallet',
            ),
          )
        else ...[
          if (job.pendingHash == null && action != null && signer)
            FilledButton(
              onPressed: busy
                  ? null
                  : () => _run(
                      () =>
                          ref.read(stellarJobFlowProvider).act(job.id, action),
                    ),
              child: Text(action.label),
            ),
          if (job.pendingHash != null || job.stage != StellarJobStage.draft)
            OutlinedButton(
              onPressed: busy
                  ? null
                  : () => _run(
                      () => ref
                          .read(stellarJobFlowProvider)
                          .refresh(job.id, retrySigned: true),
                    ),
              child: const Text('Check status'),
            ),
        ],
        _StellarJobFeedback(busy: _busy, error: _error),
      ],
    );
  }
}

class _StellarPayoutReceipt extends StatelessWidget {
  const _StellarPayoutReceipt({required this.job});

  final StellarJobRecord job;

  @override
  Widget build(BuildContext context) {
    final received = job.payoutUnits!;
    final fee = job.amountUnits - received;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Verified payout',
              style: Theme.of(context).textTheme.titleMedium,
            ),
            Text('Worker received ${formatStellarUsdc(received)} USDC'),
            Text('Protocol fee ${formatStellarUsdc(fee)} USDC'),
            TextButton(
              onPressed: () => _openTransaction(context, job.releaseHash!),
              child: const Text('View Stellar transaction'),
            ),
          ],
        ),
      ),
    );
  }
}

class _StellarJobFeedback extends StatelessWidget {
  const _StellarJobFeedback({required this.busy, required this.error});

  final bool busy;
  final String? error;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      if (busy) const LinearProgressIndicator(),
      if (error case final message?) ...[
        const SizedBox(height: 8),
        Semantics(liveRegion: true, child: Text(message)),
      ],
    ],
  );
}
