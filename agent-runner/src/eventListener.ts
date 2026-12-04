import { WebSocketServer, WebSocket } from 'ws';
import { formatEther, isAddress } from 'viem';
import type { ContractClient } from './contractClient.js';
import { AGENT_VAULT_ABI } from './contractClient.js';
import { verifyFirebaseIdToken } from './auth/firebaseAdmin.js';
import { listTradeEventsByUid, upsertTradeEvent } from './db/tradeEventRepository.js';
import type { TradeEventPayload } from '../../shared/types/agentConfig.js';
import type { AppendAuditEventInput } from './db/auditRepository.js';

const WS_AUTH_TIMEOUT_MS = 5000;

export interface ContractLogLike {
  eventName?: string;
  args?: Record<string, unknown>;
  transactionHash?: string;
  logIndex?: number | bigint;
  address?: string;
}

export class EventListenerService {
  private wss: WebSocketServer | null = null;
  private contractClient: ContractClient;
  private authenticatedClients = new Map<WebSocket, string>();
  private unwatchList: Array<() => void> = [];
  private activeVaultOwnerUid: string | null = null;
  private vaultOwners = new Map<string, string>(); // lowercased vaultAddress -> uid
  private auditAppender: ((event: AppendAuditEventInput) => Promise<unknown>) | null = null;

  constructor(contractClient: ContractClient) {
    this.contractClient = contractClient;
  }

  public setAuditAppender(appender: (event: AppendAuditEventInput) => Promise<unknown>): void {
    this.auditAppender = appender;
  }

  public setActiveVaultOwnerUid(uid: string | null): void {
    this.activeVaultOwnerUid = uid;
  }

  public watchVaultForUser(uid: string, vaultAddress: string): void {
    const trimmed = vaultAddress.trim();
    if (!trimmed || !isAddress(trimmed)) return;
    this.vaultOwners.set(trimmed.toLowerCase(), uid);
    this.startContractWatcher();
  }

