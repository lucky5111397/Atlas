import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  http,
  parseEther,
  formatEther,
  type Address,
  type Hex
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { localhost } from 'viem/chains';

export const AGENT_VAULT_ABI = [
  {
    type: 'constructor',
    inputs: [
      { name: '_agent', type: 'address' },
      { name: '_maxTotalSpend', type: 'uint256' },
      { name: '_maxPerTradeSpend', type: 'uint256' },
      { name: '_approvalThreshold', type: 'uint256' }
    ],
    stateMutability: 'payable'
  },
  {
    type: 'function',
    name: 'executeTrade',
    inputs: [
      { name: 'amount', type: 'uint256' },
      { name: 'price', type: 'uint256' },
      { name: 'recipient', type: 'address' },
      { name: 'data', type: 'bytes' }
    ],
    outputs: [
      { name: 'executed', type: 'bool' },
      { name: 'tradeId', type: 'uint256' }
    ],
    stateMutability: 'nonpayable'
  },
  {
    type: 'function',
    name: 'approveTrade',
    inputs: [{ name: 'tradeId', type: 'uint256' }],
    outputs: [],
    stateMutability: 'nonpayable'
  },
  {
    type: 'function',
    name: 'rejectTrade',
    inputs: [
      { name: 'tradeId', type: 'uint256' },
      { name: 'reason', type: 'string' }
    ],
    outputs: [],
    stateMutability: 'nonpayable'
  },
  {
    type: 'function',
    name: 'killSwitch',
    inputs: [],
    outputs: [],
    stateMutability: 'nonpayable'
  },
  {
    type: 'function',
    name: 'getVaultState',
    inputs: [],
    outputs: [
      { name: 'killed', type: 'bool' },
      { name: 'balance', type: 'uint256' },
      { name: 'spent', type: 'uint256' },
      { name: 'totalCap', type: 'uint256' },
      { name: 'perTradeCap', type: 'uint256' },
      { name: 'threshold', type: 'uint256' },
      { name: 'agentAddress', type: 'address' },
      { name: 'ownerAddress', type: 'address' }
    ],
    stateMutability: 'view'
  },
  {
    type: 'event',
    name: 'TradeAttempted',
    inputs: [
      { name: 'caller', type: 'address', indexed: true },
      { name: 'amount', type: 'uint256', indexed: false },
      { name: 'price', type: 'uint256', indexed: false },
      { name: 'timestamp', type: 'uint256', indexed: false }
    ]
  },
  {
    type: 'event',
    name: 'TradeExecuted',
    inputs: [
      { name: 'tradeId', type: 'uint256', indexed: true },
      { name: 'amount', type: 'uint256', indexed: false },
      { name: 'price', type: 'uint256', indexed: false },
      { name: 'recipient', type: 'address', indexed: false },
      { name: 'timestamp', type: 'uint256', indexed: false }
    ]
  },
  {
    type: 'event',
    name: 'TradePendingApproval',
    inputs: [
      { name: 'tradeId', type: 'uint256', indexed: true },
      { name: 'amount', type: 'uint256', indexed: false },
      { name: 'price', type: 'uint256', indexed: false },
      { name: 'recipient', type: 'address', indexed: false },
      { name: 'timestamp', type: 'uint256', indexed: false }
    ]
  },
  {
    type: 'event',
    name: 'TradeApproved',
    inputs: [
      { name: 'tradeId', type: 'uint256', indexed: true },
      { name: 'amount', type: 'uint256', indexed: false },
      { name: 'price', type: 'uint256', indexed: false },
      { name: 'timestamp', type: 'uint256', indexed: false }
    ]
  },
  {
    type: 'event',
    name: 'TradeRejected',
    inputs: [
      { name: 'reason', type: 'string', indexed: false },
      { name: 'amount', type: 'uint256', indexed: false },
      { name: 'price', type: 'uint256', indexed: false },
      { name: 'timestamp', type: 'uint256', indexed: false }
    ]
  },
  {
    type: 'event',
    name: 'KillSwitchTriggered',
    inputs: [
      { name: 'owner', type: 'address', indexed: true },
      { name: 'refundedAmount', type: 'uint256', indexed: false },
      { name: 'timestamp', type: 'uint256', indexed: false }
    ]
  }
] as const;

export type VaultTradeOutcome = 'EXECUTED' | 'PENDING_APPROVAL' | 'REJECTED' | 'FAILED';

