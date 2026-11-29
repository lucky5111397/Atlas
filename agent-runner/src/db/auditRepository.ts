import { randomBytes } from 'node:crypto';
import type { TradeEventPayload } from '../../../shared/types/agentConfig.js';
import type { Order } from '../orderbook/types.js';
import type { OrderFillRecord } from './fillRepository.js';
import type { PaperPortfolioState, PaperTradeRecord } from './paperPortfolioRepository.js';
import { ForbiddenError, getIndexedCollection, StorageUnavailableError } from './mongoClient.js';
import { ValidationError } from './mcpTokenRepository.js';

export type AuditActorType =
  | 'WEB'
  | 'MCP'
  | 'AI_AGENT'
  | 'RULE_ENGINE'
  | 'CONTRACT_WATCHER'
  | 'SYSTEM';

export type AuditMode = 'PAPER' | 'LOCAL_BOOK' | 'VAULT' | 'SIMULATED';

export interface AuditVerification {
  verified: boolean;
  source: string;
  details?: string;
}

export interface AuditPositionSnapshot {
  quantity: number;
  avgEntryPrice: number;
}

export interface AuditEventRecord {
  id: string;
  firebaseUid: string;
  correlationId: string;
  actorType: AuditActorType;
  mcpTokenId?: string | null;
  mode: AuditMode;
  eventType: string;
  status: string;
  outcome: string;
  symbol?: string;
  side?: 'BUY' | 'SELL';
  quantity?: number;
  price?: number;
  priceSource?: string;
  reason?: string;
  strategyId?: string;
  orderId?: string;
  tradeId?: string;
  previewId?: string;
  txHash?: string;
  cashBeforeUsd?: number;
  cashAfterUsd?: number;
  positionBefore?: AuditPositionSnapshot | null;
  positionAfter?: AuditPositionSnapshot | null;
  verification?: AuditVerification;
  timestamp: number;
  legacy?: boolean;
  gaps?: string[];
}

export interface AuditEventDocument extends AuditEventRecord {
  createdAt: Date;
}

export type AppendAuditEventInput = Omit<AuditEventRecord, 'id' | 'timestamp'> & {
  id?: string;
  timestamp?: number;
};

export interface AuditEventCollectionLike {
  insertOne(doc: AuditEventDocument): Promise<unknown>;
  find(filter: Record<string, unknown>): {
    sort(sort: Record<string, 1 | -1>): {
      limit(n: number): {
        toArray(): Promise<AuditEventDocument[]>;
      };
      toArray(): Promise<AuditEventDocument[]>;
    };
    toArray(): Promise<AuditEventDocument[]>;
  };
}

async function getAuditEventsCollection() {
  return getIndexedCollection<AuditEventDocument>('audit_events', async (col) => {
    await col.createIndex({ id: 1 }, { unique: true });
    await col.createIndex({ firebaseUid: 1, timestamp: -1, id: -1 });
    await col.createIndex({ firebaseUid: 1, correlationId: 1, timestamp: 1 });
    await col.createIndex({ firebaseUid: 1, tradeId: 1 });
    await col.createIndex({ firebaseUid: 1, orderId: 1 });
  });
}

function toAuditEventRecord(doc: AuditEventDocument): AuditEventRecord {
  const rec: AuditEventRecord = {
    id: doc.id,
    firebaseUid: doc.firebaseUid,
    correlationId: doc.correlationId,
    actorType: doc.actorType,
    mode: doc.mode,
    eventType: doc.eventType,
    status: doc.status,
    outcome: doc.outcome,
    timestamp: doc.timestamp
  };
  if (doc.mcpTokenId !== undefined) rec.mcpTokenId = doc.mcpTokenId;
  if (doc.symbol !== undefined) rec.symbol = doc.symbol;
  if (doc.side !== undefined) rec.side = doc.side;
  if (doc.quantity !== undefined) rec.quantity = doc.quantity;
  if (doc.price !== undefined) rec.price = doc.price;
  if (doc.priceSource !== undefined) rec.priceSource = doc.priceSource;
  if (doc.reason !== undefined) rec.reason = doc.reason;
  if (doc.strategyId !== undefined) rec.strategyId = doc.strategyId;
  if (doc.orderId !== undefined) rec.orderId = doc.orderId;
  if (doc.tradeId !== undefined) rec.tradeId = doc.tradeId;
  if (doc.previewId !== undefined) rec.previewId = doc.previewId;
  if (doc.txHash !== undefined) rec.txHash = doc.txHash;
  if (doc.cashBeforeUsd !== undefined) rec.cashBeforeUsd = doc.cashBeforeUsd;
  if (doc.cashAfterUsd !== undefined) rec.cashAfterUsd = doc.cashAfterUsd;
  if (doc.positionBefore !== undefined) rec.positionBefore = doc.positionBefore;
  if (doc.positionAfter !== undefined) rec.positionAfter = doc.positionAfter;
  if (doc.verification !== undefined) rec.verification = doc.verification;
  if (doc.legacy !== undefined) rec.legacy = doc.legacy;
  if (doc.gaps !== undefined) rec.gaps = doc.gaps;
  return rec;
}

