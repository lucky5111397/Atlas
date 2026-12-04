<p align="center">
  <img src="./docs/images/atlas_logo_banner.png" alt="Atlas Banner" width="100%" />
</p>

# Atlas

**Autonomous AI Trading Strategy Studio, Simulated Paper & Local Order Book Execution Engine, On-Chain Smart-Contract Guardrails (`AgentVault.sol`), and Scoped MCP Control Plane.**

Atlas pairs a Next.js trading terminal and visual strategy builder with an Express/WebSocket execution backend (`agent-runner/`), Solidity spending-cap smart contracts (`contracts/`), a 18-tool Model Context Protocol bridge (`mcp-server/`), and a Manifest V3 Chrome companion (`browser-extension/`).

> [!NOTE]
> **Transparency: Live vs. Simulated Components**
> Atlas started as an end-to-end hackathon prototype and now cleanly separates **live operational components** from **simulated demo adapters**:
> - **Live / Enforced**: `AgentVault.sol` on-chain caps/approvals/kill-switch, Firebase ID token verification, scoped SHA-256 `atlas_mcp_` connection tokens, atomic MongoDB Paper Trading (`PAPER`), in-memory/Mongo `ETH/USDC` matching engine (`LOCAL_BOOK`), two-step 60s TTL preview/execute with idempotency, Backpack Exchange & Binance public market feeds, and AMD Token Lab AI strategy/trade parsing (with deterministic fallback).
> - **Simulated / Demo Adapters**: `agent-runner/src/hederaClient.ts`, `circleAgentWallet.ts`, `aquaClient.ts`, `graphClient.ts`, `worldAgentKit.ts`, `frontend/lib/ensV2Client.ts`, and `frontend/app/api/inference/route.ts` (`/api/inference` & `/api/simulate-trade`). Do not treat simulated adapters as mainnet financial settlements.

---

## Visual Tour

<table>
  <tr>
    <td width="50%">
      <img src="./docs/images/atlas_hero_section.png" alt="Atlas Landing Overview" />
      <p align="center"><sub>Landing & Non-Custodial Guardrails Overview (<code>/</code>)</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/images/atlas_trading_terminal.png" alt="Atlas Pro Trading Terminal" />
      <p align="center"><sub>Pro Trading Terminal (<code>/terminal</code> & <code>/dashboard</code>)</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/images/atlas_strategy_studio.png" alt="Atlas Rule & Strategy Builder" />
      <p align="center"><sub>No-Code Strategy Studio &amp; Pro Terminal (<code>/terminal</code>)</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/images/atlas_escrow_vault.png" alt="Atlas AgentVault Escrow & Controls" />
      <p align="center"><sub>On-Chain AgentVault Escrow & Approvals (<code>/vault</code>)</sub></p>
    </td>
  </tr>
</table>

---

## Architecture Diagrams

### 1. System Architecture

```mermaid
flowchart TB
    subgraph Clients["Client Surfaces"]
        Web["Next.js Web App (frontend/)"]
        Ext["Chrome Extension (browser-extension/)"]
        MCPClient["Claude Desktop / Codex CLI (MCP Host)"]
    end

    subgraph Bridge["Local Stdio Bridge"]
        MCP["MCP Server (mcp-server/ - 18 Zod Tools)"]
    end

    subgraph Runner["Agent Runner Backend (agent-runner/)"]
        API["Express REST + WebSocket Server"]
        Auth["Auth Middleware (Firebase JWT / SHA-256 MCP Token)"]
        Rule["Multi-Strategy RuleEngine"]
        Book["MatchingEngine (LOCAL_BOOK ETH/USDC)"]
        Quotes["MarketQuoteService & PriceFeedService"]
        AI["AI Strategy Draft & Paper Agent (AMD Token Lab)"]
    end

    subgraph External["Persistence, Market Feeds & On-Chain"]
        Mongo[("MongoDB Atlas")]
        Market["Backpack Exchange & Binance Public APIs"]
        Vault["AgentVault.sol (Foundry / EVM)"]
    end

    Web -->|"HTTPS + WS (Firebase JWT)"| API
    Ext -->|"HTTPS (Scoped MCP Token)"| API
    MCPClient <-->|"Stdio"| MCP
    MCP -->|"HTTPS (Scoped MCP Token)"| API
    API --> Auth
    Auth --> Rule
    Auth --> Book
    Auth --> Quotes
    Auth --> AI
    Rule <--> Mongo
    Book <--> Mongo
    API <--> Mongo
    Quotes --> Market
    Rule -->|"VAULT Mode (VAULT_OWNER_UID only)"| Vault
```

