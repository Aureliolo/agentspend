import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { AgentSpend } from "agentspend-off-chain";
import { App } from "./App";
import { createFakeBackend, DEMO_PAYEE } from "./lib/fake";
import type { Account, Backend } from "./lib/backend";
import { createLiveBackend, keyRefused, providerEndpoint } from "./lib/live";
import {
  createSnapshotBackend,
  fetchSnapshot,
  parseSnapshot,
} from "./lib/snapshot";
import { snapshotFixture } from "./lib/snapshot-fixture";

vi.mock("@meshsdk/react", () => ({
  useWallet: () => ({ wallet: {}, connected: false }),
  CardanoWallet: () => <span>wallet connect</span>,
}));

beforeEach(() => {
  localStorage.clear();
});

describe("provider keys", () => {
  it("prefers a Blockfrost project id and builds a Demeter URL otherwise", () => {
    expect(providerEndpoint({ blockfrost: " abc ", demeter: "xyz" })).toBe(
      "abc",
    );
    expect(providerEndpoint({ blockfrost: "", demeter: "xyz" })).toBe(
      "https://xyz.cardano-preprod.blockfrost-m1.demeter.run/api/v0",
    );
    expect(providerEndpoint({ demeter: " " })).toBeUndefined();
  });
});

describe("live mode without a wallet", () => {
  it("shows the committed preprod account read-only", async () => {
    const stub = createFakeBackend();
    const load = vi.spyOn(AgentSpend, "load").mockImplementation(() => {
      if (!stub.seed) throw new Error("no stub account");
      return stub.load(stub.seed) as unknown as AgentSpend;
    });
    const backend = createLiveBackend({ demeter: "key" });
    render(<App backend={backend} />);

    expect(await screen.findByText("5,000 ADA")).toBeInTheDocument();
    expect(screen.getByText("Preprod")).toBeInTheDocument();
    expect(load.mock.calls[0]?.[0].network).toBe("preprod");
    expect(
      screen.getByRole("button", { name: "Freeze account" }),
    ).toBeDisabled();
    load.mockRestore();
  });
});

function liveStub(overrides: Partial<Backend> = {}) {
  const stub = createFakeBackend();
  const seed = stub.seed;
  if (!seed) throw new Error("no stub account");
  const loaded: string[] = [];
  const backend: Backend = {
    ...stub,
    mode: "live",
    load: (ref) => {
      loaded.push(ref.walletTokenName);
      return stub.load(seed);
    },
    ...overrides,
  };
  return { backend, seed, loaded };
}