export interface DecodedVaultLog {
  eventName: string;
  args: Record<string, unknown>;
}

export interface InspectedVaultReceipt {
  outcome: VaultTradeOutcome;
  tradeId?: string;
  reason?: string;
  attempted: boolean;
  decodedEvents: DecodedVaultLog[];
}

export interface SubmittedVaultTradeResult extends InspectedVaultReceipt {
  hash: Hex;
  receipt: unknown;
}

const DEFAULT_AGENT_KEY: Hex = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const DEFAULT_OWNER_KEY: Hex = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

function resolvePrivateKey(raw: string | undefined, fallback: Hex): Hex {
  if (raw && /^0x[0-9a-fA-F]{64}$/.test(raw.trim())) {
    return raw.trim() as Hex;
  }
  return fallback;
}

export interface ReceiptLogLike {
  address?: string;
  data: Hex;
  topics: readonly Hex[] | Hex[];
  eventName?: string;
  args?: Record<string, unknown>;
}

export interface ReceiptLike {
  status?: 'success' | 'reverted' | string;
  logs?: readonly ReceiptLogLike[];
}

export function inspectAgentVaultReceipt(
  receipt: ReceiptLike,
  vaultAddress?: string | null
): InspectedVaultReceipt {
  const decodedEvents: DecodedVaultLog[] = [];
  let attempted = false;
  let outcome: VaultTradeOutcome = 'FAILED';
  let tradeId: string | undefined;
  let reason: string | undefined;

  const expectedAddr = vaultAddress ? vaultAddress.toLowerCase() : null;
  for (const log of receipt.logs ?? []) {
    if (expectedAddr && log.address && log.address.toLowerCase() !== expectedAddr) {
      continue;
    }

    let eventName = log.eventName;
    let args: Record<string, unknown> = log.args ?? {};

    if (!eventName && log.topics && log.topics.length > 0) {
      try {
        const decoded = decodeEventLog({
          abi: AGENT_VAULT_ABI,
          data: log.data,
          topics: log.topics as [Hex, ...Hex[]]
        });
        eventName = decoded.eventName;
        args = (decoded.args ?? {}) as Record<string, unknown>;
      } catch {
        continue;
      }
    }

    if (!eventName) continue;
    decodedEvents.push({ eventName, args });

    if (eventName === 'TradeAttempted') {
      attempted = true;
    } else if (eventName === 'TradeExecuted') {
      outcome = 'EXECUTED';
      if (args.tradeId !== undefined && args.tradeId !== null) {
        tradeId = String(args.tradeId);
      }
    } else if (eventName === 'TradePendingApproval') {
      outcome = 'PENDING_APPROVAL';
      if (args.tradeId !== undefined && args.tradeId !== null) {
        tradeId = String(args.tradeId);
      }
    } else if (eventName === 'TradeRejected') {
      outcome = 'REJECTED';
      reason =
        typeof args.reason === 'string' && args.reason.trim()
          ? args.reason.trim()
          : 'Trade rejected by AgentVault';
    }
  }

  if (receipt.status === 'reverted') {
    outcome = 'FAILED';
    reason = reason || 'Transaction reverted on-chain';
  } else if (outcome === 'FAILED') {
    reason = 'No AgentVault execution outcome event found in transaction receipt';
  }

  return {
    outcome,
    ...(tradeId !== undefined ? { tradeId } : {}),
    ...(reason !== undefined ? { reason } : {}),
    attempted,
    decodedEvents
  };
}

export class ContractClient {
  public publicClient: ReturnType<typeof createPublicClient>;
  public walletClient: ReturnType<typeof createWalletClient>;
  public agentAccount: ReturnType<typeof privateKeyToAccount>;
  public vaultAddress: Address | null = null;
  public rpcUrl: string;

  public ownerAccount: ReturnType<typeof privateKeyToAccount>;

  constructor(
    vaultAddress?: string,
    rpcUrl: string = process.env.RPC_URL || 'http://127.0.0.1:8545',
    agentPrivateKey?: string,
    ownerPrivateKey?: string
  ) {
    this.rpcUrl = rpcUrl;
    this.agentAccount = privateKeyToAccount(
      resolvePrivateKey(agentPrivateKey ?? process.env.AGENT_PRIVATE_KEY, DEFAULT_AGENT_KEY)
    );
    this.ownerAccount = privateKeyToAccount(
      resolvePrivateKey(ownerPrivateKey ?? process.env.OWNER_PRIVATE_KEY, DEFAULT_OWNER_KEY)
    );
    this.vaultAddress = (vaultAddress as Address) || (process.env.VAULT_ADDRESS as Address) || null;

    this.publicClient = createPublicClient({
      chain: localhost,
      transport: http(this.rpcUrl)
    });

    this.walletClient = createWalletClient({
      chain: localhost,
      transport: http(this.rpcUrl)
    });
  }

