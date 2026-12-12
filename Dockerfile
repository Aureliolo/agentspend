# Hosted demo: the MCP server on a simulated chain, plus the dashboard in demo mode.
# Needs AGENT_MCP_TOKEN and AGENT_PUBLIC_HOST at run time. It holds no key and reaches no chain.
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS build
ARG AIKEN_VERSION=v1.1.24
ARG AIKEN_SHA256=c378acccdaf9533f3375ea623c948d3dcb21f7e8c5ecbb741162c53653470b13
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && curl -fsSL -o /tmp/aiken.tar.gz "https://github.com/aiken-lang/aiken/releases/download/${AIKEN_VERSION}/aiken-x86_64-unknown-linux-musl.tar.gz" \
    && echo "${AIKEN_SHA256}  /tmp/aiken.tar.gz" | sha256sum -c - \
    && tar -xzf /tmp/aiken.tar.gz -C /tmp \
    && install "$(find /tmp -name aiken -type f | head -n1)" /usr/local/bin/aiken
WORKDIR /app
COPY on-chain on-chain
RUN mkdir blueprint && cd on-chain && aiken build && cp plutus.json ../blueprint/plutus.json
COPY off-chain off-chain
RUN cd off-chain && npm ci --no-fund --no-audit && npm run build
# The dashboard imports the recorded preprod run from here.
COPY deployments/preprod deployments/preprod
COPY frontend frontend
# Demo mode: no VITE_ value may be set, since each one is compiled into the public bundle.
RUN cd frontend && npm ci --no-fund --no-audit && npm run build
COPY agent agent
RUN cd agent && npm ci --no-fund --no-audit && npm run build && npm prune --omit=dev
RUN cd off-chain && npm prune --omit=dev

FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
WORKDIR /app
COPY --from=build /app/blueprint blueprint
COPY --from=build /app/off-chain off-chain
COPY --from=build /app/frontend/dist frontend/dist
COPY --from=build /app/agent agent
ENV PORT=8080 TRUST_PROXY=1 NODE_ENV=production NODE_OPTIONS=--max-old-space-size=256
EXPOSE 8080
USER node
CMD ["node", "agent/dist/main.js", "serve", "--sim", "--public"]
