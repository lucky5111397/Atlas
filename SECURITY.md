# Security Policy

## Supported Versions

Security updates are applied to the latest commit on the `main` branch.

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, please report them privately using GitHub Security Advisories (`Security` -> `Advisories` -> `Report a vulnerability` on this repository) or by contacting the maintainer privately via GitHub (`@lucky5111397`).

Please include:
- A clear description of the vulnerability and potential impact
- Affected component (`contracts/`, `agent-runner/`, `frontend/`, `mcp-server/`, or `browser-extension/`)
- Steps to reproduce or a minimal proof of concept
- Any suggested remediation if known

We aim to acknowledge reports within 48 hours and coordinate a fix before public disclosure.

## Operational Security Guidance

Before deploying Atlas outside a local development environment:
1. Never set `ALLOW_ANVIL_DEV_KEYS=true` or use default Foundry/Anvil private keys (`0xac0974...`, `0x59c699...`) with real funds or public RPC networks.
2. Restrict `CORS_ALLOWED_ORIGINS` to your exact frontend / extension origins.
3. Set `VAULT_OWNER_UID` so server-signed `AgentVault` actions and `VAULT` execution mode cannot be invoked by arbitrary authenticated users.
4. Keep `ENABLE_SIMULATION_ENDPOINTS=false` in production environments.
5. Never commit `.env`, `.env.local`, service account JSON files, or private keys; rotate credentials immediately if exposed.