  public attachWebSocketServer(wss: WebSocketServer): void {
    this.wss = wss;
    this.wss.on('connection', (ws: WebSocket) => {
      const authTimer = setTimeout(() => {
        if (!this.authenticatedClients.has(ws) && ws.readyState === WebSocket.OPEN) {
          ws.close(4001, 'Unauthorized: authentication timeout');
        }
      }, WS_AUTH_TIMEOUT_MS);

      ws.on('message', async (raw) => {
        if (this.authenticatedClients.has(ws)) {
          return;
        }

        try {
          const parsed = JSON.parse(raw.toString());
          if (parsed?.type !== 'AUTH' || typeof parsed.token !== 'string' || !parsed.token.trim()) {
            clearTimeout(authTimer);
            ws.close(4001, 'Unauthorized');
            return;
          }

          const decoded = await verifyFirebaseIdToken(parsed.token.trim());
          clearTimeout(authTimer);

          if (ws.readyState !== WebSocket.OPEN) return;

          this.authenticatedClients.set(ws, decoded.uid);
          ws.send(JSON.stringify({ type: 'AUTH_OK', data: { uid: decoded.uid }, timestamp: Date.now() }));

          try {
            const history = await listTradeEventsByUid(decoded.uid, 100);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'EVENT_HISTORY', data: history, timestamp: Date.now() }));
            }
          } catch {
            // Storage temporarily unavailable; socket remains authenticated
          }
        } catch {
          clearTimeout(authTimer);
          if (ws.readyState === WebSocket.OPEN) {
            ws.close(4001, 'Unauthorized: invalid or expired token');
          }
        }
      });

      ws.on('close', () => {
        clearTimeout(authTimer);
        this.authenticatedClients.delete(ws);
      });

      ws.on('error', () => {
        clearTimeout(authTimer);
        this.authenticatedClients.delete(ws);
      });
    });
  }

  /**
   * Broadcasts market-wide updates only to authenticated WebSocket clients.
   */
  public broadcast(type: string, payload: unknown): void {
    if (!this.wss) return;
    const msg = JSON.stringify({ type, data: payload, timestamp: Date.now() });
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN && this.authenticatedClients.has(client)) {
        client.send(msg);
      }
    }
  }

  /**
   * Broadcasts private user-owned updates only to authenticated sockets belonging to uid.
   */
  public broadcastToUser(uid: string, type: string, payload: unknown): void {
    if (!this.wss) return;
    const msg = JSON.stringify({ type, data: payload, timestamp: Date.now() });
    for (const [client, clientUid] of this.authenticatedClients.entries()) {
      if (clientUid === uid && client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    }
  }

  /**
   * Persists a trade event to MongoDB Atlas for uid and broadcasts it only to uid's sockets.
   */
  public async pushEventForUser(
    uid: string,
    event: TradeEventPayload
  ): Promise<TradeEventPayload> {
    const saved = await upsertTradeEvent(uid, event);
    this.broadcastToUser(uid, 'TRADE_EVENT', saved);
    return saved;
  }

  public stopContractWatcher(): void {
    for (const unwatch of this.unwatchList) {
      try {
        unwatch();
      } catch {}
    }
    this.unwatchList = [];
  }

  public startContractWatcher(): void {
    this.stopContractWatcher();

    const addresses = new Set<string>(this.vaultOwners.keys());
    if (this.contractClient.vaultAddress) {
      addresses.add(this.contractClient.vaultAddress.toLowerCase());
    }

    for (const addr of addresses) {
      try {
        const unwatchAll = this.contractClient.publicClient.watchContractEvent({
          address: addr as `0x${string}`,
          abi: AGENT_VAULT_ABI,
          onLogs: (logs) => {
            for (const log of logs) {
              void this.handleContractLog(log as unknown as ContractLogLike, addr);
            }
          },
          onError: (err) => {
            console.warn('[events] watch error:', (err as Error).message);
          }
        });
        this.unwatchList.push(unwatchAll);
      } catch (err) {
        console.warn('[events] failed to watch events:', (err as Error).message);
      }
    }
  }

  public async handleContractLog(log: ContractLogLike, watchedAddress?: string): Promise<void> {
    const addrKey = (log.address || watchedAddress || '').toLowerCase();
    const configuredOwner = this.activeVaultOwnerUid || process.env.VAULT_OWNER_UID?.trim() || null;
    const ownerUid =
      (addrKey && this.vaultOwners.get(addrKey)) ||
      (!addrKey || addrKey === this.contractClient.vaultAddress?.toLowerCase()
        ? configuredOwner
        : null);
    if (!ownerUid) return;

    const eventName = log.eventName;
    const args = log.args ?? {};
    let payload: TradeEventPayload | null = null;
    const now = Date.now();
    const txShort = log.transactionHash ? log.transactionHash.slice(2, 10) : String(now);
    const logIdx = log.logIndex !== undefined ? String(log.logIndex) : '0';

    if (eventName === 'TradeAttempted') {
      payload = {
        tradeId: `ATT-${txShort}-${logIdx}`,
        timestamp: now,
        status: 'ATTEMPTED',
        asset: 'ETH/USDC',
        action: 'BUY',
        amount: Number(formatEther((args.amount as bigint) || 0n)),
        price: Number(args.price || 0) / 100,
        txHash: log.transactionHash,
        reason: `On-chain executeTrade attempted by ${String(args.caller || 'agent')}`,
        mode: 'VAULT',
        verifiedOnChain: true
      };
    } else if (eventName === 'TradeExecuted') {
      payload = {
        tradeId: args.tradeId?.toString() || `EXE-${txShort}-${logIdx}`,
        timestamp: now,
        status: 'EXECUTED',
        asset: 'ETH/USDC',
        action: 'BUY',
        amount: Number(formatEther((args.amount as bigint) || 0n)),
        price: Number(args.price || 0) / 100,
        txHash: log.transactionHash,
        mode: 'VAULT',
        verifiedOnChain: true
      };
    } else if (eventName === 'TradePendingApproval') {
      payload = {
        tradeId: args.tradeId?.toString() || `PND-${txShort}-${logIdx}`,
        timestamp: now,
        status: 'PENDING_APPROVAL',
        asset: 'ETH/USDC',
        action: 'BUY',
        amount: Number(formatEther((args.amount as bigint) || 0n)),
        price: Number(args.price || 0) / 100,
        txHash: log.transactionHash,
        mode: 'VAULT',
        verifiedOnChain: true
      };
    } else if (eventName === 'TradeApproved') {
      payload = {
        tradeId: args.tradeId?.toString() || `APR-${txShort}-${logIdx}`,
        timestamp: now,
        status: 'APPROVED',
        asset: 'ETH/USDC',
        action: 'BUY',
        amount: Number(formatEther((args.amount as bigint) || 0n)),
        price: Number(args.price || 0) / 100,
        txHash: log.transactionHash,
        mode: 'VAULT',
        verifiedOnChain: true
      };
    } else if (eventName === 'TradeRejected') {
      payload = {
        tradeId: `REJ-${txShort}-${logIdx}`,
        timestamp: now,
        status: 'REJECTED',
        asset: 'ETH/USDC',
        action: 'BUY',
        amount: Number(formatEther((args.amount as bigint) || 0n)),
        price: Number(args.price || 0) / 100,
        txHash: log.transactionHash,
        reason: typeof args.reason === 'string' ? args.reason : 'Rejected on-chain',
        mode: 'VAULT',
        verifiedOnChain: true
      };
    } else if (eventName === 'KillSwitchTriggered') {
      payload = {
        tradeId: `KILL-${txShort}-${logIdx}`,
        timestamp: now,
        status: 'KILLED',
        asset: 'ETH/USDC',
        action: 'BUY',
        amount: Number(formatEther((args.refundedAmount as bigint) || 0n)),
        price: 0,
        txHash: log.transactionHash,
        reason: 'Emergency kill switch triggered by owner',
        mode: 'VAULT',
        verifiedOnChain: true
      };
    }

    if (payload) {
      try {
        await this.pushEventForUser(ownerUid, payload);
      } catch (err) {
        console.warn('[events] failed to persist contract event:', (err as Error).message);
      }

      if (this.auditAppender) {
        try {
          await this.auditAppender({
            firebaseUid: ownerUid,
            correlationId: log.transactionHash ? `tx_${log.transactionHash}` : `evt_${now}_${logIdx}`,
            actorType: 'CONTRACT_WATCHER',
            mode: 'VAULT',
            eventType: 'CONTRACT_EVENT',
            status: payload.status,
            outcome: payload.status,
            symbol: payload.asset,
            side: payload.action,
            quantity: payload.amount,
            price: payload.price,
            priceSource: 'on_chain',
            reason: payload.reason,
            tradeId: payload.tradeId,
            txHash: payload.txHash,
            verification: {
              verified: true,
              source: 'AgentVault',
              details: `Verified on-chain ${eventName} event`
            },
            timestamp: payload.timestamp
          });
        } catch (err) {
          console.warn('[events] failed to append audit event:', (err as Error).message);
        }
      }
    }
  }
}