### 2. Authentication & Trust Boundaries

Atlas separates full web user sessions from scoped programmatic MCP tokens and locks server-signed on-chain `AgentVault` actions to an explicit operator UID (`VAULT_OWNER_UID`).

```mermaid
flowchart LR
    FB["Firebase Google ID Token"] -->|"Full User Session"| AdminRoutes["Admin, Vault & Kill-Switch Routes (/api/mcp/tokens, /api/trade/*, /api/kill-switch)"]
    FB -->|"UID Isolated"| SharedRoutes["Strategies, Paper Portfolio, Local Order Book & Audit"]
    MCP["Scoped atlas_mcp_ Token (SHA-256)"] -->|"Strict Permission Check"| SharedRoutes
    MCP -.->|"Blocked 401"| AdminRoutes
    MCP -.->|"Blocked 403"| VaultMode["VAULT Execution Mode"]
    OwnerCheck["VAULT_OWNER_UID Check"] -->|"Authorized UID Only"| OnChainSigner["Server ContractClient (approveTrade / rejectTrade / killSwitch / VAULT)"]
    FB -.->|"403 if UID != VAULT_OWNER_UID"| OnChainSigner
```

### 3. Two-Step Preview / Execute & On-Chain Guardrail Flow

```mermaid
sequenceDiagram
    actor User
    participant Client as "Web / MCP Client"
    participant Runner as "Agent Runner API"
    participant Vault as "AgentVault.sol"

    Note over Client,Runner: "Simulated PAPER & LOCAL_BOOK Execution"
    Client->>Runner: "POST /api/paper/preview (or /api/orderbook/preview)"
    Runner-->>Client: "previewId (60s TTL, server quote, portfolio/margin delta)"
    User->>Client: "Explicit Confirmation"
    Client->>Runner: "POST /api/paper/execute (previewId + idempotencyKey)"
    Runner-->>Client: "Atomic Fill + Append-Only Audit Event"

    Note over Runner,Vault: "Autonomous VAULT Strategy Trigger"
    Runner->>Vault: "executeTrade(amount, price, recipient, data)"
    alt "amount > maxPerTradeSpend or totalSpent > maxTotalSpend"
        Vault-->>Runner: "TradeRejected"
    else "amount > approvalThreshold"
        Vault-->>Runner: "TradePendingApproval (awaiting owner approveTrade)"
    else "Within configured hard caps"
        Vault-->>Runner: "TradeExecuted"
    end
```

---

## Repository Structure

```text
Atlas/
├── contracts/
│   ├── src/
│   │   ├── AgentVault.sol             # On-chain spend caps, pending approval queue, killSwitch()
│   │   ├── MockPriceFeed.sol          # Owner-restricted local price oracle mock
│   │   └── interfaces/IPriceFeed.sol
│   ├── script/Deploy.s.sol            # Foundry deploy script (reads PRIVATE_KEY & AGENT_ADDRESS env vars)
│   └── test/                          # Foundry unit & security regression tests
├── agent-runner/
│   ├── src/
│   │   ├── index.ts                   # HTTP + WebSocket entrypoint (CORS & WS verifyClient)
│   │   ├── app.ts                     # Express routes, Helmet, rate limits, auth & validation
│   │   ├── auth/firebaseAdmin.ts      # Firebase Admin verification
│   │   ├── middleware/                # Dual Firebase JWT / SHA-256 MCP scope middleware
│   │   ├── security/originAllowlist.ts# Shared CORS & WebSocket origin allowlist
│   │   ├── contractClient.ts          # Viem AgentVault client (read-only unless keys configured)
│   │   ├── ruleEngine.ts              # Multi-user strategy evaluator (PAPER / VAULT)
│   │   ├── orderbook/                 # Local ETH/USDC matching engine + MongoDB hydration
│   │   ├── marketQuoteService.ts      # Server-side Backpack/Binance quote resolution
│   │   ├── priceFeed.ts               # Live price polling + gated demo simulation controls
│   │   ├── ai/                        # AMD Token Lab strategy draft & paper trade interpreter
│   │   └── db/                        # MongoDB Atlas repositories (audit, fills, idempotency, paper, etc.)
├── frontend/
│   ├── app/                           # Routes: /, /terminal, /dashboard, /markets, /markets/[slug], /vault, /mcp, /how-it-works, /login
│   ├── app/api/                       # Authenticated Next.js market proxy & demo endpoints
│   ├── components/                    # Terminal dock, RuleBuilder, McpConnectPanel, AuthGate, etc.
│   └── next.config.js                 # Security headers (CSP, X-Frame-Options, nosniff, Referrer-Policy)
├── mcp-server/
│   ├── src/server.ts                  # 18 scoped MCP tools validated with Zod
│   ├── src/atlasClient.ts             # Typed HTTP client authenticating via ATLAS_MCP_TOKEN
│   ├── claude_desktop_config.example.json
│   └── codex_config.example.toml
├── browser-extension/                 # Manifest V3 Chrome popup (reads scoped MCP token via /mcp)
└── shared/types/agentConfig.ts        # Shared TypeScript domain contracts
```

