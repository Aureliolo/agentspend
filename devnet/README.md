# Devnet: Yaci DevKit

[Yaci DevKit](https://devkit.yaci.xyz) runs a private Cardano **devnet** on your
machine: a local node plus the **Yaci Store** indexer, which exposes a
**Blockfrost-compatible API** (`http://localhost:8080/api/v1/`). You test contracts against it end to end, with no public testnet and no real
funds. A built-in faucet tops up test wallets on demand.

It is a development and testing tool and is never deployed.

## Tasks

| Command | What it does |
|---|---|
| `just test` | Spins up a throwaway devnet, runs the integration test against it and tears it down, with no `just dev` first. If `yaci-devkit` is missing or the platform is unsupported (it runs on Linux x64 and macOS arm64), it skips with a notice. With `CARDANO_INIT_REQUIRE_DEVNET=1`, as in this repo's CI, it fails instead. |
| `just dev` | Start a **persistent** devnet (for iterating on transactions with the off-chain `just -f off-chain/Justfile` commands or the agent demo) and write its connection details into `../.env`. Long-running, Ctrl-C to stop. |
| `just clean` | Stop the devnet and clear the connection details from `../.env`. |
| `just build` | No-op (a devnet has nothing to build). |

`just test` drives the devnet lifecycle in `scripts/devnet-test.sh`. It starts the
devnet, waits until the chain advances and the faucet can fund an address, runs
`integration.test.mjs`, and always tears down. `just dev` is only for interactive
work where you want a devnet to stay up.

## How off-chain connects to it

`just dev` writes the standard connection keys into the shared `../.env`:

```
INDEXER_URL=http://localhost:8080/api/v1/
INDEXER_PORT=8080
YACI_ADMIN_URL=http://localhost:10000
```

Off-chain components read `INDEXER_URL` and, when it is set, talk to this local
devnet (MeshJS uses its `YaciProvider`). When it is absent they fall back to a
public provider (Demeter's Blockfrost-compatible API with a `DEMETER_API_KEY`, else the keyless Koios API). Nothing in the off-chain code is
specific to Yaci. It only checks whether `INDEXER_URL` is set. This is the
interface contract's connection seam, owned by whichever component provisions a
local endpoint.

## Installing Yaci DevKit

`just dev` uses the npm-distributed CLI:

```bash
npm install -g @bloxbean/yaci-devkit
```

To use the Docker distribution instead, download it and replace the last line of the
`dev` recipe with the devkit directory's `./bin/devkit.sh start`. See the
[DevKit docs](https://devkit.yaci.xyz/introduction) for both paths.

## Funding test wallets

Inside the running devnet shell you can top up any address:

```
devnet:default> topup addr_test1... 1000
```

or fund programmatically from off-chain via the admin API at `YACI_ADMIN_URL`
(MeshJS: `await provider.addressTopup(address, ada)`, where the amount is in ADA).

## What the test checks

`integration.test.mjs` is dependency-free (Node's built-in `fetch`). It checks
that the devnet serves protocol parameters and that the on-chain blueprint (if
built) loads. The off-chain package has its own end-to-end test, which runs against the devnet whenever `INDEXER_URL` is set.
