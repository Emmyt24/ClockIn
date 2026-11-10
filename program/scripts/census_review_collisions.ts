import * as anchor from "@coral-xyz/anchor";
import { Program, AnchorProvider, Wallet } from "@coral-xyz/anchor";
import { Connection, Keypair } from "@solana/web3.js";
import idl from "../target/idl/reputation.json";

// Read-only: no signing, no transactions.
async function main() {
  const url = process.env.RPC_URL ?? "https://api.devnet.solana.com";
  const provider = new AnchorProvider(new Connection(url, "confirmed"), new Wallet(Keypair.generate()), {});
  const program = new Program(idl as any, provider);

  const reviews = await (program.account as any).review.all();
  const escrows = await (program.account as any).escrowContract.all();
  const byKey = new Map<string, any>(
    escrows.map((e: any) => [`${e.account.worker.toBase58()}:${e.account.contractId}`, e.account]),
  );

  const rows = reviews.map((r: any) => {
    const e = byKey.get(`${r.account.worker.toBase58()}:${r.account.jobId}`);
    const kind = !e
      ? "legacy-standalone"
      : e.employer.equals(r.account.reviewer)
        ? "escrow-backed"
        : "COLLISION-wrong-reviewer";
    return { jobId: r.account.jobId, worker: r.account.worker.toBase58(), kind, status: e ? Object.keys(e.status)[0] : "-" };
  });

  const blocked = rows.filter((r: any) => r.kind === "COLLISION-wrong-reviewer");
  const counts: Record<string, number> = {};
  rows.forEach((r: any) => (counts[r.kind] = (counts[r.kind] ?? 0) + 1));
  console.log(`reviews=${reviews.length} escrows=${escrows.length}`, counts);
  console.table(rows.filter((r: any) => r.kind !== "escrow-backed"));
  console.log(blocked.length ? `BLOCKING: ${blocked.length} contract(s) have a stranger-created review` : "No active-contract collisions.");
  process.exitCode = blocked.length ? 1 : 0;
}
main();
