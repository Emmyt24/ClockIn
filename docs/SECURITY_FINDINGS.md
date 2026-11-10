# Security findings and fix plan

Source: automated security review of commit `b75e2ea`, run 12 October 2026 (`ClockIn-security-audit-report.md`). The report flagged 41 items in the project's code and 2 in its "packages" section, and said none had been verified. Each item below was checked against the code on 25 October 2026.

## Latest security audit — 28 October 2026

The follow-up review confirmed the existing F1, F2 and F4 findings below and found no additional actionable issues. The original audit report referenced by the earlier review is not present in the repository; this section records the independently verified evidence from the current worktree.

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟡 MEDIUM | `program/programs/reputation/src/lib.rs` | 40-67 | `submit_review` accepts any non-worker wallet and any unused job ID without proving a funded, completed or settled escrow contract, allowing fabricated reviews to inflate or degrade reputation totals. | 10/10 |
| 2 | 🟠 HIGH | `program/programs/reputation/src/lib.rs` | 711-744, 748-753, 814-820, 1644-1652, 1657-1674, 1694-1711 | Juror vote and ruling instructions do not enforce `JURY_ENABLED`; pre-disable dispute cases can therefore still be voted on or executed while arbitration is globally disabled. | 8/10 |
| 3 | 🟡 MEDIUM | `.github/workflows/tests.yml` | 17-18, 32-38, 42 | CI uses mutable GitHub Action tags and an unpinned global `firebase-tools` installation, leaving the workflow exposed to upstream tag or package compromise. | 8/10 |

### Audit follow-up

- **F1:** The standalone-review flaw remains unresolved. It also permits a third party to pre-create the PDA used by `release_and_review` for a live contract, blocking the normal release path for that contract.
- **F2:** `docs/STATUS.md` acknowledges that pre-switch cases may remain actionable. Add the feature gate to every vote and ruling instruction, invalidate or migrate pre-disable cases, and test each path while arbitration is disabled.
- **F4:** Pin every third-party action to an immutable commit SHA and install a reviewed, explicitly pinned `firebase-tools` version.
- **Audit coverage:** The dependency vulnerability scan was not confirmed as part of this follow-up and should be rerun after remediation.

Branch for this work: `dev`.

## Summary

| Verdict | Count | Items |
|---|---|---|
| Real problem, fix in the program | 1 (plus 1 found during triage) | F1 `submit_review`; F2 jury gating |
| Real, fix outside the code | 2 | F3 Firebase key restrictions; F4 CI action pinning |
| Low priority | 2 | F5 licence field; F6 web3.js v1 in scripts |
| Not a problem (false positive) | 37 | Listed under "Dismissed findings" |
| Not checked by the review | 1 | F7 dependency vulnerability scan did not run |

Program changes (F1, F2) need a rebuild, new tests and a Devnet redeploy. Everything else can be done without touching the deployed program.

## F1. `submit_review` accepts reviews with no contract behind them

**Report:** finding 3 (High). **Confirmed.** It is worse than the report states.

**Where:** `program/programs/reputation/src/lib.rs`, `submit_review` (line 40) and its accounts `SubmitReview` (line 1188).

**What is wrong:**

1. **Reputation can be faked.** Any wallet can call `submit_review` for any registered worker, with any job ID and any rating. Each call adds 1 to the worker's `total_jobs` and the rating to `rating_sum`, which are the figures the app shows as the worker's reputation. The only checks are that the rating is 1 to 5 and that the reviewer is not the worker. Nothing links the review to a funded or settled contract. This contradicts the project's main claim that every review is backed by a settled payment.
2. **A stranger can block a contract's release (found during triage, not in the report).** `submit_review` creates its review account at the address derived from `["review", worker, job_id]` (line 1201). `release_and_review` and `release_and_review_token` create theirs at `["review", worker, contract_id]` (lines 1317 and 1480), the same formula. Contract IDs are public on-chain. Anyone can call `submit_review` with a live contract's ID as the job ID, which occupies that address. The client's `release_and_review` then fails because its `init` finds the account already exists. Funds are not lost (a dispute can still settle the contract), but the normal release path for that contract is blocked by a third party, and the worker gets a review the client never wrote.

**Who uses it:** the program tests (`program/tests/reputation.ts`, two calls) and the app's standalone review flow: `features/reviews/submit_review_screen.dart` → `core/database/reputation_repository.dart` → `core/solana/reputation_service.dart` → `core/solana/program_instructions.dart`.

**Options:**

| Option | What changes | Trade-off |
|---|---|---|
| A. Remove `submit_review` (recommended) | Delete the instruction and its accounts. Reviews come only from `release_and_review` and `release_and_review_token`. Remove or repurpose the app's standalone review screen. | Simplest, and makes "every review is backed by a settled payment" true. Loses the standalone review feature. |
| B. Keep it as an unverified review | Change its address prefix (for example `["standalone_review", ...]`) so it can never collide with contract reviews, and stop it changing `total_jobs` and `rating_sum`. Show these reviews as "unverified" in the app. | Keeps the feature. More code, and a second kind of review that the app and docs must explain. |