export function createAuditRepository(
  getCollection: () => Promise<AuditEventCollectionLike> = getAuditEventsCollection
) {
  return {
    /**
     * Strictly append-only write into audit_events (insertOne only, never updates or deletes).
     */
    async appendAuditEvent(input: AppendAuditEventInput): Promise<AuditEventRecord> {
      const now = typeof input.timestamp === 'number' ? input.timestamp : Date.now();
      const id = input.id || `aud_${now}_${randomBytes(6).toString('hex')}`;
      const doc: AuditEventDocument = {
        ...input,
        id,
        timestamp: now,
        createdAt: new Date(now)
      };
      try {
        const col = await getCollection();
        await col.insertOne(doc);
        return toAuditEventRecord(doc);
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    },

    async listAuditEventsByUid(firebaseUid: string, limit = 500): Promise<AuditEventRecord[]> {
      try {
        const col = await getCollection();
        const docs = await col
          .find({ firebaseUid })
          .sort({ timestamp: -1, id: -1 })
          .limit(limit)
          .toArray();
        return docs.map(toAuditEventRecord);
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    },

    async findAuditEventsByLookupId(lookupId: string): Promise<AuditEventRecord[]> {
      try {
        const col = await getCollection();
        const docs = await col
          .find({
            $or: [
              { id: lookupId },
              { tradeId: lookupId },
              { orderId: lookupId },
              { previewId: lookupId },
              { correlationId: lookupId }
            ]
          })
          .sort({ timestamp: 1, id: 1 })
          .toArray();
        return docs.map(toAuditEventRecord);
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    }
  };
}

const defaultRepo = createAuditRepository();

export const appendAuditEvent = defaultRepo.appendAuditEvent;
export const listAuditEventsByUid = defaultRepo.listAuditEventsByUid;
export const findAuditEventsByLookupId = defaultRepo.findAuditEventsByLookupId;

export interface AuditCursor {
  t: number;
  id: string;
}

export function encodeAuditCursor(item: { timestamp: number; id: string }): string {
  return Buffer.from(JSON.stringify({ t: item.timestamp, id: item.id }), 'utf8').toString(
    'base64url'
  );
}

export function decodeAuditCursor(raw: string): AuditCursor {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<AuditCursor>;
    if (
      typeof parsed?.t !== 'number' ||
      !Number.isFinite(parsed.t) ||
      typeof parsed?.id !== 'string' ||
      !parsed.id
    ) {
      throw new Error('Invalid cursor structure');
    }
    return { t: parsed.t, id: parsed.id };
  } catch {
    throw new ValidationError('Invalid audit pagination cursor');
  }
}

export function parseAuditTimestampFilter(raw: string | undefined, fieldName: string): number | undefined {
  if (raw === undefined || raw === '') return undefined;
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) return parsed;
  throw new ValidationError(`Invalid ${fieldName} timestamp filter: ${raw}`);
}

export interface AuditEventsQueryFilters {
  status?: string;
  outcome?: string;
  mode?: string;
  symbol?: string;
  since?: number;
  until?: number;
  tradeId?: string;
  orderId?: string;
  correlationId?: string;
  cursor?: string;
  limit?: number;
}

function inferLegacyTradeMode(te: TradeEventPayload): AuditMode {
  if (te.mode) return te.mode;
  if (te.tradeId.startsWith('SIM-')) return 'SIMULATED';
  if (te.tradeId.startsWith('PPR-')) return 'PAPER';
  if (te.tradeId.startsWith('FILL-')) return 'LOCAL_BOOK';
  return 'VAULT';
}

function mapLegacyTradeEvent(uid: string, te: TradeEventPayload): AuditEventRecord {
  const mode = inferLegacyTradeMode(te);
  const gaps: string[] = [];
  if (!te.correlationId) gaps.push('missing_correlation_id');
  gaps.push('missing_cash_and_position_deltas');
  gaps.push('missing_actor_metadata');
  if (mode === 'SIMULATED') {
    gaps.push('simulated_offchain_unverified');
  } else if (te.txHash && te.verifiedOnChain !== true) {
    gaps.push('unverified_onchain_receipt');
  }

  return {
    id: `legacy_te_${te.tradeId}`,
    firebaseUid: uid,
    correlationId: te.correlationId || `legacy_te_${te.tradeId}`,
    actorType: mode === 'SIMULATED' ? 'WEB' : 'SYSTEM',
    mode,
    eventType: mode === 'SIMULATED' ? 'SIMULATED_EVENT' : 'LEGACY_TRADE_EVENT',
    status: te.status,
    outcome: te.status,
    symbol: te.asset,
    side: te.action,
    quantity: te.amount,
    price: te.price,
    priceSource: mode === 'SIMULATED' ? 'simulated' : mode === 'VAULT' ? 'on_chain' : undefined,
    reason: te.reason,
    tradeId: te.tradeId,
    txHash: te.txHash,
    verification:
      mode === 'SIMULATED'
        ? { verified: false, source: 'simulated', details: 'Simulated off-chain event' }
        : te.verifiedOnChain === true
          ? { verified: true, source: 'AgentVault' }
          : { verified: false, source: 'legacy_trade_events' },
    timestamp: te.timestamp,
    legacy: true,
    gaps
  };
}

function mapLegacyPaperTrade(uid: string, pt: PaperTradeRecord): AuditEventRecord {
  const gaps: string[] = [];
  if (!pt.correlationId) gaps.push('missing_correlation_id');
  if (!pt.previewId) gaps.push('missing_preview_record');
  gaps.push('missing_cash_before_after');
  if (!pt.priceSource) gaps.push('missing_quote_price_source');

  return {
    id: `legacy_ppr_${pt.id}`,
    firebaseUid: uid,
    correlationId: pt.correlationId || `legacy_ppr_${pt.id}`,
    actorType:
      pt.source === 'AI_AGENT'
        ? 'AI_AGENT'
        : pt.source === 'RULE_TRIGGER'
          ? 'RULE_ENGINE'
          : pt.source === 'MCP'
            ? 'MCP'
            : 'WEB',
    mode: 'PAPER',
    eventType: 'LEGACY_PAPER_TRADE',
    status: 'EXECUTED',
    outcome: 'EXECUTED',
    symbol: pt.symbol,
    side: pt.side,
    quantity: pt.quantity,
    price: pt.price,
    priceSource: pt.priceSource,
    reason: pt.reasoning,
    tradeId: pt.id,
    previewId: pt.previewId,
    verification: { verified: true, source: 'paper_portfolios' },
    timestamp: pt.timestamp,
    legacy: true,
    gaps
  };
}

function mapLegacyOrder(uid: string, ord: Order): AuditEventRecord {
  return {
    id: `legacy_ord_${ord.id}`,
    firebaseUid: uid,
    correlationId: `legacy_ord_${ord.id}`,
    actorType: 'WEB',
    mode: 'LOCAL_BOOK',
    eventType: 'LEGACY_LOCAL_BOOK_ORDER',
    status: ord.status,
    outcome: ord.status,
    symbol: ord.symbol,
    side: ord.side,
    quantity: ord.quantity,
    price: ord.price,
    priceSource: 'local_book',
    orderId: ord.id,
    reason: ord.finalizedReason,
    verification: { verified: true, source: 'orders' },
    timestamp: ord.timestamp,
    legacy: true,
    gaps: ['missing_correlation_id', 'missing_preview_record', 'missing_fill_breakdown']
  };
}

export function buildMergedAuditEvents(params: {
  uid: string;
  auditEvents: AuditEventRecord[];
  legacyTradeEvents: TradeEventPayload[];
  legacyPaperTrades: PaperTradeRecord[];
  legacyOrders: Order[];
}): AuditEventRecord[] {
  const { uid, auditEvents, legacyTradeEvents, legacyPaperTrades, legacyOrders } = params;
  const auditedTradeIds = new Set<string>();
  const auditedOrderIds = new Set<string>();

  for (const ev of auditEvents) {
    if (ev.tradeId) auditedTradeIds.add(ev.tradeId);
    if (ev.orderId) auditedOrderIds.add(ev.orderId);
  }

  const merged: AuditEventRecord[] = [...auditEvents];

  for (const te of legacyTradeEvents) {
    if (!auditedTradeIds.has(te.tradeId)) {
      auditedTradeIds.add(te.tradeId);
      merged.push(mapLegacyTradeEvent(uid, te));
    }
  }

  for (const pt of legacyPaperTrades) {
    if (!auditedTradeIds.has(pt.id)) {
      auditedTradeIds.add(pt.id);
      merged.push(mapLegacyPaperTrade(uid, pt));
    }
  }

  for (const ord of legacyOrders) {
    if (!auditedOrderIds.has(ord.id)) {
      auditedOrderIds.add(ord.id);
      merged.push(mapLegacyOrder(uid, ord));
    }
  }

  return merged;
}

export function filterAndPaginateAuditEvents(
  events: AuditEventRecord[],
  filters: AuditEventsQueryFilters
): {
  events: AuditEventRecord[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number;
} {
  const statusFilter = filters.status?.trim().toUpperCase();
  const outcomeFilter = filters.outcome?.trim().toUpperCase();
  const modeFilter = filters.mode?.trim().toUpperCase();
  const symbolFilter = filters.symbol?.trim().toUpperCase().replace('_', '/');

  const filtered = events.filter((ev) => {
    if (statusFilter && ev.status.toUpperCase() !== statusFilter) return false;
    if (outcomeFilter && ev.outcome.toUpperCase() !== outcomeFilter) return false;
    if (modeFilter && ev.mode.toUpperCase() !== modeFilter) return false;
    if (symbolFilter && (ev.symbol || '').toUpperCase().replace('_', '/') !== symbolFilter) {
      return false;
    }
    if (filters.since !== undefined && ev.timestamp < filters.since) return false;
    if (filters.until !== undefined && ev.timestamp > filters.until) return false;
    if (filters.tradeId && ev.tradeId !== filters.tradeId) return false;
    if (filters.orderId && ev.orderId !== filters.orderId) return false;
    if (filters.correlationId && ev.correlationId !== filters.correlationId) return false;
    return true;
  });

  filtered.sort((a, b) => {
    if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
    return b.id.localeCompare(a.id);
  });

  const totalCount = filtered.length;
  const cursor = filters.cursor ? decodeAuditCursor(filters.cursor) : null;
  const afterCursor = cursor
    ? filtered.filter(
        (ev) => ev.timestamp < cursor.t || (ev.timestamp === cursor.t && ev.id < cursor.id)
      )
    : filtered;

  const limit = Math.min(Math.max(1, Math.floor(filters.limit ?? 50)), 200);
  const page = afterCursor.slice(0, limit);
  const hasMore = afterCursor.length > limit;
  const nextCursor = hasMore && page.length > 0 ? encodeAuditCursor(page[page.length - 1]) : null;

  return {
    events: page,
    nextCursor,
    hasMore,
    totalCount
  };
}

export interface SanitizedUserFill {
  tradeId: string;
  role: 'TAKER' | 'MAKER' | 'SELF';
  makerOrderId: string;
  takerOrderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  price: number;
  quantity: number;
  timestamp: number;
  correlationId?: string;
}

export function sanitizeFillForUser(uid: string, fill: OrderFillRecord): SanitizedUserFill {
  const role: 'TAKER' | 'MAKER' | 'SELF' =
    fill.takerUid === uid && fill.makerUid === uid
      ? 'SELF'
      : fill.takerUid === uid
        ? 'TAKER'
        : 'MAKER';

  return {
    tradeId: fill.tradeId,
    role,
    makerOrderId: fill.makerOrderId,
    takerOrderId: fill.takerOrderId,
    symbol: fill.symbol,
    side: fill.side,
    price: fill.price,
    quantity: fill.quantity,
    timestamp: fill.timestamp,
    ...(fill.correlationId ? { correlationId: fill.correlationId } : {})
  };
}

export function buildAuditTrailResponse(params: {
  uid: string;
  lookupId: string;
  allUserEvents: AuditEventRecord[];
  userFills: OrderFillRecord[];
}): {
  lookupId: string;
  correlationId: string | null;
  mode: AuditMode | 'UNKNOWN';
  timeline: AuditEventRecord[];
  fills: SanitizedUserFill[];
  gaps: string[];
} | null {
  const { uid, lookupId, allUserEvents, userFills } = params;

  const directMatches = allUserEvents.filter(
    (ev) =>
      ev.id === lookupId ||
      ev.tradeId === lookupId ||
      ev.orderId === lookupId ||
      ev.previewId === lookupId ||
      ev.correlationId === lookupId
  );

  const directFills = userFills.filter(
    (f) =>
      f.tradeId === lookupId ||
      f.makerOrderId === lookupId ||
      f.takerOrderId === lookupId ||
      f.correlationId === lookupId
  );

  if (directMatches.length === 0 && directFills.length === 0) {
    return null;
  }

  const correlationIds = new Set<string>();
  const relatedOrderIds = new Set<string>();
  const relatedTradeIds = new Set<string>();
  const relatedPreviewIds = new Set<string>();

  for (const ev of directMatches) {
    if (ev.correlationId && !ev.correlationId.startsWith('legacy_')) {
      correlationIds.add(ev.correlationId);
    }
    if (ev.orderId) relatedOrderIds.add(ev.orderId);
    if (ev.tradeId) relatedTradeIds.add(ev.tradeId);
    if (ev.previewId) relatedPreviewIds.add(ev.previewId);
  }
  for (const f of directFills) {
    if (f.correlationId) correlationIds.add(f.correlationId);
    if (f.takerUid === uid) relatedOrderIds.add(f.takerOrderId);
    if (f.makerUid === uid) relatedOrderIds.add(f.makerOrderId);
    relatedTradeIds.add(f.tradeId);
  }

  const timeline = allUserEvents.filter((ev) => {
    if (directMatches.includes(ev)) return true;
    if (ev.correlationId && correlationIds.has(ev.correlationId)) return true;
    if (ev.orderId && relatedOrderIds.has(ev.orderId)) return true;
    if (ev.tradeId && relatedTradeIds.has(ev.tradeId)) return true;
    if (ev.previewId && relatedPreviewIds.has(ev.previewId)) return true;
    return false;
  });

  timeline.sort((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
    return a.id.localeCompare(b.id);
  });

  const fills = userFills
    .filter(
      (f) =>
        (f.correlationId && correlationIds.has(f.correlationId)) ||
        relatedTradeIds.has(f.tradeId) ||
        relatedOrderIds.has(f.takerOrderId) ||
        relatedOrderIds.has(f.makerOrderId)
    )
    .map((f) => sanitizeFillForUser(uid, f))
    .sort((a, b) => a.timestamp - b.timestamp);

  const correlationId =
    timeline.find((e) => e.correlationId && !e.correlationId.startsWith('legacy_'))?.correlationId ??
    fills.find((f) => f.correlationId)?.correlationId ??
    null;

  const mode: AuditMode | 'UNKNOWN' = timeline[0]?.mode ?? (fills.length > 0 ? 'LOCAL_BOOK' : 'UNKNOWN');

  const gapsSet = new Set<string>();
  for (const ev of timeline) {
    for (const g of ev.gaps ?? []) {
      gapsSet.add(g);
    }
  }
  if (mode === 'PAPER') {
    const hasPreview = timeline.some((e) => e.eventType === 'PREVIEW' || e.status === 'PREVIEW');
    const hasExecuted = timeline.some((e) => e.status === 'EXECUTED');
    if (hasExecuted && !hasPreview) {
      gapsSet.add('missing_preview_record');
    }
    if (
      hasExecuted &&
      !timeline.some((e) => e.status === 'EXECUTED' && e.cashBeforeUsd !== undefined && e.cashAfterUsd !== undefined)
    ) {
      gapsSet.add('missing_cash_before_after');
    }
  }
  if (mode === 'SIMULATED') {
    gapsSet.add('simulated_offchain_unverified');
  }

  return {
    lookupId,
    correlationId,
    mode,
    timeline,
    fills,
    gaps: Array.from(gapsSet)
  };
}

export function extractLegacyPaperTrades(portfolio: PaperPortfolioState | null | undefined): PaperTradeRecord[] {
  if (!portfolio || !Array.isArray(portfolio.trades)) return [];
  return portfolio.trades;
}

export function assertAuditTrailOwnership(params: {
  uid: string;
  otherAuditEvents: AuditEventRecord[];
}): void {
  const ownedByOther = params.otherAuditEvents.some((e) => e.firebaseUid !== params.uid);
  if (ownedByOther) {
    throw new ForbiddenError('Forbidden: audit record belongs to another user');
  }
}
