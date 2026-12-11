import { render, screen } from "@testing-library/react";
import { AgentSpend } from "agentspend-off-chain";
import { App } from "./App";
import { createFakeBackend } from "./lib/fake";
import { createLiveBackend, providerEndpoint } from "./lib/live";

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
