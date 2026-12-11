import { expect, it } from "vitest";

import { resolveModel } from "../src/agent.js";
import { ConfigError } from "../src/config.js";

it("falls back to the scripted agent without a model or key", async () => {
  expect(await resolveModel({})).toBeUndefined();
  expect(await resolveModel({ AGENT_MODEL: "anthropic:claude-sonnet-5-5" })).toBeUndefined();
});

it("rejects an unknown provider", async () => {
  await expect(resolveModel({ AGENT_MODEL: "nope:x" })).rejects.toThrow(ConfigError);
  await expect(resolveModel({ AGENT_MODEL: "nope:x" })).rejects.toThrow("provider:model");
});

it("builds a hosted model when its key is set", async () => {
  const m = await resolveModel({ AGENT_MODEL: "openai:gpt-test", OPENAI_API_KEY: "k" });
  expect(m).toMatchObject({ modelId: "gpt-test" });
});

it("builds an OpenAI-compatible model from a base URL", async () => {
  const m = await resolveModel({ AGENT_MODEL: "llama3.1", AGENT_BASE_URL: "http://localhost:11434/v1" });
  expect(m).toMatchObject({ modelId: "llama3.1" });
});
