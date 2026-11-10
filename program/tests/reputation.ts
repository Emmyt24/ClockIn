import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PublicKey, Keypair, SystemProgram, LAMPORTS_PER_SOL, Transaction, TransactionInstruction } from "@solana/web3.js";
import { createHash } from "crypto";
import { expect } from "chai";
import { Reputation } from "../target/types/reputation";

describe("reputation", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.Reputation as Program<Reputation>;

  const worker = Keypair.generate();
  const reviewer = Keypair.generate();

  // PDA helper
  const findWorkerProfilePda = (workerPubkey: PublicKey): [PublicKey, number] => {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("worker"), workerPubkey.toBuffer()],
      program.programId
    );
  };

  const findReviewPda = (workerPubkey: PublicKey, jobId: string): [PublicKey, number] => {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("review"), workerPubkey.toBuffer(), Buffer.from(jobId)],
      program.programId
    );
  };

  before(async () => {
    // Fund test keypairs directly from provider wallet (500M SOL on test validator)
    const tx = new anchor.web3.Transaction().add(
      SystemProgram.transfer({
        fromPubkey: provider.wallet.publicKey,
        toPubkey: worker.publicKey,
        lamports: 2 * LAMPORTS_PER_SOL,
      }),
      SystemProgram.transfer({
        fromPubkey: provider.wallet.publicKey,
        toPubkey: reviewer.publicKey,
        lamports: 2 * LAMPORTS_PER_SOL,
      })
    );
    await provider.sendAndConfirm(tx);
  });

  describe("Phase 1: Worker Registration", () => {
    it("successfully registers a new worker profile", async () => {
      const [workerProfilePda] = findWorkerProfilePda(worker.publicKey);

      await program.methods
        .registerWorker()
        .accountsPartial({
          worker: worker.publicKey,
          workerProfile: workerProfilePda,
          systemProgram: SystemProgram.programId,
        })
        .signers([worker])
        .rpc();

      const profileAccount = await program.account.workerProfile.fetch(
        workerProfilePda
      );

      expect(profileAccount.worker.toBase58()).to.equal(
        worker.publicKey.toBase58()
      );
      expect(profileAccount.totalJobs).to.equal(0);
      expect(profileAccount.ratingSum.toNumber()).to.equal(0);
      expect(profileAccount.createdAt.toNumber()).to.be.greaterThan(0);
    });

    it("rejects re-registration of an already registered worker", async () => {
      const [workerProfilePda] = findWorkerProfilePda(worker.publicKey);

      try {
        await program.methods
          .registerWorker()
          .accountsPartial({
            worker: worker.publicKey,
            workerProfile: workerProfilePda,
            systemProgram: SystemProgram.programId,
          })
          .signers([worker])
          .rpc();
        expect.fail("Should have failed to re-register worker");
      } catch (err: any) {
        // Anchor init constraint fails when account already exists
        expect(err).to.exist;
      }
    });
  });

  describe("Phase 2: Standalone reviews are removed", () => {
    it("rejects the retired submit_review discriminator", async () => {
      const jobId = "job-cleaning-101";
      const [workerProfilePda] = findWorkerProfilePda(worker.publicKey);
      const [reviewPda] = findReviewPda(worker.publicKey, jobId);
      const discriminator = createHash("sha256").update("global:submit_review").digest().subarray(0, 8);
      const jobIdBytes = Buffer.from(jobId);
      const len = Buffer.alloc(4);
      len.writeUInt32LE(jobIdBytes.length);
      const ix = new TransactionInstruction({
        programId: program.programId,
        keys: [
          { pubkey: reviewer.publicKey, isSigner: true, isWritable: true },
          { pubkey: workerProfilePda, isSigner: false, isWritable: true },
          { pubkey: reviewPda, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.concat([discriminator, len, jobIdBytes, Buffer.from([5])]),
      });

      try {
        await provider.sendAndConfirm(new Transaction().add(ix), [reviewer]);
        expect.fail("submit_review must not exist");
      } catch (err: any) {
        expect(err.toString() + (err.logs?.join(" ") || "")).to.match(/InstructionFallbackNotFound|0x65/);
      }
      expect(await provider.connection.getAccountInfo(reviewPda)).to.equal(null);
    });

    it("exposes no submitReview instruction in the IDL", () => {
      expect(program.idl.instructions.map((i) => i.name)).to.not.include("submitReview");
    });
  });
});
