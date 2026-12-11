import { KoiosProvider, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { createProvider, selectProvider } from "./node.js";

describe("selectProvider", () => {
  it("prefers a devnet over a Demeter key", () => {
    const vars = { INDEXER_URL: " http://localhost:8080/api/v1/ ", DEMETER_API_KEY: "k" };
    expect(selectProvider(vars, "preprod")).toEqual({ kind: "yaci", url: "http://localhost:8080/api/v1/", adminUrl: undefined });
  });

  it("uses Demeter when only its key is set", () => {
    expect(selectProvider({ DEMETER_API_KEY: " k " }, "preview")).toEqual({
      kind: "blockfrost",
      url: "https://k.cardano-preview.blockfrost-m1.demeter.run/api/v0",
    });
  });

  it("falls back to public Koios when both are blank", () => {
    expect(selectProvider({ INDEXER_URL: "", DEMETER_API_KEY: " " }, "preprod")).toEqual({ kind: "koios", network: "preprod" });
  });
});

describe("createProvider", () => {
  it("builds the provider each config names", () => {
    expect(createProvider({ kind: "koios", network: "preprod" })).toBeInstanceOf(KoiosProvider);
    expect(createProvider({ kind: "yaci", url: "http://localhost:8080/api/v1/" })).toBeInstanceOf(YaciProvider);
  });
});
