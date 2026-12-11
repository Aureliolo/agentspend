import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgentSpend } from "agentspend-off-chain";
import { App } from "./App";
import { createFakeBackend } from "./lib/fake";
import type { Account, Backend } from "./lib/backend";
import { createLiveBackend, keyRefused, providerEndpoint } from "./lib/live";

vi.mock("@meshsdk/react", () => ({
  useWallet: () => ({ wallet: {}, connected: false }),
  CardanoWallet: () => null,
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
