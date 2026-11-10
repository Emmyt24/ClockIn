import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:clockin/core/database/app_database.dart';

void main() {
  late AppDatabase db;

  setUp(() {
    db = AppDatabase(NativeDatabase.memory());
  });

  tearDown(() async {
    await db.close();
  });

  test('WorkerProfile can be inserted and queried in Drift', () async {
    await db.into(db.workerProfiles).insert(
      WorkerProfilesCompanion.insert(
        address: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
        totalJobs: 5,
        ratingSum: BigInt.from(24),
        createdAt: BigInt.from(1690000000),
      ),
    );

    final profiles = await db.select(db.workerProfiles).get();
    expect(profiles.length, 1);
    expect(profiles.first.address, '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM');
    expect(profiles.first.totalJobs, 5);
    expect(profiles.first.ratingSum, BigInt.from(24));
  });

  test('migration from schema v10 to v14 executes cleanly without duplicate columns', () async {
    final migrator = db.createMigrator();
    // Simulate upgrading an existing v10 database to v14
    await db.migration.onUpgrade(migrator, 10, 14);

    // Verify both tables and columns exist and can be queried
    final submissions = await db.select(db.deliverableSubmissions).get();
    expect(submissions, isEmpty);

    final keys = await db.select(db.userEncryptionKeys).get();
    expect(keys, isEmpty);
  });

  test('upgrade to v14 drops the legacy draft_reviews table', () async {
    await db.customStatement('CREATE TABLE draft_reviews (id INTEGER PRIMARY KEY)');
    await db.migration.onUpgrade(db.createMigrator(), 13, 14);

    final rows = await db.customSelect(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='draft_reviews'",
    ).get();
    expect(rows, isEmpty);
  });

  test('PRAGMA table_info can be queried via customSelect', () async {
    final rows = await db.customSelect('PRAGMA table_info("worker_profiles")').get();
    final columnNames = rows.map((r) => r.read<String>('name')).toList();
    expect(columnNames, contains('address'));
  });
}
