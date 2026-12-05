# ClockIn on Stellar Testnet

For the in-app payment flow, use the [Android Stellar Testnet walkthrough](STELLAR_ANDROID_TESTNET.md).

The assessment below records the December 4, 2026 browser prototype, based on the committed `dev` snapshot `075c9faade5033d500fefb7229a7813a21ef19b1`.

## Proposed first release

Add a Stellar Testnet payment option for a freelance job with one deliverable and one payout. A client funds test USDC, the worker marks the work ready, the client approves and releases payment, and ClockIn displays a receipt that links to the confirmed Stellar transaction. Use Trustless Work’s single-release Soroban escrow for the first implementation. Start with a browser companion signed by Freighter. Once that flow works with two wallets, use the Android app to open the same escrow and display its receipt. [Trustless Work API](https://docs.trustlesswork.com/trustless-work/api-rest/introduction) · [Freighter Soroban signing](https://developers.stellar.org/docs/build/guides/freighter/sign-soroban-xdrs)

Drips lists [Trustless Work’s Soroban escrow](https://www.drips.network/wave/orgs/b0bdf3c9-7382-4fc9-a783-242ce2cb6d27) and [TalentTrust’s freelancer escrow](https://www.drips.network/wave/stellar/repos?filters=eyJvcmdJZCI6IjcwZjljYjM0LTViMTktNDA3YS1hOTJkLWVkZmRiZjFkNDhhOCJ9) among approved projects. That’s precedent for the use case. ClockIn still needs its own approval. Ask the organizer whether they would review an Android app with a Stellar Testnet companion and which repository they would prefer to see. The documented application path uses a public GitHub organization repo and the Drips Wave GitHub App. [Maintainer onboarding](https://docs.drips.network/wave/maintainers/participating-in-a-wave/) · [Wave terms](https://docs.drips.network/wave/terms-and-rules/)

## Integration points in ClockIn

| Existing code | Proposed change |
| --- | --- |
| [`WalletAdapter`](../app/lib/core/solana/wallet_adapter.dart) and [`WalletState`](../app/lib/core/providers/app_providers.dart) use Solana Mobile Wallet Adapter and Solana public keys. | Use a separate Stellar signer. Prove unsigned XDR signing with Freighter in a browser first. Verify the account and Testnet passphrase before signing. Evaluate Android wallet handoff with the exact wallet and signing method separately. The Soneso Flutter SDK is a candidate for RPC reads and XDR decoding. |
| [`ContractService`](../app/lib/core/solana/contract_service.dart), [`ContractRepository`](../app/lib/core/database/contract_repository.dart), and the [create form](../app/lib/features/contracts/create_contract_screen.dart) assume Solana addresses, program accounts, or token mints. | Add a small Stellar module for escrow status and receipts. Use the Stellar network and escrow contract ID to identify a record. Store the Stellar asset issuer, SAC ID, and amount in integer base units. Start with a read-only route in Flutter before integrating any signing or persisting Stellar escrows alongside Solana records. |
| [`ReleaseAndReviewModal`](../app/lib/features/contracts/release_and_review_modal.dart) calls the [Anchor program](../program/programs/reputation/src/lib.rs) for atomic release and review. | Model milestone completion, approval, and release as separate actions. Show a payment receipt once the release is confirmed. A future Stellar reputation feature can bind a review to a confirmed release. Treat it as a separate design decision if atomic settlement and review are required. |
| [Wallet key attestation](../app/lib/core/services/key_attestation_service.dart) verifies a Solana base58 address for encrypted chat and delivery. | Use a neutral milestone label and sample deliverable for the first demo. Design a Stellar-specific account-ownership proof before enabling chat or encrypted delivery for Stellar wallets. Keep real contract terms, files, and personal information off the public ledger. |

[Soneso Flutter SDK](https://github.com/Soneso/stellar_flutter_sdk) · [Stellar wallet interface](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0043.md) · [Trustless Work escrow lifecycle](https://docs.trustlesswork.com/trustless-work/introduction/technology-overview/escrow-lifecycle)

## Build and acceptance checklist

The [browser companion](../stellar/server.mjs) uses the Trustless Work Core API on Testnet with its v1 single-release contract routes. It builds the five Soroban actions and waits for ledger confirmations. The [Android receipt screen](../app/lib/features/settings/stellar_receipt_screen.dart) checks the release via the companion’s [release verifier](../stellar/verify-release.mjs). The live sign-off uses a funded two-wallet job and a key for the current Core API. [Trustless Work Core API](https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/introduction)

1. **Prove the two-wallet flow on Testnet.** Fund the client’s wallet with test USDC and both wallets with test XLM for fees. Set up the applicable USDC trustlines. Use the client as approver and release signer and the worker as service provider and receiver. Check the roles returned by the deployed escrow, including the platform and dispute-resolver addresses. Store the contract ID, successful transaction hashes, and balance changes for fund and release. [Role definitions](https://docs.trustlesswork.com/trustless-work/introduction/technology-overview) · [Testnet assets](https://developers.circle.com/stablecoins/usdc-contract-addresses)
2. **Build a small contributor-runnable companion.** Keep the Trustless Work API key server-side. The user signs unsigned XDR with their own wallet. Check that the operation, account, network, contract, amount and receiver match the action shown to the user. Confirm the transaction through Stellar RPC and verify the resulting escrow state. A timeout or `NOT_FOUND` during polling keeps the UI pending while it reconciles the existing hash. Include a reproducible setup with sample data because Stellar Testnet resets periodically. [Trustless Work developer guide](https://docs.trustlesswork.com/trustless-work/introduction/developer-resources) · [Stellar RPC transaction status](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getTransaction) · [Stellar Testnet resets](https://developers.stellar.org/docs/networks)
3. **Show the receipt in ClockIn.** Display `Stellar Testnet`, the asset and amount, parties, escrow status, and the release transaction. Only mark a receipt paid after verifying the release. Reopening a receipt makes read-only requests. Use fixtures to test pending, released, and failed states, then exercise the Android flow alongside the two signed wallets.
4. **Prepare the Wave application.** Link the public repo, setup guide, short screen recording, Testnet contract and successful transactions, and three issues for follow-on work. Suggested issues are adding shareable Testnet receipts, documenting missing-trustline recovery in the demo, and testing reconciliation after app restart. Scope each issue to code and tests a contributor can run with their own test wallets. [Drips issue guide](https://www.drips.network/blog/posts/creating-meaningful-issues)

Keep this milestone on Testnet. Before any mainnet release, document who can resolve a dispute, how funds can be recovered from an abandoned job, and how fees affect the final payout. Verify these flows with the configured provider. A native Soroban contract is a second option if ClockIn needs bilateral disputes and atomic settlement with reputation on Stellar. That approach gives ClockIn control over both rules and adds responsibility for contract authorization, storage lifetime, deployment, and security review. [Trustless Work release rules](https://docs.trustlesswork.com/trustless-work/api-rest/deploy/release-funds) · [Soroban storage and archival](https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage)

## Run the browser prototype

1. Create a key in the [current Trustless Work Backoffice](https://backoffice.trustlesswork.com/) and set `CLOCKIN_TRUSTLESS_WORK_API_KEY` in the server process environment. The server listens on loopback. If you have independently confirmed the provider’s current Testnet factory ID, set `CLOCKIN_STELLAR_FACTORY` to pin it.
2. From the repository root, run `npm --prefix stellar start`. If the key is in a local environment file, use `node --env-file=/absolute/path/to/clockin-testnet.env stellar/server.mjs`. Open `http://127.0.0.1:8787` in a browser with the Varial (Freighter) extension on Stellar Testnet. Set up two test accounts with XLM for fees and trustlines for Circle’s Testnet USDC. The client needs enough test USDC to fund the agreement. [Testnet token setup](https://docs.trustlesswork.com/trustless-work/introduction/stellar-and-soroban-the-backbone-of-trustless-work/testnet-tokens)
3. Enter the two public accounts and the amount. Sign create and fund as the client, mark delivery ready as the worker, and sign approval and release as the client. If a request is interrupted, reopen the same page and check or retry the saved transaction. This demo stores one job per browser profile. The client holds the platform and dispute-resolver roles for this Testnet scenario.
4. Verify the release against the expected net payout after fees. Copy the resulting receipt reference into Android. For a local Android debug session, run `adb reverse tcp:8787 tcp:8787`, then from `app/` run `flutter run --dart-define=CLOCKIN_STELLAR_RECEIPT_URL=http://127.0.0.1:8787`. Open **Settings → Verify a Stellar receipt**, paste the reference, and verify it again. The setting appears in builds that specify a companion URL.

## Draft Wave issues

| Issue | Acceptance criteria |
| --- | --- |
| Share Stellar Testnet receipts from Android | Share a verified receipt and explorer link through the Android share sheet. Pending, failed, and mismatched references have no share action. Cover both cases in a widget test. |
| Show USDC trustline readiness before funding | Show separate trustline and balance checks for the client and worker, using the Testnet issuer. Include fixtures for a missing trustline, insufficient balance, and RPC unavailability. |
| Recover a pending escrow from its transaction hash | Restore the job from a verified transaction reference and show its confirmed step after browser data is cleared. Reject an unrelated transaction, and keep a pending or failed transaction out of later stages. |

## Run the release verifier

Use Node.js 22.13 or later and Stellar CLI 27.1.0 on `PATH`. From the repository root, run `npm --prefix stellar ci` and `npm --prefix stellar test` to exercise the fixtures. After releasing a funded Testnet escrow, replace the placeholders in the command with the transaction hash, escrow contract ID, worker’s Stellar account, and expected net payout in USDC base units. For example, enter `10000000` for an expected payout of 1 USDC.

```bash
npm --prefix stellar run verify-release -- '<hash>' '<escrow-contract-id>' '<worker-account>' '<net-base-units>'
```

Use the expected payout from the escrow terms and fees. The verifier covers a direct `release_funds` invocation with one transfer to a regular Stellar account (`G…`). Only `verified` confirms payment. `unconfirmed` means the RPC did not find the hash within its available history. [Trustless Work contract reference](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar/blob/single-release-develop/docs/CONTRACT_REFERENCE.md) · [Stellar asset events](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0067.md)

To try the Android receipt check without an API key, paste this reference while the RPC still retains the public Testnet transaction.

```json
{
  "hash": "0c7e885b0519c04bcd16590fe300a5555425f2752e6172bf4c002f213aeaa864",
  "escrow": "CC4HZUG2C6J3M5NADSX5XEEKBLPBGI2IVHE54YS2DAIBJVL3I2XBBKSH",
  "worker": "GBGBCAHQCRT2FM2DNKEULLIMMRE5BAGCLR7RO4I7BEFAXFVRCXN2Q5UJ",
  "amount": "19940000"
}
```

## What was verified

The separate checkout matched the original committed `dev` tree before the Stellar work started. Stellar CLI `27.1.0` derived the Testnet SAC below from Circle’s published Testnet issuer. The same derivation with the Mainnet network produced a different contract ID. The verifier checked a public Trustless Work release that paid 1.994 test USDC and emitted a separate fee transfer. This transaction came from public Testnet activity. The ClockIn browser test used simulated wallet and network responses, and the live ClockIn job still needs a Testnet API key and two funded accounts. [Public verification transaction](https://stellar.expert/explorer/testnet/tx/0c7e885b0519c04bcd16590fe300a5555425f2752e6172bf4c002f213aeaa864)

- `npm --prefix stellar test` passed nine tests covering transaction preparation, amount and signer checks, the provider’s transaction hash, replay of a pending submission, confirmation, and payment verification.
- `flutter analyze lib/ test/` passed. `flutter test` passed 177 tests, including the verified, pending, and mismatched receipt states.
- The five-step browser smoke test exercised wallet role switching, retry after a page reload, and receipt export. A separate live check through the Android receipt HTTP endpoint verified the public release and rejected a different expected amount.
- A live Core API check authenticated a Backoffice API key and built an unsigned create transaction through the local companion. The envelope and its Testnet hash matched ClockIn’s checks.

```bash
stellar contract id asset --network testnet \
  --asset USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5
# CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA
```
