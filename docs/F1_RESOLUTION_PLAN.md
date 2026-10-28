# F1 resolution plan: remove standalone reviews

Status: Proposed

Decision: Resolve F1 with Option A — remove `submit_review` and make escrow settlement the only path that creates an on-chain reputation review.

## Decision summary

The current product architecture defines reviews as escrow-backed settlement records. `release_and_review` and `release_and_review_token` already create the `Review` PDA and update the worker's reputation atomically. The standalone `submit_review` path contradicts that model, permits fabricated reputation, and can pre-create the PDA required by a future contract settlement.

Option B, retaining standalone reviews as an "unverified" type, is rejected because the current program and client have no review-type or verification field. It would require a second account model, new indexing behavior, new UI semantics, and new aggregate-score rules while still leaving historical aggregate data polluted.

## Current implementation evidence

- [`submit_review`](../program/programs/reputation/src/lib.rs) validates only rating, job ID length, and self-review status. It does not validate an escrow contract, funding, completion, or payment.
- `submit_review` increments `WorkerProfile.total_jobs` and `rating_sum` directly.
- [`SubmitReview`](../program/programs/reputation/src/lib.rs) derives reviews from `[b"review", worker, job_id]`.
- [`ReleaseAndReview`](../program/programs/reputation/src/lib.rs) and `ReleaseAndReviewToken` derive reviews from the same namespace, using `contract_id` as `job_id`.
- The Flutter standalone flow is wired through [`submit_review_screen.dart`](../app/lib/features/reviews/submit_review_screen.dart), [`reputation_service.dart`](../app/lib/core/solana/reputation_service.dart), [`reputation_repository.dart`](../app/lib/core/database/reputation_repository.dart), and [`program_instructions.dart`](../app/lib/core/solana/program_instructions.dart).
- The application already has the intended replacement flow in [`release_and_review_modal.dart`](../app/lib/features/contracts/release_and_review_modal.dart).
- The architecture documentation already states that reviews are generated as a side effect of escrow settlement in [`ARCHITECTURE.md`](ARCHITECTURE.md).

## Scope and non-goals

### In scope

- Stop all future standalone review writes.
- Prevent third parties from pre-occupying future settlement review PDAs through the removed instruction.
- Remove the standalone review UI and client transaction path.
- Preserve escrow-backed review accounts and their existing PDA layout.
- Verify the SOL and token settlement paths after upgrade.

### Non-goals

- Do not add a second unverified review type.
- Do not change the existing `Review` account layout or PDA seed namespace.
- Do not silently rewrite historical review accounts.
- Do not claim that existing Devnet aggregate totals are clean without a separate data reconciliation effort.

## Implementation plan

### 1. Program changes

Modify `program/programs/reputation/src/lib.rs`:

- Delete the `submit_review` instruction.
- Delete the `SubmitReview` account context.
- Remove error variants that become unused, after compilation confirms they have no other callers.
- Keep `Review`, `WorkerProfile`, `MAX_JOB_ID_LEN`, and the existing `"review"` PDA namespace because settlement still uses them.
- Leave `release_and_review` and `release_and_review_token` as the only review-producing instructions.

Regenerate the Anchor IDL and generated TypeScript types. The generated IDL must no longer expose `submitReview`.

### 2. Flutter changes

Remove the standalone transaction path:

- Delete `ProgramInstructions.submitReview` and its discriminator.
- Delete `ReputationService.submitReview`.
- Delete `ReputationRepository.submitReview`.
- Remove `SubmitReviewScreen` from the main navigation.
- Remove the standalone “Submit Review” tab and the lookup-to-standalone-review callback.
- Replace any “Leave a review” action with a contract-oriented action or explanatory copy indicating that ratings are created during settlement.
- Keep the rating and review-note experience in `ReleaseAndReviewModal`.

`DraftReviews` exists only for the standalone flow. Remove it, its repository methods, provider, Drift migration handling, and tests unless a later product decision explicitly repurposes it for settlement drafts.

Keep the `Reviews` cache because it remains required for escrow-backed reviews.

