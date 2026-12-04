# Contributing to Atlas

Thank you for your interest in contributing to Atlas.

## Workspace Layout

- `contracts/` — Foundry Solidity smart contracts (`AgentVault.sol`, `MockPriceFeed.sol`) and tests
- `agent-runner/` — Express REST + WebSocket execution backend, RuleEngine, local MatchingEngine, and MongoDB repositories
- `frontend/` — Next.js web application and public market proxy routes
- `mcp-server/` — Local Stdio MCP server exposing 18 scoped Atlas tools
- `browser-extension/` — Chrome Manifest V3 companion popup
- `shared/` — Shared TypeScript interfaces

## Development Setup

1. Install workspace dependencies from the repository root:
   ```bash
   npm install
   ```
2. Copy the example environment files and populate your own credentials (never commit `.env*` files):
   - `.env.example` -> `.env`
   - `agent-runner/.env.example` -> `agent-runner/.env`
   - `frontend/.env.local.example` -> `frontend/.env.local`
   - `mcp-server/.env.example` -> `mcp-server/.env`
3. Build and verify before submitting a pull request:
   ```bash
   npm run build
   npm run lint --workspace=frontend
   npm test --workspace=agent-runner
   npm test --workspace=mcp-server
   cd contracts && forge test -vv
   ```

## Security & Code Guidelines

- Never add fallback hardcoded private keys, tokens, or credentials (even test keys outside explicit local-dev flags/tests).
- Keep all external market proxy queries encoded and bounded with timeouts.
- Validate all user inputs and enforce explicit Firebase UID / scoped MCP token ownership checks on every state-changing endpoint.
- Add regression tests for bug fixes and security improvements.
