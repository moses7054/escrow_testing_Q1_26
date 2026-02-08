import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { EscrowTesting } from "../target/types/escrow_testing";
import {
  createMint,
  getAssociatedTokenAddressSync,
  getAccount,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  Keypair,
  PublicKey,
  LAMPORTS_PER_SOL,
  ConfirmOptions,
} from "@solana/web3.js";
import { expect } from "chai";

const confirmOpts: ConfirmOptions = { commitment: "confirmed" };
const RPC_URL = "http://127.0.0.1:8899";

async function surfnetRpc(method: string, params: any): Promise<any> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json;
}

async function fundSol(pubkey: PublicKey, lamports: number) {
  return surfnetRpc("surfnet_setAccount", [
    pubkey.toBase58(),
    {
      lamports,
      owner: "11111111111111111111111111111111",
      executable: false,
      data: "",
      rentEpoch: 0,
    },
  ]);
}

async function fundTokenAccount(
  owner: PublicKey,
  mint: PublicKey,
  amount: number
) {
  return surfnetRpc("surfnet_setTokenAccount", [
    owner.toBase58(),
    mint.toBase58(),
    { amount },
  ]);
}

function getEscrowPda(
  programId: PublicKey,
  makerKey: PublicKey,
  escrowSeed: BN
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [
      Buffer.from("escrow"),
      makerKey.toBuffer(),
      escrowSeed.toArrayLike(Buffer, "le", 8),
    ],
    programId
  )[0];
}

function getVaultAta(escrow: PublicKey, mint: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, escrow, true);
}

describe("escrow_testing", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.escrowTesting as Program<EscrowTesting>;
  const connection = provider.connection;

  const maker = Keypair.generate();
  const taker = Keypair.generate();
  let mintA: PublicKey;
  let mintB: PublicKey;
  let makerAtaA: PublicKey;
  let takerAtaB: PublicKey;

  const seed = new BN(1);
  const depositAmount = new BN(10_000_000);
  const receiveAmount = new BN(5_000_000);
  const decimals = 6;

  before(async () => {
    await Promise.all([
      fundSol(maker.publicKey, 10 * LAMPORTS_PER_SOL),
      fundSol(taker.publicKey, 10 * LAMPORTS_PER_SOL),
    ]);

    mintA = await createMint(
      connection,
      maker,
      maker.publicKey,
      null,
      decimals,
      undefined,
      confirmOpts
    );

    mintB = await createMint(
      connection,
      taker,
      taker.publicKey,
      null,
      decimals,
      undefined,
      confirmOpts
    );

    await Promise.all([
      fundTokenAccount(maker.publicKey, mintA, 100_000_000),
      fundTokenAccount(taker.publicKey, mintB, 100_000_000),
    ]);

    makerAtaA = getAssociatedTokenAddressSync(mintA, maker.publicKey);
    takerAtaB = getAssociatedTokenAddressSync(mintB, taker.publicKey);
  });

  it("make", async () => {
    const escrow = getEscrowPda(program.programId, maker.publicKey, seed);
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
    const escrow = getEscrowPda(program.programId, maker.publicKey, seed);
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
    expect(
      Number(takerAtaBBefore.amount) - Number(takerAtaBAfter.amount)
    ).to.equal(receiveAmount.toNumber());

    const escrowAccount = await connection.getAccountInfo(escrow);
    expect(escrowAccount).to.be.null;

    const vaultAccount = await connection.getAccountInfo(vault);
    expect(vaultAccount).to.be.null;
  });

  describe("refund", () => {
    const refundSeed = new BN(2);

    before(async () => {
      const escrow = getEscrowPda(
        program.programId,
        maker.publicKey,
        refundSeed
      );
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
      const escrow = getEscrowPda(
        program.programId,
        maker.publicKey,
        refundSeed
      );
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
      expect(
        Number(makerAtaAAfter.amount) - Number(makerAtaABefore.amount)
      ).to.equal(depositAmount.toNumber());

      const escrowAccount = await connection.getAccountInfo(escrow);
      expect(escrowAccount).to.be.null;

      const vaultAccount = await connection.getAccountInfo(vault);
      expect(vaultAccount).to.be.null;
    });
  });
});