describe("a refused key", () => {
  it("is named instead of an account that is not found", async () => {
    const { backend } = liveStub({
      load: () =>
        ({
          state: () =>
            Promise.reject(new Error("The wallet is not at addr_test1")),
          history: () => Promise.resolve([]),
        }) as unknown as Account,
      keyRefused: () => Promise.resolve(true),
    });
    render(<App backend={backend} />);
    expect(await screen.findByText(/key was refused/)).toHaveTextContent(
      "The Blockfrost or Demeter key was refused. Check VITE_BLOCKFROST_KEY or VITE_DEMETER_API_KEY.",
    );
    expect(screen.queryByText(/not at addr/)).toBeNull();
    expect(screen.queryByText(/Reading the account/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Switch account" }),
    ).toBeInTheDocument();
  });

  it("keeps the read error when the key is fine, and stops saying it is reading", async () => {
    const { backend } = liveStub({
      load: () =>
        ({
          state: () =>
            Promise.reject(new Error("The wallet is not at addr_test1")),
          history: () => Promise.resolve([]),
        }) as unknown as Account,
      keyRefused: () => Promise.resolve(false),
    });
    render(<App backend={backend} />);
    expect(await screen.findByText(/not at addr_test1/)).toBeInTheDocument();
    expect(screen.queryByText(/Reading the account/)).toBeNull();
  });

  it("is detected from a 401 or 403 and from nothing else", async () => {
    const answer = (status: number) =>
      vi.stubGlobal("fetch", () => Promise.resolve({ status }));
    answer(401);
    expect(await keyRefused({ demeter: "k" })).toBe(true);
    answer(403);
    expect(await keyRefused({ blockfrost: "id" })).toBe(true);
    answer(500);
    expect(await keyRefused({ demeter: "k" })).toBe(false);
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    expect(await keyRefused({ demeter: "k" })).toBe(false);
    expect(await keyRefused({})).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe("a saved account in live mode", () => {
  it("wins over the committed one, and going back clears it", async () => {
    const user = userEvent.setup();
    const { backend, seed, loaded } = liveStub();
    const mine = { ...seed, walletTokenName: "ab".repeat(16) };
    localStorage.setItem("agentspend.ref.live", JSON.stringify(mine));
    render(<App backend={backend} />);
    await screen.findByText("5,000 ADA");
    expect(loaded[0]).toBe(mine.walletTokenName);

    await user.click(screen.getByRole("button", { name: "Switch account" }));
    await user.click(
      screen.getByRole("button", { name: "Go back to the preprod account" }),
    );
    await screen.findByText("5,000 ADA");
    expect(loaded.at(-1)).toBe(seed.walletTokenName);
    expect(localStorage.getItem("agentspend.ref.live")).toBeNull();
  });

  it("says why owner buttons are off without a wallet", async () => {
    const { backend } = liveStub();
    render(<App backend={backend} />);
    await screen.findByText("5,000 ADA");
    expect(
      screen.getByRole("button", { name: "Freeze account" }),
    ).toHaveAttribute("title", "Connect the owner wallet to act");
  });
});

describe("the snapshot read-only view", () => {
  it("restores bigints and shows the account with receipts linked and nothing signable", async () => {
    const user = userEvent.setup();
    const snapshot = parseSnapshot(await snapshotFixture());
    expect(typeof snapshot.state.periodCap.spentThisPeriod).toBe("bigint");
    render(<App backend={createSnapshotBackend(snapshot)} />);

    expect(await screen.findByText("Preprod, read-only")).toBeInTheDocument();
    expect(
      screen.getByText(
        /Read from preprod at 2026-12-11 18:05 UTC when this site was built/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("wallet connect")).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Download account file" }),
    ).toBeNull();
    const freeze = await screen.findByRole("button", {
      name: "Freeze account",
    });
    expect(freeze).toBeDisabled();
    expect(freeze).toHaveAttribute(
      "title",
      "Read-only view: nothing is signed or submitted here",
    );

    await user.click(screen.getByRole("button", { name: "Payments" }));
    const links = await screen.findAllByRole("link", {
      name: /opens the explorer/,
    });
    expect(links).toHaveLength(snapshot.payments.length);
    await user.click(screen.getByRole("button", { name: "Supplier tool" }));
    expect(links.map((l) => l.getAttribute("href")).sort()).toEqual(
      snapshot.payments
        .map((p) => `https://preprod.cardanoscan.io/transaction/${p.txHash}`)
        .sort(),
    );
  });

  it("is offered from the demo and leads back to it", async () => {
    const user = userEvent.setup();
    const demo = createFakeBackend();
    const live = createSnapshotBackend(parseSnapshot(await snapshotFixture()));
    function Host() {
      const [b, setB] = useState<Backend>(demo);
      return (
        <App
          backend={b}
          onViewLive={() => {
            setB(live);
          }}
          onViewDemo={() => {
            setB(demo);
          }}
        />
      );
    }
    render(<Host />);
    await user.click(
      await screen.findByRole("button", {
        name: "View the live preprod account (read-only)",
      }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Back to the demo" }),
    );
    expect(await screen.findAllByText("Demo mode")).not.toHaveLength(0);
    expect(localStorage.getItem("agentspend.ref.live")).toBeNull();
  });

  it("shows the account when switched to from the demo", async () => {
    const user = userEvent.setup();
    const demo = createFakeBackend();
    const snapshot = parseSnapshot(await snapshotFixture());
    // Only the snapshot holds this token and balance, so the demo's session cannot fake them.
    snapshot.state.ref.walletTokenName = "cd".repeat(16);
    snapshot.state.balance = [{ unit: "lovelace", quantity: 12_345_000_000n }];
    const live = createSnapshotBackend(snapshot);
    function Host() {
      const [b, setB] = useState<Backend>(demo);
      return (
        <App
          backend={b}
          onViewLive={() => {
            setB(live);
          }}
        />
      );
    }
    render(<Host />);
    await screen.findByText("5,000 ADA");
    await user.click(
      await screen.findByRole("button", {
        name: "View the live preprod account (read-only)",
      }),
    );
    expect(await screen.findByText("12,345 ADA")).toBeInTheDocument();
    expect(screen.queryByText("5,000 ADA")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Freeze account" }),
    ).toBeDisabled();
    expect(screen.queryByText("Switch account")).not.toBeNull();
  });

  it("keeps its own store key apart from an account adopted in live mode", async () => {
    const snapshot = parseSnapshot(await snapshotFixture());
    const adopted = { ...snapshot.state.ref, walletTokenName: "ab".repeat(16) };
    localStorage.setItem("agentspend.ref.live", JSON.stringify(adopted));
    render(<App backend={createSnapshotBackend(snapshot)} />);
    expect(await screen.findByText("5,000 ADA")).toBeInTheDocument();
    expect(localStorage.getItem("agentspend.ref.live")).toBe(
      JSON.stringify(adopted),
    );
  });

  it("disables the check button for the read-only rule alone, with an invoice signed", async () => {
    const user = userEvent.setup();
    render(
      <App
        backend={createSnapshotBackend(parseSnapshot(await snapshotFixture()))}
      />,
    );
    await screen.findByText("5,000 ADA");
    await user.click(screen.getByRole("button", { name: "Supplier tool" }));
    await user.click(screen.getByRole("button", { name: "Generate a key" }));
    await user.type(screen.getByLabelText("Pay to (address)"), DEMO_PAYEE);
    await user.type(screen.getByLabelText("Amount"), "1");
    await user.click(screen.getByRole("button", { name: "Sign invoice" }));
    expect(screen.getByLabelText("Signed invoice JSON")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Check against the account" }),
    ).toBeDisabled();
  });

  it("shows an ended period as over, with nothing spent", async () => {
    const snapshot = parseSnapshot(await snapshotFixture());
    snapshot.state.periodCap.periodEnd = Date.now() - 3_600_000;
    snapshot.state.periodCap.spentThisPeriod = 55_000_000n;
    render(<App backend={createSnapshotBackend(snapshot)} />);
    expect(
      await screen.findByText(/The period read at build time ended/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Resets/)).toBeNull();
    expect(
      screen.getByRole("meter", { name: "Spent this period" }),
    ).toHaveAttribute("aria-valuenow", "0");
  });

  it("words a frozen account and the activity feed for a visitor", async () => {
    const user = userEvent.setup();
    const snapshot = parseSnapshot(await snapshotFixture());
    snapshot.state.frozen = true;
    render(<App backend={createSnapshotBackend(snapshot)} />);
    expect(
      await screen.findByText(
        "The chain refuses every payment while the account is frozen.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/until you unfreeze/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Agent activity" }));
    expect(screen.queryByText(/Updates every few seconds/)).toBeNull();
  });

  it("offers no snapshot when the build made none", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve({ ok: false }));
    expect(await fetchSnapshot("/live-snapshot.json")).toBeUndefined();
    vi.stubGlobal("fetch", () =>
      Promise.resolve({
        ok: true,
        text: () => Promise.resolve("<!doctype html>"),
      }),
    );
    expect(await fetchSnapshot("/live-snapshot.json")).toBeUndefined();
    vi.unstubAllGlobals();
  });
});