  public setVaultAddress(address: string): void {
    this.vaultAddress = address as Address;
  }

  public async getVaultState(vaultAddressOverride?: string) {
    const targetVault = (vaultAddressOverride as Address) || this.vaultAddress;
    if (!targetVault) return null;
    try {
      const data = await this.publicClient.readContract({
        address: targetVault,
        abi: AGENT_VAULT_ABI,
        functionName: 'getVaultState'
      });
      return {
        killed: data[0],
        balanceEth: formatEther(data[1]),
        spentEth: formatEther(data[2]),
        totalCapEth: formatEther(data[3]),
        perTradeCapEth: formatEther(data[4]),
        thresholdEth: formatEther(data[5]),
        agent: data[6],
        owner: data[7]
      };
    } catch (err) {
      console.warn('[ContractClient] Could not read vault state:', (err as Error).message);
      return null;
    }
  }

  public async submitTrade(
    amountEth: number,
    priceUsd: number,
    recipient?: string,
    vaultAddressOverride?: string
  ): Promise<SubmittedVaultTradeResult> {
    const targetVault = (vaultAddressOverride as Address) || this.vaultAddress;
    if (!targetVault) {
      throw new Error('Vault address not set in contract client');
    }

    const targetRecipient = (recipient as Address) || this.agentAccount.address;
    const amountWei = parseEther(amountEth.toString());
    const priceScaled = BigInt(Math.round(priceUsd * 100));

    const hash = await this.walletClient.writeContract({
      address: targetVault,
      abi: AGENT_VAULT_ABI,
      functionName: 'executeTrade',
      args: [amountWei, priceScaled, targetRecipient, '0x'],
      account: this.agentAccount,
      chain: localhost
    });

    const receipt = await this.publicClient.waitForTransactionReceipt({ hash });
    const inspected = inspectAgentVaultReceipt(receipt as ReceiptLike, targetVault);
    return {
      hash,
      receipt,
      ...inspected
    };
  }

  public async approveTrade(tradeId: number | string, vaultAddressOverride?: string) {
    const targetVault = (vaultAddressOverride as Address) || this.vaultAddress;
    if (!targetVault) throw new Error('Vault address not set');
    const hash = await this.walletClient.writeContract({
      address: targetVault,
      abi: AGENT_VAULT_ABI,
      functionName: 'approveTrade',
      args: [BigInt(tradeId)],
      account: this.ownerAccount,
      chain: localhost
    });
    const receipt = await this.publicClient.waitForTransactionReceipt({ hash });
    const inspected = inspectAgentVaultReceipt(receipt as ReceiptLike, targetVault);
    return { hash, receipt, ...inspected };
  }

  public async rejectTrade(
    tradeId: number | string,
    reason: string = 'Manually rejected by owner',
    vaultAddressOverride?: string
  ) {
    const targetVault = (vaultAddressOverride as Address) || this.vaultAddress;
    if (!targetVault) throw new Error('Vault address not set');
    const hash = await this.walletClient.writeContract({
      address: targetVault,
      abi: AGENT_VAULT_ABI,
      functionName: 'rejectTrade',
      args: [BigInt(tradeId), reason],
      account: this.ownerAccount,
      chain: localhost
    });
    const receipt = await this.publicClient.waitForTransactionReceipt({ hash });
    const inspected = inspectAgentVaultReceipt(receipt as ReceiptLike, targetVault);
    return { hash, receipt, ...inspected };
  }

  public async killSwitch(vaultAddressOverride?: string) {
    const targetVault = (vaultAddressOverride as Address) || this.vaultAddress;
    if (!targetVault) throw new Error('Vault address not set');
    const hash = await this.walletClient.writeContract({
      address: targetVault,
      abi: AGENT_VAULT_ABI,
      functionName: 'killSwitch',
      account: this.ownerAccount,
      chain: localhost
    });
    const receipt = await this.publicClient.waitForTransactionReceipt({ hash });
    return { hash, receipt };
  }
}
