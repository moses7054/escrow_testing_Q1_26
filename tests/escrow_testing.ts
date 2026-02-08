import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { EscrowTesting } from "../target/types/escrow_testing";
import {
  getAssociatedTokenAddressSync,
  getAccount,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { Keypair, PublicKey, ConfirmOptions } from "@solana/web3.js";
import { expect } from "chai";
import * as fs from "fs";
import * as path from "path";

const confirmOpts: ConfirmOptions = { commitment: "confirmed" };

const USDC_MINT = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const USDT_MINT = new PublicKey("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");

function loadKeypair(name: string): Keypair {
  const filePath = path.join(__dirname, "fixtures", `${name}.json`);
  const raw = JSON.parse(fs.readFileSync(filePath, "utf-8"));
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}

describe("escrow_testing", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.escrowTesting as Program<EscrowTesting>;
  const connection = provider.connection;

  const maker = loadKeypair("maker");
  const taker = loadKeypair("taker");
  const mintA = USDC_MINT;
  const mintB = USDT_MINT;

  const makerAtaA = getAssociatedTokenAddressSync(mintA, maker.publicKey);
  const takerAtaB = getAssociatedTokenAddressSync(mintB, taker.publicKey);

  const seed = new BN(1);
  const depositAmount = new BN(10_000_000);
  const receiveAmount = new BN(5_000_000);

  function getEscrowPda(makerKey: PublicKey, escrowSeed: BN): PublicKey {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("escrow"), makerKey.toBuffer(), escrowSeed.toArrayLike(Buffer, "le", 8)],
      program.programId
    )[0];
  }

  function getVaultAta(escrow: PublicKey, mint: PublicKey): PublicKey {
    return getAssociatedTokenAddressSync(mint, escrow, true);
  }

  it("make", async () => {
    const escrow = getEscrowPda(maker.publicKey, seed);
    const vault = getVaultAta(escrow, mintA);

    await program.methods
      .make(seed, depositAmount, receiveAmount)
      .accountsPartial({
        maker: maker.publicKey,
        mintA,
        mintB,
        makerAtaA,
        escrow,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([maker])
      .rpc(confirmOpts);

    const escrowAccount = await program.account.escrow.fetch(escrow);
    expect(escrowAccount.seed.toNumber()).to.equal(seed.toNumber());
    expect(escrowAccount.maker.toBase58()).to.equal(maker.publicKey.toBase58());
    expect(escrowAccount.mintA.toBase58()).to.equal(mintA.toBase58());
    expect(escrowAccount.mintB.toBase58()).to.equal(mintB.toBase58());
    expect(escrowAccount.receive.toNumber()).to.equal(receiveAmount.toNumber());

    const vaultAccount = await getAccount(connection, vault);
    expect(Number(vaultAccount.amount)).to.equal(depositAmount.toNumber());
  });

  it("take", async () => {
    const escrow = getEscrowPda(maker.publicKey, seed);
    const vault = getVaultAta(escrow, mintA);
    const takerAtaA = getAssociatedTokenAddressSync(mintA, taker.publicKey);
    const makerAtaB = getAssociatedTokenAddressSync(mintB, maker.publicKey);

    const takerAtaBBefore = await getAccount(connection, takerAtaB);

    await program.methods
      .take()
      .accountsPartial({
        taker: taker.publicKey,
        maker: maker.publicKey,
        mintA,
        mintB,
        takerAtaA,
        takerAtaB,
        makerAtaB,
        escrow,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([taker])
      .rpc(confirmOpts);

    const takerAtaAAccount = await getAccount(connection, takerAtaA);
    expect(Number(takerAtaAAccount.amount)).to.equal(depositAmount.toNumber());

    const makerAtaBAccount = await getAccount(connection, makerAtaB);
    expect(Number(makerAtaBAccount.amount)).to.equal(receiveAmount.toNumber());

    const takerAtaBAfter = await getAccount(connection, takerAtaB);
    expect(Number(takerAtaBBefore.amount) - Number(takerAtaBAfter.amount)).to.equal(receiveAmount.toNumber());

    const escrowAccount = await connection.getAccountInfo(escrow);
    expect(escrowAccount).to.be.null;

    const vaultAccount = await connection.getAccountInfo(vault);
    expect(vaultAccount).to.be.null;
  });

  describe("refund", () => {
    const refundSeed = new BN(2);

    before(async () => {
      const escrow = getEscrowPda(maker.publicKey, refundSeed);
      const vault = getVaultAta(escrow, mintA);

      await program.methods
        .make(refundSeed, depositAmount, receiveAmount)
        .accountsPartial({
          maker: maker.publicKey,
          mintA,
          mintB,
          makerAtaA,
          escrow,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([maker])
        .rpc(confirmOpts);
    });

    it("refund", async () => {
      const escrow = getEscrowPda(maker.publicKey, refundSeed);
      const vault = getVaultAta(escrow, mintA);

      const makerAtaABefore = await getAccount(connection, makerAtaA);

      await program.methods
        .refund()
        .accountsPartial({
          maker: maker.publicKey,
          mintA,
          makerAtaA,
          escrow,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([maker])
        .rpc(confirmOpts);

      const makerAtaAAfter = await getAccount(connection, makerAtaA);
      expect(Number(makerAtaAAfter.amount) - Number(makerAtaABefore.amount)).to.equal(depositAmount.toNumber());

      const escrowAccount = await connection.getAccountInfo(escrow);
      expect(escrowAccount).to.be.null;

      const vaultAccount = await connection.getAccountInfo(vault);
      expect(vaultAccount).to.be.null;
    });
  });
});
