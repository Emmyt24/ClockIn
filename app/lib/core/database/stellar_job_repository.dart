import 'package:drift/drift.dart';

import '../stellar/stellar_job.dart';
import 'app_database.dart';

class StellarJobRepository {
  StellarJobRepository(this._db);

  final AppDatabase _db;

  Future<StellarJobRecord?> get(String id) => (_db.select(
    _db.stellarJobs,
  )..where((row) => row.id.equals(id))).getSingleOrNull();

  Stream<StellarJobRecord?> watch(String id) => (_db.select(
    _db.stellarJobs,
  )..where((row) => row.id.equals(id))).watchSingleOrNull();

  Stream<List<StellarJobRecord>> watchAll() => (_db.select(
    _db.stellarJobs,
  )..orderBy([(row) => OrderingTerm.desc(row.updatedAt)])).watch();

  Future<String> createDraft({
    required String client,
    required String worker,
    required BigInt amountUnits,
  }) async {
    if (client == worker ||
        !isStellarPublicAddress(client) ||
        !isStellarPublicAddress(worker)) {
      throw const FormatException('Use two different Stellar Testnet wallets.');
    }
    if (amountUnits <= BigInt.zero) {
      throw const FormatException('Enter a positive USDC amount.');
    }
    parseStellarUsdc(formatStellarUsdc(amountUnits));
    final id = newStellarJobId();
    await _db
        .into(_db.stellarJobs)
        .insert(
          StellarJobsCompanion.insert(
            id: id,
            client: client,
            worker: worker,
            amountUnits: amountUnits,
            stage: StellarJobStage.draft,
          ),
        );
    return id;
  }

  Future<void> saveSnapshot(StellarJobSnapshot job) =>
      _db.transaction(() async {
        final local = await get(job.id);
        if (local != null) {
          if (local.client != job.client ||
              local.worker != job.worker ||
              local.amountUnits != job.amountUnits) {
            throw const FormatException('The Stellar escrow terms changed.');
          }
          if (local.stage.index > job.stage.index) return;
          if (local.escrowAddress != null &&
              local.escrowAddress != job.escrowAddress) {
            throw const FormatException(
              'The Stellar escrow does not match this job.',
            );
          }
        }

        final values = StellarJobsCompanion(
          id: Value(job.id),
          client: Value(job.client),
          worker: Value(job.worker),
          amountUnits: Value(job.amountUnits),
          escrowAddress: Value(job.escrowAddress),
          stage: Value(job.stage),
          createHash: Value(job.transactionHashes[StellarJobAction.create]),
          fundHash: Value(job.transactionHashes[StellarJobAction.fund]),
          deliverHash: Value(job.transactionHashes[StellarJobAction.deliver]),
          approveHash: Value(job.transactionHashes[StellarJobAction.approve]),
          releaseHash: Value(job.transactionHashes[StellarJobAction.release]),
          payoutUnits: Value(job.payoutUnits),
          updatedAt: Value(DateTime.now()),
        );
        await _db.into(_db.stellarJobs).insertOnConflictUpdate(values);
        final pending = local?.pendingHash;
        if (pending != null && job.transactionHashes.containsValue(pending)) {
          await clearPending(job.id, pending);
        }
      });

  Future<bool> savePending({
    required String id,
    required StellarJobAction action,
    required String hash,
    required String signedXdr,
  }) async =>
      await (_db.update(_db.stellarJobs)..where(
            (row) =>
                row.id.equals(id) &
                row.stage.equalsValue(action.requiredStage) &
                row.pendingHash.isNull(),
          ))
          .write(
            StellarJobsCompanion(
              pendingAction: Value(action),
              pendingHash: Value(hash),
              pendingSignedXdr: Value(signedXdr),
            ),
          ) ==
      1;

  Future<void> clearPending(String id, String hash) async {
    await (_db.update(
      _db.stellarJobs,
    )..where((row) => row.id.equals(id) & row.pendingHash.equals(hash))).write(
      const StellarJobsCompanion(
        pendingAction: Value(null),
        pendingHash: Value(null),
        pendingSignedXdr: Value(null),
      ),
    );
  }
}