### 3. Documentation changes

Update these documents to remove standalone review claims:

- [`SECURITY_FINDINGS.md`](SECURITY_FINDINGS.md): record Option A as the F1 decision and link this plan.
- [`ARCHITECTURE.md`](ARCHITECTURE.md): remove the backward-compatibility description of `submit_review` and state that all new reviews are escrow-backed.
- [`PROGRAM_SPEC.md`](PROGRAM_SPEC.md): remove the standalone instruction and its test requirements.
- [`program/README.md`](../program/README.md): remove `submit_review` from the instruction and test tables.
- [`APP_SPEC.md`](APP_SPEC.md): remove the standalone review screen, tab, and draft workflow.
- [`STATUS.md`](STATUS.md): document that historical Devnet reviews and aggregate totals may include legacy standalone data.
- [`DEPLOYED.md`](../program/DEPLOYED.md) and [`VERIFICATION.md`](VERIFICATION.md): record the upgraded program artifact, slot, hash, and post-upgrade checks.

## Historical Devnet data policy

Removing the instruction prevents future corruption but cannot reliably distinguish old standalone reviews from settlement reviews because both use the same `Review` account layout and PDA namespace.

Before deployment, perform a read-only Devnet census:

1. Fetch all `Review` accounts.
2. Fetch all `EscrowContract` accounts.
3. Match each review by worker and `job_id`/`contract_id`.
4. Classify each review as escrow-backed, legacy standalone, or a collision with an active contract.

If there are no active-contract collisions:

- Preserve historical accounts for read compatibility.
- Treat unmatched reviews as legacy data.
- Do not use existing aggregate totals as proof that all historical jobs were settled.

If an active contract's settlement review PDA is already occupied, stop the deployment until that contract has an explicitly reviewed repair path. Normal settlement will continue to fail for that contract even after `submit_review` is removed.

Cleaning historical aggregate totals is a separate migration project. It would require a carefully designed reconciliation mechanism or a new profile version; it should not be hidden inside this security fix.

## Test plan

### Anchor program tests

- Remove standalone review success tests.
- Add a regression test that sends the old `submit_review` discriminator and confirms the upgraded program rejects it.
- Verify SOL settlement creates exactly one review and increments the worker profile exactly once.
- Verify token settlement creates exactly one review and increments the worker profile exactly once.
- Verify the settlement review contains the employer as reviewer and the contract ID as job ID.
- Verify a third party cannot create a future settlement review PDA through the removed path.

### Flutter tests

- Remove tests for `ProgramInstructions.submitReview`.
- Remove standalone review service/repository tests.
- Update navigation tests to confirm there is no standalone review tab.
- Update lookup tests so they do not offer a standalone review action.
- Preserve and strengthen `ReleaseAndReviewModal` and contract settlement tests.

## Deployment sequence

1. Record the Option A decision and this migration policy.
2. Run the Devnet review/contract census and resolve any active PDA collisions.
3. Remove the program instruction and regenerate the IDL.
4. Remove the Flutter standalone flow and obsolete draft-review code.
5. Run the complete Anchor and Flutter test suites.
6. Build the program and record the binary hash.
7. Upgrade the existing Devnet program through the private RPC workflow.
8. Confirm the old instruction fails on Devnet.
9. Run verified SOL and token settlement transactions.
10. Confirm review accounts remain readable and settlement totals update correctly.
11. Update deployment and verification documents.
12. Rerun the security review and dependency scan.

## Acceptance criteria

- `submit_review` is absent from the Rust program, generated IDL, Flutter instruction builders, services, repositories, and UI.
- An old standalone transaction is rejected by the upgraded program.
- A third party cannot pre-create a future contract's settlement review PDA.
- SOL `release_and_review` passes and creates the expected review.
- Token `release_and_review_token` passes and creates the expected review.
- Existing escrow-backed review reads continue to work.
- The application no longer claims that legacy unmatched reviews are escrow-backed.
- Devnet deployment records contain the new slot and program hash.
- The follow-up security review confirms F1 is closed.
