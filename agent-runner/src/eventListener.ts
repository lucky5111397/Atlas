import { WebSocketServer, WebSocket } from 'ws';
import { formatEther } from 'viem';
import type { ContractClient } from './contractClient.js';
import { AGENT_VAULT_ABI } from './contractClient.js';
import { verifyFirebaseIdToken } from './auth/firebaseAdmin.js';
import { listTradeEventsByUid, upsertTradeEvent } from './db/tradeEventRepository.js';
import type { TradeEventPayload } from '../../shared/types/agentConfig.js';

const WS_AUTH_TIMEOUT_MS = 5000;

export class EventListenerService {
  private wss: WebSocketServer | null = null;
  private contractClient: ContractClient;
  private authenticatedClients = new Map<WebSocket, string>();
  private unwatchList: Array<() => void> = [];
  private activeVaultOwnerUid: string | null = null;

  constructor(contractClient: ContractClient) {
    this.contractClient = contractClient;
  }

  public setActiveVaultOwnerUid(uid: string | null): void {
    this.activeVaultOwnerUid = uid;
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

  public startContractWatcher(): void {
    for (const unwatch of this.unwatchList) {
      try { unwatch(); } catch {}
    }
    this.unwatchList = [];

    const vault = this.contractClient.vaultAddress;
    if (!vault) return;

    try {
      const unwatchAll = this.contractClient.publicClient.watchContractEvent({
        address: vault,
        abi: AGENT_VAULT_ABI,
        onLogs: (logs) => {
          for (const log of logs) {
            void this.handleContractLog(log);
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

  private async handleContractLog(log: any): Promise<void> {
    const ownerUid = this.activeVaultOwnerUid;
    if (!ownerUid) return;

    const eventName = log.eventName;
    const args = log.args;
    let payload: TradeEventPayload | null = null;
    const now = Date.now();

    if (eventName === 'TradeExecuted') {
      payload = {
        tradeId: args.tradeId?.toString() || '0',
        timestamp: now,
        status: 'EXECUTED',
        asset: 'ETH/USDC',
        action: 'BUY',
        amount: Number(formatEther(args.amount || 0n)),
        price: Number(args.price || 0) / 100,
        txHash: log.transactionHash
      };
    } else if (eventName === 'TradePendingApproval') {
      payload = {
        tradeId: args.tradeId?.toString() || '0',
        timestamp: now,
        status: 'PENDING_APPROVAL',
        asset: 'ETH/USDC',
        action: 'BUY',
        amount: Number(formatEther(args.amount || 0n)),
        price: Number(args.price || 0) / 100,
        txHash: log.transactionHash
      };
    } else if (eventName === 'TradeApproved') {
      payload = {
        tradeId: args.tradeId?.toString() || '0',
        timestamp: now,
        status: 'APPROVED',
        asset: 'ETH/USDC',
        action: 'BUY',
        amount: Number(formatEther(args.amount || 0n)),
        price: Number(args.price || 0) / 100,
        txHash: log.transactionHash
      };
    } else if (eventName === 'TradeRejected') {
      payload = {
        tradeId: '0',
        timestamp: now,
        status: 'REJECTED',
        asset: 'ETH/USDC',
        action: 'BUY',
        amount: Number(formatEther(args.amount || 0n)),
        price: Number(args.price || 0) / 100,
        txHash: log.transactionHash,
        reason: args.reason
      };
    } else if (eventName === 'KillSwitchTriggered') {
      payload = {
        tradeId: 'KILL',
        timestamp: now,
        status: 'KILLED',
        asset: 'ETH/USDC',
        action: 'BUY',
        amount: Number(formatEther(args.refundedAmount || 0n)),
        price: 0,
        txHash: log.transactionHash,
        reason: 'Emergency kill switch triggered by owner'
      };
    }

    if (payload) {
      try {
        await this.pushEventForUser(ownerUid, payload);
      } catch (err) {
        console.warn('[events] failed to persist contract event:', (err as Error).message);
      }
    }
  }
}