**Decision:** Option A. `submit_review` and its accounts are removed. See [`F1_RESOLUTION_PLAN.md`](F1_RESOLUTION_PLAN.md). Code and tests are done on `dev`. The Devnet program still has the instruction until the upgrade.

**Either way:**

- Add program tests: a stranger cannot raise a worker's totals without a settled contract; a standalone call cannot block `release_and_review` for a live contract ID.
- Note that reviews already on Devnet from the old instruction stay in the accounts. Option A leaves them readable but unable to grow. If clean totals matter, say so in `STATUS.md`.

## F2. Juror vote and ruling instructions are not individually gated

**Report:** not flagged. Found earlier and recorded in `STATUS.md`.

**Where:** `JURY_ENABLED` is checked only in `initialize_dispute_case` (line 681). `cast_juror_vote` (line 711), `execute_dispute_ruling` (line 748) and `execute_token_dispute_ruling` (line 814) have no such check.

**What is wrong:** no new juror case can be opened, so no new arbitration can start. But two juror cases were opened on Devnet before the switch-off on 8 October 2026 (`ctr-338795`, `ctr-582864`). Both contracts were later settled directly, so they are very likely inert, but the program does not guarantee it.

**Plan:** add `require!(JURY_ENABLED, ReputationError::JuryNotEnabled)` to all three instructions, with a test for each. Do it in the same redeploy as F1.

## F3. Firebase API key in the app

**Report:** "Leaked secret: gcp-api-key", twice (High), in `app/android/app/google-services.json:24` and `app/lib/firebase_options.dart:40`. Same key in both.

**Verdict:** not a leaked secret. This is Firebase's client key. It identifies the Firebase project and is meant to ship inside the app. Every installed APK contains it, so removing it from git would not hide it, and rotating it alone changes nothing. Access to data is controlled by the Firestore rules, which are tested (33 tests).

**Plan (done in Google Cloud Console, not in code):**

1. APIs & Services → Credentials → the Android key for the Firebase project.
2. Application restrictions: Android apps, package `com.clockin.clockin`, with the SHA-1 fingerprint of the signing key. Add the debug key's fingerprint now; add the release key's when one exists.
3. API restrictions: limit the key to the APIs the app uses (Cloud Firestore, Firebase Installations, Firebase Cloud Messaging).
4. Optional: turn on Firebase App Check for Firestore.
5. Record in `docs/ARCHITECTURE.md` that the key is public by design and how it is restricted, so the next scan's finding can be closed with a reason.

## F4. GitHub Actions referenced by tag

**Report:** finding 4 (Medium). **Confirmed** as a hardening gap.

**Where:** `.github/workflows/tests.yml` uses `actions/checkout@v4` (twice), `subosito/flutter-action@v2`, `actions/setup-node@v4` and `actions/setup-java@v4`.

**Plan:** pin each to the full commit hash of the current release, keeping the tag as a comment (for example `uses: actions/checkout@<sha> # v4`). Confirm CI still passes.

## F5. No licence field on the program crate

**Report:** notes section. The repository README says MIT, but `program/programs/reputation/Cargo.toml` has no `license` field.

**Plan:** add `license = "MIT"` to the crate, and add a `LICENSE` file at the repo root. There is none today, so the README's "MIT" has no licence text behind it.

## F6. `@solana/web3.js` v1 in two Devnet scripts

**Report:** findings 40 and 41 (Low). `program/scripts/seed_devnet_contracts.ts` and `verify_devnet_lifecycle.ts`.

**Verdict:** scripts only, not shipped, and Anchor's TypeScript client still uses web3.js v1. No action now. Revisit if the scripts are rewritten.

## F7. The dependency vulnerability scan did not run

The report says the check for known vulnerabilities in the project's packages never started, so the report is incomplete. The Rust dependency checks did run.

**Plan:** re-run the security review after F1 to F5 are done, and confirm that the dependency scan completes this time.

## Known issues outside the audit report

Found during triage or already documented elsewhere. None of these were in the audit report. Recorded here so they are tracked with the findings.

