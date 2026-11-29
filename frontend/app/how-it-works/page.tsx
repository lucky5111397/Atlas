import type { Metadata } from 'next';
import { HowItWorksDocs } from '../../components/docs/HowItWorksDocs';

export const metadata: Metadata = {
  title: 'How It Works · Atlas Documentation',
  description:
    'Technical documentation for Atlas: live market telemetry, autonomous strategy rules, ETH/USDC local matching engine, AgentVault.sol guardrails, Hedera HCS auditing, and scoped MCP server tools.'
};

export default function HowItWorksPage() {
  return <HowItWorksDocs />;
}
