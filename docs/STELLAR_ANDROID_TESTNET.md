# ClockIn Stellar Testnet on Android

Use two separate Varial accounts on Stellar Testnet. Use two Android phones
or switch between the client and worker accounts on one phone. Both accounts need test XLM and a
trustline for Circle’s Testnet USDC. The client also needs enough test USDC to
fund the job. [Trustless Work Testnet token setup](https://docs.trustlesswork.com/trustless-work/introduction/stellar-and-soroban-the-backbone-of-trustless-work/testnet-tokens)

## Configure the escrow API

Run Node.js 22.13 or newer and install the Stellar CLI on the host. Use a
Testnet Trustless Work API key, a persistent writable directory for the SQLite
database, and a TLS certificate trusted by the Android phone for the HTTPS
host. The API uses a single server process and binds to loopback by default.
The WalletConnect Project ID belongs in the Android build. Set the Trustless
Work API key in the server environment.

```sh
npm --prefix stellar ci
export CLOCKIN_MOBILE_ORIGIN=https://YOUR_TESTNET_API_HOST:8443
export CLOCKIN_MOBILE_DB=/absolute/path/clockin-stellar.sqlite
export CLOCKIN_MOBILE_TLS_KEY=/absolute/path/tls-key.pem
export CLOCKIN_MOBILE_TLS_CERT=/absolute/path/tls-fullchain.pem
export CLOCKIN_MOBILE_PORT=8443
export CLOCKIN_STELLAR_FACTORY=CDHAZ2RTE2MDHYQQ7NATF5IVKIFVGLX6FHJ66OPK6MUXBSTRRXFXJ6QB
# Set CLOCKIN_TRUSTLESS_WORK_API_KEY in the server environment.
npm --prefix stellar run start:mobile
```

Include the port in the origin if Android calls it directly. The listed
factory matched the provider’s unsigned Testnet create transaction during
development. Confirm its value with Trustless Work when configuring a new
Testnet deployment. Put the payment API on a development host reachable
from the test phones. For direct access, set CLOCKIN_MOBILE_BIND to that host’s
reachable interface. The job database must persist across server restarts
so outstanding signed transactions can be checked and retried.
Wallets sign a fresh sign-in challenge after a server restart.

For a terminal-only TLS check, start the server with a certificate whose
subject alternative name includes localhost, set the origin to
https://localhost:8443, and use its issuing CA explicitly.

```sh
curl --cacert /absolute/path/dev-ca.pem \
  --header 'Content-Type: application/json' \
  --data '{"wallet":"G_REPLACE_WITH_A_TESTNET_PUBLIC_ADDRESS"}' \
  https://localhost:8443/mobile/v1/auth/challenge
```

## Build and run Android

```sh
cd app
flutter run \
  --dart-define=CLOCKIN_WALLETCONNECT_PROJECT_ID=YOUR_PROJECT_ID \
  --dart-define=CLOCKIN_STELLAR_API_URL=https://YOUR_TESTNET_API_HOST:8443
```

1. On the client’s phone, open **Contracts → New Contract → Pay with Stellar USDC**. Connect Varial on Testnet, enter the worker address and proposed amount, and check both wallets.
2. Tap **Create escrow** and sign the ClockIn sign-in message and the Stellar transaction when prompted. Wait for **Ready to fund**. Tap **Fund escrow** and approve the next wallet request. Wait for **Funded**, then copy the escrow address and share it with the worker.
3. On the worker’s phone, open **Contracts → Stellar jobs**, connect Varial with the worker wallet, and open the shared escrow address. Deliver the work through the agreed channel and tap **Mark work ready**. Confirm **Ready for review**.
4. On the client’s phone, tap **Check status** to load the confirmed delivery. Tap **Approve delivery**, then **Release payment** after approval confirms. Check the **Verified payout** section and open the Stellar explorer link to confirm the net USDC transfer and any fee.
5. Repeat on a separate test job and decline a signature. Confirm ClockIn still shows the last confirmed stage. For recovery, close ClockIn with a pending transaction, reopen the saved job, reconnect the same wallet, and tap **Check status**. Confirm the transaction keeps the same hash and the payment occurs once.

## Record the device run

Add the Android and Varial versions for both phones, the escrow address, five
public transaction links from the job’s history, the worker’s verified
payout, and the results of the decline and restart checks to
[issue #10](https://github.com/StellarRep/ClockIn/issues/10).
Record the public wallet addresses and transaction references only.

## Live HTTPS API smoke test

Two disposable Stellar Testnet wallets executed all five actions through
ClockIn’s authenticated HTTPS API. The release verifier confirmed a worker
payout of 1.994 USDC from 2 USDC held in escrow, with a separate 0.006 USDC
protocol fee. The Varial and Android walkthrough is tracked in issue #10.

[Testnet escrow](https://stellar.expert/explorer/testnet/contract/CBX73LUUWBJP4YUG67N4G5Q72RRLDL6MN3FY42ZUDQPU6W5VVNNZQ7V2)

| Action | Stellar Testnet transaction |
| --- | --- |
| Create | [a1402aed](https://stellar.expert/explorer/testnet/tx/a1402aed1837478c0db2e11737f42b97a23bbc9e6a8f3d544e3c03b6ac60dc9c) |
| Fund | [fea2abcd](https://stellar.expert/explorer/testnet/tx/fea2abcdffdfa18f0b43e371f71195deca4278bdca4dc0360345f3ac158b4979) |
| Mark ready | [096de03c](https://stellar.expert/explorer/testnet/tx/096de03c6d51626bf137b9540bd9e964847cdcef36f9c918e320232312ad5114) |
| Approve | [3732335c](https://stellar.expert/explorer/testnet/tx/3732335c41a0734eca837ba49e386c8b764cad7bc961d7c7a192dabd734235a9) |
| Release | [f72c48ca](https://stellar.expert/explorer/testnet/tx/f72c48cac23992eb78f20396d08655c1551a6bce0cd88f2414332b71f37e4036) |
