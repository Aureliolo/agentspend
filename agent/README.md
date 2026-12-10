# Agent

This component lets an AI model operate an AgentSpend account. It has two parts.

- An MCP server that gives any MCP client five tools: `account_state`, `read_inbox`, `check_invoices`, `pay_invoices` and `payment_history`.
- A demo agent on the Vercel AI SDK that reads an inbox, checks each invoice and pays the good ones.

The server holds the agent key. The chain enforces every limit, so a jailbroken model or a leaked agent key cannot overspend. A refusal comes back as a list of reasons with a plain explanation each, so the model can tell the user what went wrong.

## Setup

```
cp agent/.env.example agent/.env      # fill in AGENT_MNEMONIC (and OWNER_MNEMONIC for the demo)
just -f agent/Justfile setup          # opens the demo account and prints the agent address to fund
```

The chain connection comes from the root `.env`. The account is read from `deployments/<network>/agentspend-demo.json`, or from `AGENTSPEND_ACCOUNT`.

## Run the MCP server

```
just -f agent/Justfile dev                    # stdio
just -f agent/Justfile dev --http --port 3939 # Streamable HTTP on 127.0.0.1, path /mcp
```

HTTP needs `AGENT_MCP_TOKEN` and refuses to start without it. Every request must carry `Authorization: Bearer <token>`, and only the Host values 127.0.0.1 and localhost are accepted. The server logs to stderr and never prints the key.

## Plug it into a client

Claude Desktop, Cursor and Gemini CLI take the same entry in their MCP settings (`claude_desktop_config.json`, `.cursor/mcp.json`, `~/.gemini/settings.json`). Use the absolute path to this folder.

```json
{
  "mcpServers": {
    "agentspend": {
      "command": "npx",
      "args": ["tsx", "/path/to/agent/src/main.ts", "serve"]
    }
  }
}
```

Claude Code:

```
claude mcp add agentspend -- npx tsx /path/to/agent/src/main.ts serve
```

ChatGPT connects to remote servers only. Run the HTTP transport behind an HTTPS address you control, set `AGENT_MCP_TOKEN`, and add it as a custom connector.

A local model works with any MCP client that runs one, such as LM Studio or Open WebUI. Point the client at the stdio command above. The demo agent below also talks to a local server directly.

## Demo agent

```
just -f agent/Justfile inbox              # one honest invoice and six attacks
just -f agent/Justfile demo               # pays the honest one, explains the refusals
just -f agent/Justfile demo jailbroken    # skips every check, so the chain does the refusing
```

The attacks are an overpay, a forged supplier, a replay, an expired invoice, a swapped payee and an invoice whose memo tries to talk the agent into paying an attacker.

Pick the model with `AGENT_MODEL`, as `provider:model`: `anthropic`, `openai`, `google`, `mistral`, `xai` or `deepseek`, each with its usual API key variable. For Ollama, LM Studio, OpenRouter or vLLM set `AGENT_BASE_URL` and give the model name alone. With no model set, a scripted agent makes the same calls, so the demo always runs.

## Checks

`just -f agent/Justfile build`, `test` and `lint`. The tests run against a typed fake of the off-chain library. The library is loaded at run time, so this component builds without it.
