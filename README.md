# Escrow Testing

An Anchor-based escrow program with three different testing approaches, each on its own branch.

## Branches

### `main` — Local Validator Testing

The standard Anchor testing approach. Runs against a **local validator** (`anchor localnet` / `solana-test-validator`).

- Generates fresh keypairs for maker and taker
- Airdrops SOL to fund accounts
- Creates mints and token accounts on-the-fly using `@solana/spl-token` helpers (`createMint`, `createAssociatedTokenAccount`, `mintTo`)
- Fully self-contained — no external state needed

### `testing-http` — Surfnet HTTP/RPC Testing

Tests against a **Surfnet** local network using direct HTTP RPC calls to set up state.

- Uses `surfnet_setAccount` and `surfnet_setTokenAccount` RPC methods to fund SOL and token accounts
- Creates real mints (USDC, USDT) via `createMint` but injects token balances through Surfnet RPCs
- Demonstrates how to interact with Surfnet's custom RPC endpoints for account manipulation

### `testing-runbook` — Surfnet Runbook Testing (current)

Tests against a **Surfnet** instance with pre-configured state via runbook/fixtures.

- Loads maker and taker keypairs from JSON fixture files (`tests/fixtures/`)
- Uses real mainnet mint addresses (USDC, USDT) — Surfnet clones the state
- No airdrop or mint creation needed — accounts are pre-funded by the Surfnet runbook
- Lightest test setup of the three approaches

## Tests

All three branches test the same three escrow instructions:

| Test       | Description                                                  |
| ---------- | ------------------------------------------------------------ |
| **make**   | Maker creates an escrow and deposits token A into the vault  |
| **take**   | Taker fulfills the escrow, swapping token B for token A      |
| **refund** | Maker cancels an escrow and reclaims deposited tokens        |