---

## Scoped MCP Tools (`mcp-server/`)

MCP tokens (`atlas_mcp_...`) are minted inside the web app (`/mcp`), stored only as SHA-256 hashes in MongoDB, scoped to granular permissions, and strictly barred from `VAULT` execution mode, `/api/kill-switch`, `/api/trade/approve`, `/api/trade/reject`, and `/api/paper/reset`.

| Category | Tools | Required Scopes |
| :--- | :--- | :--- |
| **Strategies** | `list_my_strategies`, `get_my_strategy`, `draft_strategy`, `save_my_strategy`, `pause_my_strategy`, `resume_my_strategy`, `delete_my_strategy` | `read:strategies`, `write:strategies` |
| **Paper Portfolio** | `get_my_paper_portfolio`, `preview_paper_order`, `place_paper_order` | `read:portfolio`, `write:paper` |
| **Local Order Book** | `get_local_book_depth`, `list_my_open_orders`, `preview_local_book_order`, `place_local_book_order`, `cancel_local_book_order` | `read:market`, `read:orders`, `write:orders` |
| **Quotes & Audit** | `get_market_quote`, `list_my_trade_events`, `get_trade_audit_trail` | `read:market`, `read:audit` |

---

## Quickstart (Local Development)

### Prerequisites

- **Node.js `>= 20.0`** and **npm**
- **Foundry** (`forge`, `anvil`) — optional unless deploying/testing smart contracts locally
- **MongoDB Atlas** (or local MongoDB URI)
- **Firebase Project** with Google Sign-In enabled + a Firebase Admin SDK service account

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Files

Copy each example file and supply your own credentials (all `.env` / `.env.*` files except `.env*.example` are gitignored):

```bash
cp .env.example .env
cp agent-runner/.env.example agent-runner/.env
cp frontend/.env.local.example frontend/.env.local
cp mcp-server/.env.example mcp-server/.env
```

Key environment variables:

| File | Variable | Purpose |
| :--- | :--- | :--- |
| `agent-runner/.env` | `AGENT_RUNNER_PORT` | Backend HTTP + WS port (default `3001`) |
| `agent-runner/.env` | `MONGODB_URI`, `MONGODB_DB_NAME` | MongoDB connection string & database (`atlas`) |
| `agent-runner/.env` | `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Firebase Admin JWT verification |
| `agent-runner/.env` | `CORS_ALLOWED_ORIGINS` | Comma-separated allowed browser/extension origins |
| `agent-runner/.env` | `VAULT_OWNER_UID` | Firebase UID allowed to call server-signed `AgentVault` operations |
| `agent-runner/.env` | `RPC_URL`, `VAULT_ADDRESS`, `AGENT_PRIVATE_KEY`, `OWNER_PRIVATE_KEY` | EVM RPC, deployed vault address, and signer keys (`ALLOW_ANVIL_DEV_KEYS=true` enables Foundry Anvil dev keys **only** on loopback RPCs) |
| `agent-runner/.env` | `ENABLE_SIMULATION_ENDPOINTS` | Keep `false` in production; set `true` locally to enable `/api/price/*` and `/api/simulate-trade` |
| `agent-runner/.env` | `AMD_TOKENLAB_API_KEY`, `AMD_TOKENLAB_BASE_URL`, `AMD_TOKENLAB_MODEL` | Optional LLM endpoint for AI drafts & paper trade intent |
| `frontend/.env.local` | `NEXT_PUBLIC_BACKEND_URL`, `NEXT_PUBLIC_WS_URL` | Agent Runner URLs (`http://localhost:3001`, `ws://localhost:3001`) |
| `frontend/.env.local` | `NEXT_PUBLIC_FIREBASE_*` | Firebase Web SDK client configuration |
| `mcp-server/.env` | `ATLAS_API_URL`, `ATLAS_MCP_TOKEN` | Backend URL & generated `atlas_mcp_...` token |

### 3. (Optional) Deploy Local Smart Contracts with Anvil

Start Anvil in one terminal (`anvil`), then export explicit keys before broadcasting:

```bash
cd contracts
export PRIVATE_KEY=0x...
export AGENT_ADDRESS=0x...
forge script script/Deploy.s.sol:DeployScript --rpc-url http://127.0.0.1:8545 --broadcast
```

### 4. Start Frontend & Agent Runner

From the repository root:

```bash
npm run dev
```

- Web UI: `http://localhost:3000` (`/terminal`, `/vault`, `/markets`, `/mcp`, `/how-it-works`)
- Backend API + WebSocket: `http://127.0.0.1:3001`

### 5. Connect MCP Clients & Chrome Extension

- Build the MCP server: `npm run build --workspace=mcp-server`
- Create a scoped `atlas_mcp_...` token in the web UI at `http://localhost:3000/mcp`.
- Configure Claude Desktop or Codex CLI using [mcp-server/claude_desktop_config.example.json](./mcp-server/claude_desktop_config.example.json) or [mcp-server/codex_config.example.toml](./mcp-server/codex_config.example.toml).
- To load the Chrome extension: open `chrome://extensions`, enable Developer Mode, load `browser-extension/`, and paste a read-only `atlas_mcp_` token generated from `/mcp`.

---

## Verification & Tests

Run the full build, frontend lint, Node test suites, and Foundry smart contract tests:

```bash
# Build all workspaces (agent-runner, frontend, mcp-server)
npm run build

# Lint Next.js frontend
npm run lint --workspace=frontend

# Run backend safety, auth isolation, paper & orderbook tests
npm test --workspace=agent-runner

# Run MCP stdio tool & scope enforcement tests
npm test --workspace=mcp-server

# Run Foundry smart contract unit & security tests
cd contracts && forge test -vvv
```

---

## Security Highlights

- **No Silent Dev Key Signers**: `ContractClient` runs read-only unless `AGENT_PRIVATE_KEY` / `OWNER_PRIVATE_KEY` are supplied (or `ALLOW_ANVIL_DEV_KEYS=true` paired strictly with a loopback `RPC_URL`).
- **Vault Operator Isolation**: Creating `VAULT` strategies or signing `/api/trade/approve`, `/api/trade/reject`, and on-chain `/api/kill-switch` requires the caller's verified Firebase UID to match `VAULT_OWNER_UID`.
- **Server-Enforced Paper Quotes & Two-Step Previews**: Paper trades and AI paper trades execute at server-resolved `MarketQuoteService` prices (`POST /api/paper/trade`, `/api/paper/close`, `/api/ai/paper-trade`), and `/api/paper/execute` & `/api/orderbook/execute` validate 60-second TTL previews plus idempotency keys.
- **Origin & Header Hardening**: Strict CORS and WebSocket `verifyClient` allowlists (`CORS_ALLOWED_ORIGINS`), WebSocket `maxPayload` cap (`16 KB`), `helmet`, `express-rate-limit`, `100 KB` JSON limits, Next.js CSP/frame/content-type headers, and URL-encoded external fetches with 5-second timeouts.
- **On-Chain Guardrails (`AgentVault.sol`)**: Rejects invalid caps (`maxPerTradeSpend > maxTotalSpend`), zero-address recipients, zero-amount trades, and post-kill deposits (`receive()`) or duplicate `killSwitch()` calls.

See [SECURITY.md](./SECURITY.md) for responsible disclosure and operational hardening guidance.

---

## Contributing & License

Contributions are welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md).
Released under the [MIT License](./LICENSE).