| # | Issue | Why it matters | Fix | When |
|---|---|---|---|---|
| K1 | A single developer wallet is the program's upgrade authority, not a multisig. | One compromised key can replace the program. | Move the authority to a multisig. | Before any mainnet use |
| K2 | The release APK is signed with the debug key unless `app/android/key.properties` exists. | It cannot be published to the dApp Store or Play, and a build signed with another key cannot update it in place. | Create a release keystore and back it up. | After judging |
| K3 | Chat messages are encrypted but not individually signed. | Chat cannot be used as dispute evidence. | Sign each message. | Planned |
| K4 | `CLOCKIN_SKR_FAUCET_SEED` enables an in-app $SKR faucet. The README says never to ship it in a public build. | A faucet seed in a public build is exposed to anyone who unpacks the APK. | Confirm the submitted APK was built without the define. | Check soon |
| K5 | The Release & Review sheet says "Inscribed permanently to Arweave", but uploads go through Irys's Devnet node, which does not keep data permanently. | The app claims something it does not do. | Change the wording. | After judging, with the next app build |
| K6 | The Anchor suite is not in CI. The three juror gates added for F2 have no test. | A program regression can pass CI. The gates are untested. | Run the suite in CI. Test the gates with a pre-built `DisputeCase` account. | After the upgrade |
| K7 | `CLAUDE.md` still mentions Drift v13, `DraftReviews`, the Submit Review screen and 176 tests. One comment in `connect_wallet_screen.dart` mentions draft reviews. | Docs contradict the code. | Update the lines. | Any time |
| K8 | `VERIFICATION.md` has no USDC cancel or dispute transaction examples. | A verification path is missing. | Run and record them. | After the upgrade |
| K9 | `.agents/` and `docs/F2_AUDIT.md` are untracked and have not been reviewed. | Unknown contents could be committed by accident. | Review, then commit or delete. | Any time |

## Dismissed findings

Each of these was checked and is not a problem. The reason is recorded so the same items can be closed quickly if a re-run flags them again.

| Report finding | Why it is not a problem |
|---|---|
| 1. "Generic API key" in `app/test/key_attestation_test.dart:94` | A made-up test value: the base64 text "attackerControlledX25519KeyValue". |
| 2. Type cosplay in `read_split_proposal` | The account must be owned by this program, and `SplitProposal::try_deserialize` checks Anchor's type tag. The caller's account is also pinned to the `["split_proposal", contract_id]` address. |
| 5. Exported `MainActivity` | Android requires the launcher activity to be exported. Its only intent filter is the launcher (`MAIN` / `LAUNCHER`); there are no deep-link or other inbound filters. The `solana.wallet.ACTION_CONNECT` entry is an outgoing query for wallet apps, not something other apps can send to ClockIn. |
| 6 and 8. Review account address derived from the unsigned `worker` | `worker` is checked against `escrow_contract.worker`. The only way to occupy that address is F1. |
| 7, 9, 10, 11. Token accounts "not constrained to be distinct" | Each account is forced to a different owner: the vault token account by `associated_token::authority = vault`, the worker's by `owner == worker`, the client's by `owner == employer`. Contracts with the same client and worker are refused (`SelfContract`). The accounts cannot be the same. |
| 12 to 20. "Read before CPI and written after without reload" | The CPIs are token transfers. The SPL Token program cannot modify ClockIn's `EscrowContract` or `DisputeCase` accounts, so nothing the handler holds goes stale. |
| 21, 24 to 39. "CPI target unresolved" | The program accounts are typed `Program<'info, System>` and `Program<'info, Token>`, which Anchor verifies by address before the handler runs. |
| 22 and 23. Writable unchecked `worker` | Checked in the handler against `escrow_contract.worker` before any transfer. |
| Notes: duplicate crate versions, unmaintained `bincode` | Come from the Anchor and Solana dependency tree, not from the project's own code. Nothing to change in the project. |

## Order of work

1. ~~Decide F1: option A or B.~~ Done: option A.
2. Program changes on `dev`: F1 and F2, with new tests. All existing program tests must still pass.
3. App changes for F1: remove or rework the standalone review flow, and update its tests.
4. Rebuild, regenerate the IDL, run the full test suites, and redeploy to Devnet through a private RPC.
5. Update `VERIFICATION.md` (new slot and hash), `STATUS.md`, `program/README.md` and `DEPLOYED.md`.
6. F4 and F5 (small, can be done at any point).
7. F3 in Google Cloud Console, then document it.
8. Re-run the security review (F7) and close each finding with its reason from this page.

## Checklist

- [x] F1 decision recorded (A or B)
- [x] F1 program fix and tests
- [x] F1 app changes and tests
- [x] F2 jury gating in code. The vote and ruling instructions cannot be reached by a test while no `DisputeCase` can exist; the gate is the first statement of each handler
- [ ] Redeploy to Devnet; docs updated with the new slot and hash
- [ ] F3 key restricted in Google Cloud Console; documented
- [x] F4 actions pinned to commit hashes and firebase-tools pinned to 15.34.1 (CI result pending until pushed)
- [x] F5 licence field and LICENSE file added
- [ ] K1 to K9 triaged (see "Known issues outside the audit report")
- [ ] F7 security review re-run with the dependency scan completing

## Devnet census before the upgrade (10 November 2026)

`program/scripts/census_review_collisions.ts` (read-only) fetched every `Review` and `EscrowContract` account from Devnet. It found 12 reviews and 24 escrow contracts. All 12 reviews match an escrow contract for the same worker and were written by that contract's employer. No standalone-only reviews exist and no live contract has its review address occupied, so the upgrade is not blocked.
