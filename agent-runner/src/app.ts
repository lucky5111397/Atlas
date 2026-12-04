import { randomBytes } from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { isAddress } from 'viem';
import { LocalBookValidationError, MatchingEngine, normalizeLocalBookSymbol } from './orderbook/matchingEngine.js';
import type { PriceFeedService } from './priceFeed.js';
import { VaultSignerNotConfiguredError, type ContractClient } from './contractClient.js';
import { isOriginAllowed } from './security/originAllowlist.js';
import type { RuleEngine } from './ruleEngine.js';
import type { EventListenerService } from './eventListener.js';
import { backpackClient } from './backpackClient.js';
import {
  createRequireFirebaseAuth,
  createRequireFirebaseOrMcpAnyAuth,
  createRequireFirebaseOrMcpAuth,
  type AuthMiddlewareDeps
} from './middleware/requireFirebaseAuth.js';
import { ForbiddenError, isMongoConfigured, StorageUnavailableError } from './db/mongoClient.js';
import { findUserProfileByUid, upsertUserProfile } from './db/userRepository.js';
import {
  AmbiguousStrategyNameError,
  deactivateAllStrategiesForUser,
  deleteStrategyForUser,
  findLatestStrategyByUid,
  findStrategyByIdForUser,
  getDefaultConfigForUser,
  listStrategiesByUid,
  resolveStrategyByIdOrNameForUser,
  setStrategyActiveForUser,
  upsertStrategy
} from './db/strategyRepository.js';
import {
  cancelOrderForUser,
  findOrderById,
  listAllOrdersByUid,
  listOpenOrdersByUid,
  saveUserOrder,
  updateExistingOrderState
} from './db/orderRepository.js';
import {
  findTradeEventForUser,
  listTradeEventsByUid
} from './db/tradeEventRepository.js';
import {
  ALL_MCP_PERMISSIONS,
  createMcpTokenForUser,
  listMcpTokensByUid,
  revokeMcpTokenForUser,
  ValidationError
} from './db/mcpTokenRepository.js';
import { AmdTokenLabError } from './ai/amdTokenLabClient.js';
import {
  createStrategyDraftGenerator,
  type StrategyDraftGenerator
} from './ai/strategyDraft.js';
import { interpretPaperTradeWithAi, type PaperTradeConstraints } from './ai/paperTradeAgent.js';
import {
  applyPaperTradeToState,
  buildPaperPortfolioSummary,
  executePaperTradeForUser,
  executePaperTradeWithVersion,
  getOrCreatePaperPortfolio,
  PaperTradeValidationError,
  PortfolioConflictError,
  resetPaperPortfolioForUser,
  restorePaperPortfolioState
} from './db/paperPortfolioRepository.js';
import {
  consumePaperPreview,
  createPaperPreview,
  findPaperPreviewById,
  generateCorrelationId,
  generatePreviewId,
  PAPER_PREVIEW_TTL_MS,
  unconsumePaperPreview,
  type PaperPreviewRecord
} from './db/paperPreviewRepository.js';
import {
  claimOrLookupIdempotency,
  markIdempotencyCompleted,
  releaseIdempotencyClaim
} from './db/idempotencyRepository.js';
import {
  defaultMarketQuoteService,
  normalizeQuoteSymbol,
  QuoteUnavailableError,
  type MarketQuoteService
} from './marketQuoteService.js';
import {
  listFillsByUid,
  listFillsForOrderOrCorrelation,
  saveOrderFills,
  type OrderFillRecord
} from './db/fillRepository.js';
import {
  consumeOrderbookPreview,
  createOrderbookPreview,
  findOrderbookPreviewById,
  ORDERBOOK_PREVIEW_TTL_MS,
  unconsumeOrderbookPreview,
  type OrderbookPreviewRecord
} from './db/orderbookPreviewRepository.js';
import {
  appendAuditEvent,
  assertAuditTrailOwnership,
  buildAuditTrailResponse,
  buildMergedAuditEvents,
  extractLegacyPaperTrades,
  filterAndPaginateAuditEvents,
  findAuditEventsByLookupId,
  listAuditEventsByUid,
  parseAuditTimestampFilter,
  type AppendAuditEventInput,
  type AuditActorType
} from './db/auditRepository.js';
import type { AgentConfig } from '../../shared/types/agentConfig.js';

export interface AgentRunnerAppDeps {
  matchingEngine: MatchingEngine;
  priceFeed: PriceFeedService;
  contractClient: ContractClient;
  ruleEngine: RuleEngine;
  eventListener: EventListenerService;
  auth?: AuthMiddlewareDeps;
  aiDraftGenerator?: StrategyDraftGenerator;
  marketQuoteService?: MarketQuoteService;
  previewTtlMs?: number;
  vaultOwnerUid?: string;
  allowSimulationEndpoints?: boolean;
  repositories?: {
    findUserProfileByUid?: typeof findUserProfileByUid;
    upsertUserProfile?: typeof upsertUserProfile;
    deleteStrategyForUser?: typeof deleteStrategyForUser;
    findLatestStrategyByUid?: typeof findLatestStrategyByUid;
    findStrategyByIdForUser?: typeof findStrategyByIdForUser;
    resolveStrategyByIdOrNameForUser?: typeof resolveStrategyByIdOrNameForUser;
    setStrategyActiveForUser?: typeof setStrategyActiveForUser;
    deactivateAllStrategiesForUser?: typeof deactivateAllStrategiesForUser;
    getDefaultConfigForUser?: typeof getDefaultConfigForUser;
    listStrategiesByUid?: typeof listStrategiesByUid;
    upsertStrategy?: typeof upsertStrategy;
    cancelOrderForUser?: typeof cancelOrderForUser;
    listOpenOrdersByUid?: typeof listOpenOrdersByUid;
    listAllOrdersByUid?: typeof listAllOrdersByUid;
    findOrderById?: typeof findOrderById;
    saveUserOrder?: typeof saveUserOrder;
    updateExistingOrderState?: typeof updateExistingOrderState;
    findTradeEventForUser?: typeof findTradeEventForUser;
    listTradeEventsByUid?: typeof listTradeEventsByUid;
    createMcpTokenForUser?: typeof createMcpTokenForUser;
    listMcpTokensByUid?: typeof listMcpTokensByUid;
    revokeMcpTokenForUser?: typeof revokeMcpTokenForUser;
    getOrCreatePaperPortfolio?: typeof getOrCreatePaperPortfolio;
    executePaperTradeForUser?: typeof executePaperTradeForUser;
    executePaperTradeWithVersion?: typeof executePaperTradeWithVersion;
    restorePaperPortfolioState?: typeof restorePaperPortfolioState;
    resetPaperPortfolioForUser?: typeof resetPaperPortfolioForUser;
    createPaperPreview?: typeof createPaperPreview;
    findPaperPreviewById?: typeof findPaperPreviewById;
    consumePaperPreview?: typeof consumePaperPreview;
    unconsumePaperPreview?: typeof unconsumePaperPreview;
    claimOrLookupIdempotency?: typeof claimOrLookupIdempotency;
    markIdempotencyCompleted?: typeof markIdempotencyCompleted;
    releaseIdempotencyClaim?: typeof releaseIdempotencyClaim;
    saveOrderFills?: typeof saveOrderFills;
    listFillsByUid?: typeof listFillsByUid;
    listFillsForOrderOrCorrelation?: typeof listFillsForOrderOrCorrelation;
    createOrderbookPreview?: typeof createOrderbookPreview;
    findOrderbookPreviewById?: typeof findOrderbookPreviewById;
    consumeOrderbookPreview?: typeof consumeOrderbookPreview;
    unconsumeOrderbookPreview?: typeof unconsumeOrderbookPreview;
    appendAuditEvent?: typeof appendAuditEvent;
    listAuditEventsByUid?: typeof listAuditEventsByUid;
    findAuditEventsByLookupId?: typeof findAuditEventsByLookupId;
  };
}

export function handleRepositoryError(res: Response, err: unknown, fallbackMsg: string): void {
  if (err instanceof ForbiddenError) {
    res.status(403).json({ error: err.message });
    return;
  }
  if (err instanceof QuoteUnavailableError) {
    res.status(503).json({ error: err.message, code: err.code, symbol: err.symbol });
    return;
  }
  if (err instanceof PortfolioConflictError) {
    res.status(409).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof AmbiguousStrategyNameError) {
    res.status(409).json({ error: err.message, code: err.code, matches: err.matches });
    return;
  }
  if (err instanceof StorageUnavailableError) {
    res.status(503).json({ error: 'Database storage is temporarily unavailable. Please retry.' });
    return;
  }
  if (err instanceof VaultSignerNotConfiguredError) {
    res.status(503).json({ error: 'Vault signer is not configured on this server.' });
    return;
  }
  if (
    err instanceof ValidationError ||
    err instanceof PaperTradeValidationError ||
    err instanceof LocalBookValidationError
  ) {
    const code =
      err instanceof PaperTradeValidationError || err instanceof LocalBookValidationError
        ? err.code
        : undefined;
    res.status(400).json({ error: err.message, ...(code ? { code } : {}) });
    return;
  }
  console.error(`[agent-runner] ${fallbackMsg}:`, err);
  res.status(500).json({ error: fallbackMsg });
}

function resolveActor(req: Request): { actorType: AuditActorType; mcpTokenId: string | null } {
  if (req.auth?.authType === 'mcp_token') {
    return {
      actorType: 'MCP',
      mcpTokenId: req.auth.mcpTokenId ?? null
    };
  }
  return {
    actorType: 'WEB',
    mcpTokenId: null
  };
}

function validateNewStrategyBody(body: Record<string, unknown>, isMcpCaller: boolean): Partial<AgentConfig> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError('Request body must be a JSON object');
  }

  if (isMcpCaller) {
    if (
      body.executionMode === 'VAULT' ||
      (typeof body.vaultAddress === 'string' && body.vaultAddress.trim() !== '')
    ) {
      throw new ForbiddenError(
        'Forbidden: MCP tokens can only create or manage PAPER strategies (VAULT mode and vaultAddress are disallowed)'
      );
    }
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) {
    throw new ValidationError('Strategy name is required');
  }

  const rawPair = typeof body.assetPair === 'string' ? body.assetPair : (body.trigger as { asset?: string } | undefined)?.asset;
  const assetPair = normalizeQuoteSymbol(String(rawPair || 'ETH/USDC'));

  const action = body.action === 'SELL' ? 'SELL' : body.action === 'BUY' ? 'BUY' : null;
  if (!action) {
    throw new ValidationError('Strategy action must be BUY or SELL');
  }

  const trigger = body.trigger as { asset?: unknown; type?: unknown; targetPrice?: unknown } | undefined;
  if (!trigger || typeof trigger !== 'object') {
    throw new ValidationError('Strategy trigger is required');
  }
  const triggerType =
    trigger.type === 'PRICE_BELOW' || trigger.type === 'PRICE_ABOVE' ? trigger.type : null;
  if (!triggerType) {
    throw new ValidationError('trigger.type must be PRICE_BELOW or PRICE_ABOVE');
  }
  const targetPrice = Number(trigger.targetPrice);
  if (!Number.isFinite(targetPrice) || targetPrice <= 0) {
    throw new ValidationError('trigger.targetPrice must be a positive number');
  }

  const tradeAmount = Number(body.tradeAmount);
  if (!Number.isFinite(tradeAmount) || tradeAmount <= 0) {
    throw new ValidationError('tradeAmount must be a positive number');
  }

  const spendingCap = body.spendingCap as
    | { maxTotalSpend?: unknown; maxPerTradeSpend?: unknown; currentTotalSpend?: unknown }
    | undefined;
  if (!spendingCap || typeof spendingCap !== 'object') {
    throw new ValidationError('spendingCap is required');
  }
  const maxPerTradeSpend = Number(spendingCap.maxPerTradeSpend);
  const maxTotalSpend = Number(spendingCap.maxTotalSpend);
  if (!Number.isFinite(maxPerTradeSpend) || maxPerTradeSpend <= 0) {
    throw new ValidationError('spendingCap.maxPerTradeSpend must be a positive number');
  }
  if (!Number.isFinite(maxTotalSpend) || maxTotalSpend <= 0) {
    throw new ValidationError('spendingCap.maxTotalSpend must be a positive number');
  }
  if (tradeAmount > maxPerTradeSpend || maxPerTradeSpend > maxTotalSpend) {
    throw new ValidationError('Must satisfy tradeAmount <= maxPerTradeSpend <= maxTotalSpend');
  }

  const approvalThreshold = body.approvalThreshold as { thresholdAmount?: unknown } | undefined;
  if (!approvalThreshold || typeof approvalThreshold !== 'object') {
    throw new ValidationError('approvalThreshold is required');
  }
  const thresholdAmount = Number(approvalThreshold.thresholdAmount);
  if (!Number.isFinite(thresholdAmount) || thresholdAmount < 0) {
    throw new ValidationError('approvalThreshold.thresholdAmount must be a non-negative number');
  }

  const executionMode: 'PAPER' | 'VAULT' = isMcpCaller
    ? 'PAPER'
    : body.executionMode === 'VAULT'
      ? 'VAULT'
      : 'PAPER';
  const vaultAddress =
    executionMode === 'PAPER'
      ? ''
      : typeof body.vaultAddress === 'string'
        ? body.vaultAddress.trim()
        : '';
  if (executionMode === 'VAULT' && (!vaultAddress || !isAddress(vaultAddress))) {
    throw new ValidationError('vaultAddress must be a valid EVM address when executionMode is VAULT');
  }

  return {
    ...(typeof body.id === 'string' && body.id.trim() ? { id: body.id.trim() } : {}),
    name: name.slice(0, 80),
    assetPair,
    action,
    trigger: {
      asset: assetPair,
      type: triggerType,
      targetPrice
    },
    tradeAmount,
    spendingCap: {
      maxTotalSpend,
      maxPerTradeSpend,
      currentTotalSpend: Number(spendingCap.currentTotalSpend) || 0
    },
    approvalThreshold: {
      thresholdAmount
    },
    active: body.active === true,
    executionMode,
    vaultAddress
  };
}

function singleParam(val: string | string[] | undefined): string {
  return Array.isArray(val) ? (val[0] || '') : (val || '');
}

export function createAgentRunnerApp(deps: AgentRunnerAppDeps): Express {
  const { matchingEngine, priceFeed, contractClient, ruleEngine, eventListener } = deps;
  const authDeps = deps.auth ?? {};
  const quoteService = deps.marketQuoteService ?? defaultMarketQuoteService;
  const previewTtlMs = deps.previewTtlMs ?? PAPER_PREVIEW_TTL_MS;
  const orderbookPreviewTtlMs = deps.previewTtlMs ?? ORDERBOOK_PREVIEW_TTL_MS;

  const hasCustomAuditAppender = Boolean(deps.repositories?.appendAuditEvent);

  const resolveStrategyFn: typeof resolveStrategyByIdOrNameForUser =
    deps.repositories?.resolveStrategyByIdOrNameForUser ??
    (async (uid: string, idOrName: string) => {
      if (deps.repositories?.findStrategyByIdForUser || deps.repositories?.listStrategiesByUid) {
        const byId = deps.repositories?.findStrategyByIdForUser
          ? await deps.repositories.findStrategyByIdForUser(uid, idOrName)
          : null;
        if (byId) return byId;
        const all = deps.repositories?.listStrategiesByUid
          ? await deps.repositories.listStrategiesByUid(uid)
          : [];
        const byName = all.filter((s) => s.name === idOrName);
        if (byName.length === 0) return null;
        if (byName.length > 1) {
          throw new AmbiguousStrategyNameError(
            idOrName,
            byName.map((s) => ({ id: s.id, name: s.name }))
          );
        }
        return byName[0];
      }
      return resolveStrategyByIdOrNameForUser(uid, idOrName);
    });

  const repos = {
    findUserProfileByUid: deps.repositories?.findUserProfileByUid ?? findUserProfileByUid,
    upsertUserProfile: deps.repositories?.upsertUserProfile ?? upsertUserProfile,
    deleteStrategyForUser: deps.repositories?.deleteStrategyForUser ?? deleteStrategyForUser,
    findLatestStrategyByUid: deps.repositories?.findLatestStrategyByUid ?? findLatestStrategyByUid,
    findStrategyByIdForUser: deps.repositories?.findStrategyByIdForUser ?? findStrategyByIdForUser,
    resolveStrategyByIdOrNameForUser: resolveStrategyFn,
    setStrategyActiveForUser:
      deps.repositories?.setStrategyActiveForUser ??
      (async (
        uid: string,
        idOrName: string,
        active: boolean,
        options: { requirePaper?: boolean } = {}
      ) => {
        if (deps.repositories?.upsertStrategy && (deps.repositories?.findStrategyByIdForUser || deps.repositories?.listStrategiesByUid)) {
          const resolved = await resolveStrategyFn(uid, idOrName);
          if (!resolved) return null;
          if (options.requirePaper && (resolved.executionMode === 'VAULT' || Boolean(resolved.vaultAddress))) {
            throw new ForbiddenError('Forbidden: MCP tokens can only pause or resume PAPER strategies');
          }
          return deps.repositories.upsertStrategy(uid, { ...resolved, active });
        }
        return setStrategyActiveForUser(uid, idOrName, active, options);
      }),
    deactivateAllStrategiesForUser:
      deps.repositories?.deactivateAllStrategiesForUser ??
      (async (uid: string) => {
        if (deps.repositories?.listStrategiesByUid && deps.repositories?.upsertStrategy) {
          const all = await deps.repositories.listStrategiesByUid(uid);
          const updated = [];
          for (const s of all) {
            if (s.active) {
              updated.push(await deps.repositories.upsertStrategy(uid, { ...s, active: false }));
            } else {
              updated.push(s);
            }
          }
          return updated;
        }
        return deactivateAllStrategiesForUser(uid);
      }),
    getDefaultConfigForUser: deps.repositories?.getDefaultConfigForUser ?? getDefaultConfigForUser,
    listStrategiesByUid: deps.repositories?.listStrategiesByUid ?? listStrategiesByUid,
    upsertStrategy: deps.repositories?.upsertStrategy ?? upsertStrategy,
    cancelOrderForUser: deps.repositories?.cancelOrderForUser ?? cancelOrderForUser,
    listOpenOrdersByUid: deps.repositories?.listOpenOrdersByUid ?? listOpenOrdersByUid,
    listAllOrdersByUid:
      deps.repositories?.listAllOrdersByUid ??
      (deps.repositories?.listOpenOrdersByUid
        ? deps.repositories.listOpenOrdersByUid
        : listAllOrdersByUid),
    findOrderById: deps.repositories?.findOrderById ?? findOrderById,
    saveUserOrder: deps.repositories?.saveUserOrder ?? saveUserOrder,
    updateExistingOrderState:
      deps.repositories?.updateExistingOrderState ?? updateExistingOrderState,
    findTradeEventForUser: deps.repositories?.findTradeEventForUser ?? findTradeEventForUser,
    listTradeEventsByUid: deps.repositories?.listTradeEventsByUid ?? listTradeEventsByUid,
    createMcpTokenForUser: deps.repositories?.createMcpTokenForUser ?? createMcpTokenForUser,
    listMcpTokensByUid: deps.repositories?.listMcpTokensByUid ?? listMcpTokensByUid,
    revokeMcpTokenForUser: deps.repositories?.revokeMcpTokenForUser ?? revokeMcpTokenForUser,
    getOrCreatePaperPortfolio:
      deps.repositories?.getOrCreatePaperPortfolio ?? getOrCreatePaperPortfolio,
    executePaperTradeForUser:
      deps.repositories?.executePaperTradeForUser ?? executePaperTradeForUser,
    executePaperTradeWithVersion:
      deps.repositories?.executePaperTradeWithVersion ?? executePaperTradeWithVersion,
    restorePaperPortfolioState:
      deps.repositories?.restorePaperPortfolioState ?? restorePaperPortfolioState,
    resetPaperPortfolioForUser:
      deps.repositories?.resetPaperPortfolioForUser ?? resetPaperPortfolioForUser,
    createPaperPreview: deps.repositories?.createPaperPreview ?? createPaperPreview,
    findPaperPreviewById: deps.repositories?.findPaperPreviewById ?? findPaperPreviewById,
    consumePaperPreview: deps.repositories?.consumePaperPreview ?? consumePaperPreview,
    unconsumePaperPreview: deps.repositories?.unconsumePaperPreview ?? unconsumePaperPreview,
    claimOrLookupIdempotency:
      deps.repositories?.claimOrLookupIdempotency ?? claimOrLookupIdempotency,
    markIdempotencyCompleted:
      deps.repositories?.markIdempotencyCompleted ?? markIdempotencyCompleted,
    releaseIdempotencyClaim:
      deps.repositories?.releaseIdempotencyClaim ?? releaseIdempotencyClaim,
    saveOrderFills: deps.repositories?.saveOrderFills ?? saveOrderFills,
    listFillsByUid: deps.repositories?.listFillsByUid ?? listFillsByUid,
    listFillsForOrderOrCorrelation:
      deps.repositories?.listFillsForOrderOrCorrelation ?? listFillsForOrderOrCorrelation,
    createOrderbookPreview: deps.repositories?.createOrderbookPreview ?? createOrderbookPreview,
    findOrderbookPreviewById:
      deps.repositories?.findOrderbookPreviewById ?? findOrderbookPreviewById,
    consumeOrderbookPreview:
      deps.repositories?.consumeOrderbookPreview ?? consumeOrderbookPreview,
    unconsumeOrderbookPreview:
      deps.repositories?.unconsumeOrderbookPreview ?? unconsumeOrderbookPreview,
    appendAuditEvent: deps.repositories?.appendAuditEvent ?? appendAuditEvent,
    listAuditEventsByUid: deps.repositories?.listAuditEventsByUid ?? listAuditEventsByUid,
    findAuditEventsByLookupId:
      deps.repositories?.findAuditEventsByLookupId ?? findAuditEventsByLookupId
  };

  async function tryAppendBestEffortAudit(input: AppendAuditEventInput): Promise<void> {
    if (!hasCustomAuditAppender && !isMongoConfigured()) {
      return;
    }
    try {
      await repos.appendAuditEvent(input);
    } catch (err) {
      console.warn('[audit] failed to append audit event:', (err as Error).message);
    }
  }

  async function buildAndPersistPaperPreview(params: {
    uid: string;
    symbol: string;
    side: 'BUY' | 'SELL';
    quantity: number;
    correlationId: string;
    actorType: AuditActorType;
    mcpTokenId: string | null;
    /** Override TTL in ms (defaults to previewTtlMs). Use for regenerated previews. */
    ttlMsOverride?: number;
  }): Promise<{
    record: PaperPreviewRecord;
    payload: Record<string, unknown>;
  }> {
    const quote = await quoteService.getQuote(params.symbol);
    const portfolioBefore = await repos.getOrCreatePaperPortfolio(params.uid);
    const { nextState, trade } = applyPaperTradeToState(portfolioBefore, {
      symbol: quote.symbol,
      side: params.side,
      orderType: 'MARKET',
      quantity: params.quantity,
      price: quote.price,
      source: params.actorType === 'MCP' ? 'MCP' : 'MANUAL'
    });

    const now = Date.now();
    const previewId = generatePreviewId('pprv');
    const posBefore = portfolioBefore.positions[quote.symbol] ?? null;
    const posAfter = nextState.positions[quote.symbol] ?? null;

    const record: PaperPreviewRecord = {
      previewId,
      firebaseUid: params.uid,
      mode: 'PAPER',
      symbol: quote.symbol,
      side: params.side,
      orderType: 'MARKET',
      quantity: trade.quantity,
      price: quote.price,
      priceSource: quote.priceSource,
      quoteTimestamp: quote.timestamp,
      portfolioVersionBefore: portfolioBefore.version,
      portfolioUpdatedAt: portfolioBefore.updatedAt,
      cashBalanceBeforeUsd: portfolioBefore.cashBalanceUsd,
      positionQtyBefore: posBefore?.quantity ?? 0,
      correlationId: params.correlationId,
      createdAt: now,
      expiresAt: now + (params.ttlMsOverride ?? previewTtlMs),
      consumedAt: null
    };

    await repos.createPaperPreview(record);

    await repos.appendAuditEvent({
      firebaseUid: params.uid,
      correlationId: params.correlationId,
      actorType: params.actorType,
      mcpTokenId: params.mcpTokenId,
      mode: 'PAPER',
      eventType: 'PREVIEW',
      status: 'PREVIEW',
      outcome: 'PREVIEWED',
      symbol: quote.symbol,
      side: params.side,
      quantity: trade.quantity,
      price: quote.price,
      priceSource: quote.priceSource,
      previewId,
      cashBeforeUsd: portfolioBefore.cashBalanceUsd,
      cashAfterUsd: nextState.cashBalanceUsd,
      positionBefore: posBefore
        ? { quantity: posBefore.quantity, avgEntryPrice: posBefore.avgEntryPrice }
        : null,
      positionAfter: posAfter
        ? { quantity: posAfter.quantity, avgEntryPrice: posAfter.avgEntryPrice }
        : null,
      verification: {
        verified: true,
        source: quote.priceSource,
        details: 'Server-side live quote preview; zero portfolio mutation'
      },
      timestamp: now
    });

    const payload = {
      previewId,
      correlationId: params.correlationId,
      mode: 'PAPER' as const,
      symbol: quote.symbol,
      side: params.side,
      orderType: 'MARKET' as const,
      quantity: trade.quantity,
      price: quote.price,
      priceSource: quote.priceSource,
      quoteTimestamp: quote.timestamp,
      estimatedNotionalUsd: trade.notionalUsd,
      cashBeforeUsd: portfolioBefore.cashBalanceUsd,
      cashAfterUsd: nextState.cashBalanceUsd,
      positionBefore: posBefore,
      positionAfter: posAfter,
      portfolioVersionBefore: portfolioBefore.version,
      portfolioUpdatedAt: portfolioBefore.updatedAt,
      expiresAt: record.expiresAt,
      expiresInMs: params.ttlMsOverride ?? previewTtlMs
    };

    return { record, payload };
  }

  async function buildAndPersistOrderbookPreview(params: {
    uid: string;
    symbol: string;
    side: 'BUY' | 'SELL';
    type: 'LIMIT' | 'MARKET';
    price?: number;
    quantity: number;
    correlationId: string;
    actorType: AuditActorType;
    mcpTokenId: string | null;
    ttlMsOverride?: number;
  }): Promise<{
    record: OrderbookPreviewRecord;
    payload: Record<string, unknown>;
  }> {
    const estimation = matchingEngine.previewOrder({
      symbol: params.symbol,
      side: params.side,
      type: params.type,
      price: params.price,
      quantity: params.quantity
    });

    const now = Date.now();
    const previewId = generatePreviewId('obprv');
    const record: OrderbookPreviewRecord = {
      previewId,
      firebaseUid: params.uid,
      mode: 'LOCAL_BOOK',
      symbol: 'ETH/USDC',
      side: estimation.side,
      type: estimation.type,
      price: estimation.price,
      quantity: estimation.quantity,
      estimatedFilledQuantity: estimation.estimatedFilledQuantity,
      estimatedRestingQuantity: estimation.estimatedRestingQuantity,
      estimatedCancelledRemainder: estimation.estimatedCancelledRemainder,
      estimatedAvgFillPrice: estimation.estimatedAvgFillPrice,
      estimatedNotionalUsd: estimation.estimatedNotionalUsd,
      bookLastPrice: estimation.bookLastPrice,
      correlationId: params.correlationId,
      createdAt: now,
      expiresAt: now + (params.ttlMsOverride ?? orderbookPreviewTtlMs),
      consumedAt: null
    };

    await repos.createOrderbookPreview(record);

    await repos.appendAuditEvent({
      firebaseUid: params.uid,
      correlationId: params.correlationId,
      actorType: params.actorType,
      mcpTokenId: params.mcpTokenId,
      mode: 'LOCAL_BOOK',
      eventType: 'PREVIEW',
      status: 'PREVIEW',
      outcome: 'PREVIEWED',
      symbol: 'ETH/USDC',
      side: estimation.side,
      quantity: estimation.quantity,
      price: estimation.price,
      priceSource: 'local_book',
      previewId,
      verification: {
        verified: true,
        source: 'MatchingEngine',
        details: 'Local order book dry-run preview; zero book mutation'
      },
      timestamp: now
    });

    const payload = {
      previewId,
      correlationId: params.correlationId,
      mode: 'LOCAL_BOOK' as const,
      ...estimation,
      expiresAt: record.expiresAt,
      expiresInMs: params.ttlMsOverride ?? orderbookPreviewTtlMs
    };

    return { record, payload };
  }

  const requireFirebaseAuth = createRequireFirebaseAuth(authDeps);
  const requireStrategiesReadAuth = createRequireFirebaseOrMcpAuth('read:strategies', authDeps);
  const requireStrategiesWriteAuth = createRequireFirebaseOrMcpAuth('write:strategies', authDeps);
  const requireStrategyDraftAuth = createRequireFirebaseOrMcpAnyAuth(
    ['read:strategies', 'write:strategies'],
    authDeps
  );
  const requireOrdersReadAuth = createRequireFirebaseOrMcpAuth('read:orders', authDeps);
  const requireOrdersWriteAuth = createRequireFirebaseOrMcpAuth('write:orders', authDeps);
  const requireOrderbookDepthAuth = createRequireFirebaseOrMcpAnyAuth(
    ['read:market', 'read:orders'],
    authDeps
  );
  const requireMarketReadAuth = createRequireFirebaseOrMcpAuth('read:market', authDeps);
  const requirePortfolioReadAuth = createRequireFirebaseOrMcpAuth('read:portfolio', authDeps);
  const requirePaperWriteAuth = createRequireFirebaseOrMcpAuth('write:paper', authDeps);
  const requireAuditReadAuth = createRequireFirebaseOrMcpAuth('read:audit', authDeps);

  const aiDraftGenerator = deps.aiDraftGenerator ?? createStrategyDraftGenerator();
  const simulationEndpointsEnabled =
    deps.allowSimulationEndpoints ?? process.env.ENABLE_SIMULATION_ENDPOINTS === 'true';

  const resolveConfiguredVaultOwnerUid = (): string =>
    (deps.vaultOwnerUid ?? process.env.VAULT_OWNER_UID ?? '').trim();

  const isAuthorizedVaultOperator = (uid: string): boolean => {
    const configuredOwnerUid = resolveConfiguredVaultOwnerUid();
    return Boolean(configuredOwnerUid && uid === configuredOwnerUid);
  };

  class CorsOriginError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'CorsOriginError';
    }
  }

  const haltedUsers = new Set<string>();

  function assertTradingNotHalted(uid: string, res: Response): boolean {
    if (haltedUsers.has(uid)) {
      res.status(423).json({
        error: 'Emergency Kill Switch is ON: all trading is halted. Toggle Kill Switch OFF to resume.',
        code: 'KILL_SWITCH_ACTIVE'
      });
      return false;
    }
    return true;
  }

  function escapeCsvCell(value: unknown): string {
    const raw = String(value ?? '');
    if (/[",\r\n]/.test(raw)) {
      return `"${raw.replace(/"/g, '""')}"`;
    }
    return raw;
  }

  /**
   * Cancels matching active strategies, resting limit orders, open paper positions,
   * and pending approvals either for a specific symbol ('SOL/USDC') or 'ALL'.
   */
  async function cancelUserTradesAndPositions(params: {
    uid: string;
    targetSymbol: string | 'ALL';
    clientMarketPrices?: Record<string, number>;
    reasonPrefix: string;
    actorType?: AuditActorType;
    correlationId: string;
  }) {
    const { uid, targetSymbol, clientMarketPrices = {}, reasonPrefix, actorType = 'WEB', correlationId } = params;
    const isAll = targetSymbol === 'ALL';
    const normalizedTarget = isAll ? 'ALL' : targetSymbol.trim().toUpperCase().replace('_', '/');

    // 1. Deactivate matching AI/Rule strategies
    let deactivatedStrategies: AgentConfig[] = [];
    if (isAll) {
      deactivatedStrategies = await repos.deactivateAllStrategiesForUser(uid);
      ruleEngine.deactivateAllForUser(uid);
    } else {
      const userStrategies = await repos.listStrategiesByUid(uid).catch(() => []);
      for (const s of userStrategies) {
        const sPair = (s.assetPair || s.trigger?.asset || 'ETH/USDC').toUpperCase().replace('_', '/');
        if (sPair === normalizedTarget && s.active) {
          const paused = await repos.setStrategyActiveForUser(uid, s.id, false).catch(() => null);
          if (paused) {
            ruleEngine.setUserConfig(uid, paused);
            deactivatedStrategies.push(paused);
          } else {
            const localCopy = { ...s, active: false };
            ruleEngine.setUserConfig(uid, localCopy);
            deactivatedStrategies.push(localCopy);
          }
        }
      }
    }
    for (const s of deactivatedStrategies) {
      eventListener.broadcastToUser(uid, 'CONFIG_UPDATED', s);
    }

    // 2. Cancel matching resting limit orders across MatchingEngine + MongoDB
    const cancelledIds = new Set<string>();
    const engineOpen = matchingEngine.getOpenOrders(uid);
    for (const ord of engineOpen) {
      const ordSym = (ord.symbol || 'ETH/USDC').toUpperCase().replace('_', '/');
      if (isAll || ordSym === normalizedTarget) {
        if (matchingEngine.cancelOrderForUser(ord.id, uid) === 'CANCELLED') {
          cancelledIds.add(ord.id);
          const updatedOrd = matchingEngine.getOrderById(ord.id);
          if (updatedOrd) {
            await repos.updateExistingOrderState({ ...updatedOrd, finalizedReason: 'CANCELLED_BY_USER' }).catch(() => {});
          }
          await repos.cancelOrderForUser(uid, ord.id).catch(() => {});
        }
      }
    }

    const dbOpenOrders = await repos.listOpenOrdersByUid(uid).catch(() => []);
    for (const dbOrd of dbOpenOrders) {
      const ordSym = (dbOrd.symbol || 'ETH/USDC').toUpperCase().replace('_', '/');
      if (isAll || ordSym === normalizedTarget) {
        const dbRes = await repos.cancelOrderForUser(uid, dbOrd.id).catch(() => 'NOT_FOUND');
        const engRes = matchingEngine.cancelOrderForUser(dbOrd.id, uid);
        if (dbRes === 'CANCELLED' || engRes === 'CANCELLED') {
          cancelledIds.add(dbOrd.id);
        }
      }
    }

    // 3. Flatten matching open paper positions (AI Agent + Manual Spot)
    let closedPositionsCount = 0;
    let latestPortfolio = await repos.getOrCreatePaperPortfolio(uid).catch(() => null);
    const closedTrades: Array<{
      id: string;
      symbol: string;
      side: 'BUY' | 'SELL';
      quantity: number;
      price: number;
      realizedPnlUsd: number;
    }> = [];

    const matchingPositions = latestPortfolio
      ? Object.values(latestPortfolio.positions || {}).filter((p) => {
          if (Math.abs(p.quantity) < 1e-8) return false;
          if (isAll) return true;
          return p.symbol.toUpperCase().replace('_', '/') === normalizedTarget;
        })
      : [];

    if (matchingPositions.length > 0 && latestPortfolio) {
      const openSymbols = matchingPositions.map((p) => p.symbol);
      const liveQuoteResult = await quoteService
        .getQuotes(openSymbols)
        .catch(() => ({ quotes: {} as Record<string, { price: number }> }));

      for (const pos of matchingPositions) {
        const liveQ = liveQuoteResult.quotes[pos.symbol]?.price;
        const fallbackQ =
          pos.symbol === 'ETH/USDC' && priceFeed.getCurrentPrice() > 0
            ? priceFeed.getCurrentPrice()
            : pos.avgEntryPrice;
        const closePrice =
          liveQ && liveQ > 0 ? liveQ : fallbackQ > 0 ? fallbackQ : pos.avgEntryPrice;
        const closeSide: 'BUY' | 'SELL' = pos.quantity > 0 ? 'SELL' : 'BUY';

        try {
          const closedRes = await repos.executePaperTradeForUser(uid, {
            symbol: pos.symbol,
            side: closeSide,
            orderType: 'MARKET',
            quantity: Math.abs(pos.quantity),
            price: closePrice,
            source: actorType === 'AI_AGENT' ? 'AI_AGENT' : 'MANUAL',
            reasoning: `${reasonPrefix}: closed ${pos.quantity > 0 ? 'LONG' : 'SHORT'} ${pos.symbol} @ $${closePrice}`,
            correlationId
          });
          latestPortfolio = closedRes.portfolio;
          closedPositionsCount++;
          closedTrades.push({
            id: closedRes.trade.id,
            symbol: closedRes.trade.symbol,
            side: closedRes.trade.side,
            quantity: closedRes.trade.quantity,
            price: closedRes.trade.price,
            realizedPnlUsd: closedRes.trade.realizedPnlUsd
          });

          await eventListener.pushEventForUser(uid, {
            tradeId: closedRes.trade.id,
            timestamp: closedRes.trade.timestamp,
            status: 'EXECUTED',
            asset: closedRes.trade.symbol,
            action: closedRes.trade.side,
            amount: closedRes.trade.quantity,
            price: closedRes.trade.price,
            reason: closedRes.trade.reasoning,
            mode: 'PAPER',
            correlationId
          });

          await tryAppendBestEffortAudit({
            firebaseUid: uid,
            correlationId,
            actorType,
            mode: 'PAPER',
            eventType: isAll ? 'KILL_SWITCH_FLATTEN' : 'TRADE_CANCELLED',
            status: 'EXECUTED',
            outcome: 'CANCELLED',
            symbol: closedRes.trade.symbol,
            side: closedRes.trade.side,
            quantity: closedRes.trade.quantity,
            price: closedRes.trade.price,
            tradeId: closedRes.trade.id,
            reason: closedRes.trade.reasoning
          });
        } catch (closeErr) {
          console.warn(
            `[cancel] failed to flatten paper position ${pos.symbol}:`,
            (closeErr as Error).message
          );
        }
      }

      if (closedPositionsCount > 0 && latestPortfolio) {
        eventListener.broadcastToUser(uid, 'PAPER_PORTFOLIO_UPDATED', latestPortfolio);
      }
    }

    // 4. Reject matching PENDING_APPROVAL trade requests
    let rejectedPendingCount = 0;
    const existingEvents = await repos.listTradeEventsByUid(uid, 50).catch(() => []);
    for (const ev of existingEvents) {
      const evPair = (ev.asset || '').toUpperCase().replace('_', '/');
      if (ev.status === 'PENDING_APPROVAL' && (isAll || evPair === normalizedTarget)) {
        await eventListener
          .pushEventForUser(uid, {
            ...ev,
            timestamp: Date.now(),
            status: 'REJECTED',
            reason: `${reasonPrefix}: pending trade cancelled`,
            correlationId
          })
          .catch(() => {});
        rejectedPendingCount++;
      }
    }

    return {
      deactivatedStrategies,
      deactivatedCount: deactivatedStrategies.length,
      cancelledOrdersCount: cancelledIds.size,
      closedPositionsCount,
      rejectedPendingCount,
      portfolio: latestPortfolio,
      closedTrades
    };
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: false,
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'no-referrer' },
      crossOriginResourcePolicy: { policy: 'cross-origin' }
    })
  );
  app.use(
    cors({
      origin(origin, callback) {
        if (isOriginAllowed(origin, true)) {
          callback(null, true);
          return;
        }
        callback(new CorsOriginError('Origin not allowed by CORS policy'));
      },
      credentials: false
    })
  );
  app.use(express.json({ limit: '100kb' }));

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests, please slow down.' }
  });
  const sensitiveActionLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Rate limit exceeded for sensitive operation.' }
  });
  app.use('/api', apiLimiter);
  app.use(['/api/ai', '/api/mcp/tokens', '/api/trade', '/api/kill-switch'], sensitiveActionLimiter);

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Public health check only
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Lightweight token verification endpoint for Next.js Route Handlers
  app.get('/api/auth/verify', requireFirebaseAuth, (req, res) => {
    res.json({ ok: true, uid: req.auth!.uid });
  });

  // Verify Firebase ID token and upsert user profile in MongoDB Atlas
  app.post('/api/auth/session', requireFirebaseAuth, async (req, res) => {
    try {
      const user = await repos.upsertUserProfile(req.auth!);
      const strategies = await repos.listStrategiesByUid(req.auth!.uid);
      for (const s of strategies) {
        ruleEngine.setUserConfig(req.auth!.uid, s);
      }
      res.json({ user });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to save user session');
    }
  });

  // --- Scoped MCP Connection Token Management (strictly Firebase-only) ---
  app.get('/api/mcp/tokens', requireFirebaseAuth, async (req, res) => {
    try {
      const tokens = await repos.listMcpTokensByUid(req.auth!.uid);
      res.json({ tokens });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to load MCP connection tokens');
    }
  });

  app.post('/api/mcp/tokens', requireFirebaseAuth, async (req, res) => {
    try {
      const requestedPerms = req.body?.permissions;
      if (requestedPerms !== undefined) {
        const validRequested =
          Array.isArray(requestedPerms) &&
          requestedPerms.length > 0 &&
          requestedPerms.every((p) => (ALL_MCP_PERMISSIONS as readonly string[]).includes(p));
        if (!validRequested) {
          res.status(400).json({
            error: `permissions must be a non-empty array of valid MCP permissions: ${ALL_MCP_PERMISSIONS.join(', ')}`
          });
          return;
        }
      }

      const created = await repos.createMcpTokenForUser(req.auth!.uid, {
        label: req.body?.label,
        ttlDays: req.body?.ttlDays,
        ...(requestedPerms !== undefined ? { permissions: requestedPerms } : {})
      });

      res.status(201).json({
        token: created.token,
        tokenMeta: created.metadata
      });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to generate MCP connection token');
    }
  });

  app.delete('/api/mcp/tokens/:id', requireFirebaseAuth, async (req, res) => {
    try {
      const revoked = await repos.revokeMcpTokenForUser(req.auth!.uid, singleParam(req.params.id));
      if (!revoked) {
        res.status(404).json({ error: 'MCP connection token not found' });
        return;
      }
      res.json({ success: true, tokenMeta: revoked });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to revoke MCP connection token');
    }
  });

  // Return authenticated user's profile stored in MongoDB Atlas
  app.get('/api/me', requireFirebaseAuth, async (req, res) => {
    try {
      const user = await repos.findUserProfileByUid(req.auth!.uid);
      if (!user) {
        res.status(404).json({ error: 'User profile not found' });
        return;
      }
      res.json({ user });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to fetch user profile');
    }
  });

  // User status & active strategy loaded from MongoDB Atlas
  app.get('/api/status', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const savedList = await repos.listStrategiesByUid(uid);
      for (const s of savedList) {
        ruleEngine.setUserConfig(uid, s);
      }
      const saved = savedList[0] ?? null;
      const config = saved || ruleEngine.getUserConfig(uid) || repos.getDefaultConfigForUser(uid);
      const userVaultAddr =
        config.executionMode === 'VAULT' && config.vaultAddress ? config.vaultAddress : undefined;
      const vaultState = await contractClient.getVaultState(userVaultAddr);

      res.json({
        status: 'online',
        currentPrice: priceFeed.getCurrentPrice(),
        config,
        vault: vaultState,
        vaultAddress: userVaultAddr ?? contractClient.vaultAddress,
        killSwitchActive: haltedUsers.has(uid)
      });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to load status');
    }
  });

  // --- Multi-strategy Management (Firebase + scoped MCP tokens) ---
  app.get('/api/strategies', requireStrategiesReadAuth, async (req, res) => {
    try {
      const strategies = await repos.listStrategiesByUid(req.auth!.uid);
      res.json({ strategies });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to load strategies');
    }
  });

  app.get('/api/strategies/:id', requireStrategiesReadAuth, async (req, res) => {
    try {
      const strategy = await repos.resolveStrategyByIdOrNameForUser(req.auth!.uid, singleParam(req.params.id));
      if (!strategy) {
        res.status(404).json({ error: 'Strategy not found' });
        return;
      }
      res.json({ strategy });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to load strategy');
    }
  });

  app.post('/api/strategies', requireStrategiesWriteAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const isMcp = req.auth!.authType === 'mcp_token';
      const validated = validateNewStrategyBody(req.body || {}, isMcp);

      if (validated.executionMode === 'VAULT' && !isAuthorizedVaultOperator(uid)) {
        throw new ForbiddenError(
          'Forbidden: caller UID is not authorized to bind server-signed VAULT strategies (set VAULT_OWNER_UID)'
        );
      }

      if (isMcp && validated.id) {
        const existing = await repos.findStrategyByIdForUser(uid, validated.id);
        if (existing && (existing.executionMode === 'VAULT' || Boolean(existing.vaultAddress))) {
          throw new ForbiddenError('Forbidden: MCP tokens cannot overwrite VAULT strategies');
        }
      }

      const saved = await repos.upsertStrategy(uid, validated, {
        generateIdIfMissing: true,
        forcePaperMode: isMcp || validated.executionMode === 'PAPER'
      });

      ruleEngine.setUserConfig(uid, saved);
      if (saved.executionMode === 'VAULT' && saved.vaultAddress) {
        eventListener.watchVaultForUser(uid, saved.vaultAddress);
      }
      eventListener.broadcastToUser(uid, 'CONFIG_UPDATED', saved);

      const { actorType, mcpTokenId } = resolveActor(req);
      await tryAppendBestEffortAudit({
        firebaseUid: uid,
        correlationId: generateCorrelationId(),
        actorType,
        mcpTokenId,
        mode: saved.executionMode === 'VAULT' ? 'VAULT' : 'PAPER',
        eventType: 'STRATEGY_SAVE',
        status: saved.active ? 'ACTIVE' : 'PAUSED',
        outcome: 'CONFIGURED',
        symbol: saved.assetPair,
        side: saved.action,
        quantity: saved.tradeAmount,
        price: saved.trigger.targetPrice,
        strategyId: saved.id,
        reason: `Strategy "${saved.name}" saved (${saved.executionMode}, active=${saved.active})`
      });

      res.status(201).json({ success: true, strategy: saved });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to save strategy');
    }
  });

  app.post('/api/strategies/:id/pause', requireStrategiesWriteAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const isMcp = req.auth!.authType === 'mcp_token';
      const updated = await repos.setStrategyActiveForUser(uid, singleParam(req.params.id), false, {
        requirePaper: isMcp
      });
      if (!updated) {
        res.status(404).json({ error: 'Strategy not found' });
        return;
      }

      ruleEngine.setUserConfig(uid, updated);
      eventListener.broadcastToUser(uid, 'CONFIG_UPDATED', updated);

      const { actorType, mcpTokenId } = resolveActor(req);
      await tryAppendBestEffortAudit({
        firebaseUid: uid,
        correlationId: generateCorrelationId(),
        actorType,
        mcpTokenId,
        mode: updated.executionMode === 'VAULT' ? 'VAULT' : 'PAPER',
        eventType: 'STRATEGY_PAUSE',
        status: 'PAUSED',
        outcome: 'PAUSED',
        symbol: updated.assetPair,
        strategyId: updated.id,
        reason: `Strategy "${updated.name}" paused`
      });

      res.json({ success: true, strategy: updated });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to pause strategy');
    }
  });

  app.post('/api/strategies/:id/resume', requireStrategiesWriteAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const isMcp = req.auth!.authType === 'mcp_token';
      const updated = await repos.setStrategyActiveForUser(uid, singleParam(req.params.id), true, {
        requirePaper: isMcp
      });
      if (!updated) {
        res.status(404).json({ error: 'Strategy not found' });
        return;
      }

      ruleEngine.setUserConfig(uid, updated);
      eventListener.broadcastToUser(uid, 'CONFIG_UPDATED', updated);

      const { actorType, mcpTokenId } = resolveActor(req);
      await tryAppendBestEffortAudit({
        firebaseUid: uid,
        correlationId: generateCorrelationId(),
        actorType,
        mcpTokenId,
        mode: updated.executionMode === 'VAULT' ? 'VAULT' : 'PAPER',
        eventType: 'STRATEGY_RESUME',
        status: 'ACTIVE',
        outcome: 'RESUMED',
        symbol: updated.assetPair,
        strategyId: updated.id,
        reason: `Strategy "${updated.name}" resumed`
      });

      res.json({ success: true, strategy: updated });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to resume strategy');
    }
  });

  app.delete('/api/strategies/:id', requireStrategiesWriteAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const isMcp = req.auth!.authType === 'mcp_token';
      const resolved = await repos.resolveStrategyByIdOrNameForUser(uid, singleParam(req.params.id));
      if (!resolved) {
        res.status(404).json({ error: 'Strategy not found' });
        return;
      }
      if (isMcp && (resolved.executionMode === 'VAULT' || Boolean(resolved.vaultAddress))) {
        throw new ForbiddenError('Forbidden: MCP tokens can only delete PAPER strategies');
      }

      const deleted = await repos.deleteStrategyForUser(uid, resolved.id);
      if (!deleted) {
        res.status(404).json({ error: 'Strategy not found' });
        return;
      }
      ruleEngine.removeStrategy(uid, resolved.id);

      const { actorType, mcpTokenId } = resolveActor(req);
      await tryAppendBestEffortAudit({
        firebaseUid: uid,
        correlationId: generateCorrelationId(),
        actorType,
        mcpTokenId,
        mode: resolved.executionMode === 'VAULT' ? 'VAULT' : 'PAPER',
        eventType: 'STRATEGY_DELETE',
        status: 'DELETED',
        outcome: 'DELETED',
        symbol: resolved.assetPair,
        strategyId: resolved.id,
        reason: `Strategy "${resolved.name}" deleted`
      });

      res.json({ success: true, deletedId: resolved.id });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to delete strategy');
    }
  });

  // Legacy Web UI Rule Configuration endpoint (Firebase-only)
  app.post('/api/config', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const validated = validateNewStrategyBody(req.body || {}, false);
      if (validated.active !== false && !assertTradingNotHalted(uid, res)) {
        return;
      }
      if (validated.executionMode === 'VAULT' && !isAuthorizedVaultOperator(uid)) {
        throw new ForbiddenError(
          'Forbidden: caller UID is not authorized to bind server-signed VAULT strategies (set VAULT_OWNER_UID)'
        );
      }
      const saved = await repos.upsertStrategy(uid, validated, {
        forcePaperMode: validated.executionMode === 'PAPER'
      });
      ruleEngine.setUserConfig(uid, saved);
      if (saved.executionMode === 'VAULT' && saved.vaultAddress) {
        eventListener.watchVaultForUser(uid, saved.vaultAddress);
      }
      eventListener.broadcastToUser(uid, 'CONFIG_UPDATED', saved);
      await tryAppendBestEffortAudit({
        firebaseUid: uid,
        correlationId: generateCorrelationId(),
        actorType: 'WEB',
        mode: saved.executionMode === 'VAULT' ? 'VAULT' : 'PAPER',
        eventType: 'STRATEGY_SAVE',
        status: saved.active ? 'ACTIVE' : 'PAUSED',
        outcome: 'CONFIGURED',
        symbol: saved.assetPair,
        side: saved.action,
        quantity: saved.tradeAmount,
        price: saved.trigger.targetPrice,
        strategyId: saved.id
      });
      res.json({ success: true, config: saved });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to save strategy configuration');
    }
  });

  // Preview-only AI Strategy Draft via AMD Token Lab (never persists, activates, or trades)
  app.post('/api/ai/strategy-draft', requireStrategyDraftAuth, async (req, res) => {
    try {
      const result = await aiDraftGenerator(req.body);
      if (result.draft) {
        result.draft.active = false;
      }
      res.json(result);
    } catch (err) {
      if (err instanceof AmdTokenLabError) {
        if (err.code === 'RATE_LIMITED' && err.retryAfterSeconds !== undefined) {
          res.setHeader('Retry-After', String(err.retryAfterSeconds));
        }
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          ...(err.retryAfterSeconds !== undefined
            ? { retryAfterSeconds: err.retryAfterSeconds }
            : {})
        });
        return;
      }
      res.status(503).json({
        error: 'AI strategy draft service is temporarily unavailable.',
        code: 'PROVIDER_UNAVAILABLE'
      });
    }
  });

  // --- Live Server-Side Market Quote (Firebase OR MCP read:market) ---
  app.get('/api/market/quote', requireMarketReadAuth, async (req, res) => {
    try {
      const rawSymbol = typeof req.query.symbol === 'string' && req.query.symbol.trim()
        ? req.query.symbol
        : 'ETH/USDC';
      const quote = await quoteService.getQuote(rawSymbol);
      res.json(quote);
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to fetch live market quote');
    }
  });

  // --- Paper Trading Portfolio, Preview & Idempotent Execution ---
  app.get('/api/paper/portfolio', requirePortfolioReadAuth, async (req, res) => {
    try {
      const portfolio = await repos.getOrCreatePaperPortfolio(req.auth!.uid);
      const summary = await buildPaperPortfolioSummary(portfolio, quoteService);
      res.json({ portfolio, summary });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to load paper trading portfolio');
    }
  });

  app.get('/api/paper/trades.csv', requirePortfolioReadAuth, async (req, res) => {
    try {
      const portfolio = await repos.getOrCreatePaperPortfolio(req.auth!.uid);
      const header = [
        'Trade ID',
        'Timestamp (ISO)',
        'Symbol',
        'Asset',
        'Side',
        'Order Type',
        'Quantity',
        'Price (USD)',
        'Notional (USD)',
        'Realized PnL (USD)',
        'Source',
        'AI Model',
        'Reasoning'
      ].join(',');

      const rows = (portfolio.trades || []).map((tr) =>
        [
          escapeCsvCell(tr.id),
          escapeCsvCell(new Date(tr.timestamp).toISOString()),
          escapeCsvCell(tr.symbol),
          escapeCsvCell(tr.unit),
          escapeCsvCell(tr.side),
          escapeCsvCell(tr.orderType),
          escapeCsvCell(tr.quantity),
          escapeCsvCell(tr.price),
          escapeCsvCell(tr.notionalUsd),
          escapeCsvCell(tr.realizedPnlUsd),
          escapeCsvCell(tr.source),
          escapeCsvCell(tr.aiModel ?? ''),
          escapeCsvCell(tr.reasoning ?? '')
        ].join(',')
      );

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="atlas-paper-trades.csv"');
      res.send([header, ...rows].join('\n'));
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to export paper trades CSV');
    }
  });

  app.post('/api/paper/cancel', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const { symbol, marketPrices, reason } = req.body || {};
      const targetSymbol =
        typeof symbol === 'string' && symbol.trim() && symbol.trim().toUpperCase() !== 'ALL'
          ? symbol.trim().toUpperCase().replace('_', '/')
          : 'ALL';
      const correlationId = generateCorrelationId();
      const result = await cancelUserTradesAndPositions({
        uid,
        targetSymbol,
        clientMarketPrices:
          marketPrices && typeof marketPrices === 'object' ? (marketPrices as Record<string, number>) : {},
        reasonPrefix: typeof reason === 'string' && reason.trim() ? reason.trim() : 'Cancelled via agent options',
        actorType: 'WEB',
        correlationId
      });

      res.json({
        success: true,
        targetSymbol,
        ...result
      });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to cancel trades');
    }
  });

  app.post('/api/paper/preview', requirePortfolioReadAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const body = req.body || {};
      const orderTypeRaw = body.orderType !== undefined ? String(body.orderType).toUpperCase() : 'MARKET';
      if (orderTypeRaw === 'LIMIT') {
        res.status(400).json({
          error: 'LIMIT orders are not supported in paper mode; only MARKET orders are supported.',
          code: 'UNSUPPORTED_ORDER_TYPE'
        });
        return;
      }
      if (orderTypeRaw !== 'MARKET') {
        res.status(400).json({
          error: `Unsupported orderType: ${body.orderType}. Expected MARKET.`,
          code: 'UNSUPPORTED_ORDER_TYPE'
        });
        return;
      }

      if (!body.symbol || typeof body.symbol !== 'string') {
        res.status(400).json({ error: 'symbol is required' });
        return;
      }
      const normalizedSymbol = normalizeQuoteSymbol(body.symbol);
      const closePosition = body.closePosition === true;
      let resolvedSide: 'BUY' | 'SELL';
      let resolvedQty: number;

      if (closePosition) {
        const currentPortfolio = await repos.getOrCreatePaperPortfolio(uid);
        const pos = currentPortfolio.positions[normalizedSymbol];
        if (!pos || Math.abs(pos.quantity) < 1e-8) {
          res.status(404).json({ error: `No open position for ${normalizedSymbol}` });
          return;
        }
        const closeSide: 'BUY' | 'SELL' = pos.quantity > 0 ? 'SELL' : 'BUY';
        if (body.side !== undefined && body.side !== closeSide) {
          res.status(400).json({
            error: `closePosition requires side=${closeSide} to close existing ${pos.quantity > 0 ? 'LONG' : 'SHORT'} ${normalizedSymbol} position`
          });
          return;
        }
        resolvedSide = closeSide;
        if (body.quantity !== undefined) {
          const requestedQty = Number(body.quantity);
          if (!Number.isFinite(requestedQty) || requestedQty <= 0 || requestedQty > Math.abs(pos.quantity) + 1e-6) {
            res.status(400).json({
              error: `quantity must be > 0 and <= open position size (${Math.abs(pos.quantity)})`
            });
            return;
          }
          resolvedQty = requestedQty;
        } else {
          resolvedQty = Math.abs(pos.quantity);
        }
      } else {
        if (body.side !== 'BUY' && body.side !== 'SELL') {
          res.status(400).json({ error: 'side must be BUY or SELL' });
          return;
        }
        resolvedSide = body.side;
        resolvedQty = Number(body.quantity);
        if (!Number.isFinite(resolvedQty) || resolvedQty <= 0) {
          res.status(400).json({ error: 'quantity must be a positive number' });
          return;
        }
      }

      const { actorType, mcpTokenId } = resolveActor(req);
      const correlationId = generateCorrelationId();
      const { payload } = await buildAndPersistPaperPreview({
        uid,
        symbol: normalizedSymbol,
        side: resolvedSide,
        quantity: resolvedQty,
        correlationId,
        actorType,
        mcpTokenId
      });

      res.json(payload);
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to preview paper order');
    }
  });

  app.post('/api/paper/execute', requirePaperWriteAuth, async (req, res) => {
    const uid = req.auth!.uid;
    const body = req.body || {};

    // Reject unpreviewed raw order fields or model-supplied confirmed:true bypasses
    const forbiddenFields = [
      'symbol',
      'side',
      'quantity',
      'price',
      'orderType',
      'confirmed',
      'closePosition'
    ];
    const presentForbidden = forbiddenFields.filter((f) => body[f] !== undefined);
    if (presentForbidden.length > 0) {
      res.status(400).json({
        error: `POST /api/paper/execute accepts only previewId and idempotencyKey; unpreviewed fields (${presentForbidden.join(', ')}) are not permitted.`,
        code: 'RAW_ORDER_FIELDS_NOT_ALLOWED'
      });
      return;
    }

    const previewId = typeof body.previewId === 'string' ? body.previewId.trim() : '';
    const idempotencyKey =
      typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
    if (!previewId || !idempotencyKey) {
      res.status(400).json({
        error: 'previewId and idempotencyKey are required',
        code: 'MISSING_PREVIEW_OR_IDEMPOTENCY'
      });
      return;
    }
    if (idempotencyKey.length > 128) {
      res.status(400).json({ error: 'idempotencyKey must be 128 characters or fewer' });
      return;
    }

    if (!assertTradingNotHalted(uid, res)) {
      return;
    }

    const { actorType, mcpTokenId } = resolveActor(req);

    try {
      const claim = await repos.claimOrLookupIdempotency(
        uid,
        'paper_execute',
        idempotencyKey,
        previewId
      );

      if (claim.state === 'REPLAY') {
        const storedBody = claim.record.responseBody ?? {};
        res.status(claim.record.responseStatus || 200).json({
          ...storedBody,
          idempotentReplay: true
        });
        return;
      }

      if (claim.state === 'CONFLICT') {
        res.status(409).json({
          error: 'idempotencyKey was already completed for a different previewId',
          code: 'IDEMPOTENCY_CONFLICT'
        });
        return;
      }

      if (claim.state === 'IN_PROGRESS') {
        res.status(409).json({
          error: 'Paper trade execution for this idempotencyKey is already in progress',
          code: 'IDEMPOTENCY_IN_PROGRESS'
        });
        return;
      }

      let claimReleased = false;
      const releaseClaimSafely = async () => {
        if (!claimReleased) {
          claimReleased = true;
          await repos.releaseIdempotencyClaim(uid, 'paper_execute', idempotencyKey);
        }
      };

      try {
        const preview = await repos.findPaperPreviewById(previewId);
        if (!preview) {
          await releaseClaimSafely();
          res.status(404).json({ error: 'Preview not found', code: 'PREVIEW_NOT_FOUND' });
          return;
        }
        if (preview.firebaseUid !== uid) {
          await releaseClaimSafely();
          res.status(403).json({ error: 'Forbidden: preview belongs to another user' });
          return;
        }
        if (preview.consumedAt !== null) {
          await releaseClaimSafely();
          res.status(409).json({
            error: 'Preview has already been consumed',
            code: 'PREVIEW_ALREADY_CONSUMED'
          });
          return;
        }

        const currentPortfolio = await repos.getOrCreatePaperPortfolio(uid);
        const freshQuote = await quoteService.getQuote(preview.symbol);

        const now = Date.now();
        const isExpired = preview.expiresAt <= now;
        const currentPosQty = currentPortfolio.positions[preview.symbol]?.quantity ?? 0;
        const portfolioChanged =
          currentPortfolio.version !== preview.portfolioVersionBefore ||
          currentPortfolio.updatedAt !== preview.portfolioUpdatedAt ||
          Math.abs(currentPortfolio.cashBalanceUsd - preview.cashBalanceBeforeUsd) > 1e-4 ||
          Math.abs(currentPosQty - preview.positionQtyBefore) > 1e-6;
        const driftRatio = Math.abs(freshQuote.price - preview.price) / preview.price;
        const priceDrifted = driftRatio > 0.01;

        if (isExpired || portfolioChanged || priceDrifted) {
          const reasons: string[] = [];
          if (isExpired) reasons.push('preview expired');
          if (portfolioChanged) reasons.push('portfolio state changed since preview');
          if (priceDrifted) {
            reasons.push(
              `market quote moved ${(driftRatio * 100).toFixed(2)}% from $${preview.price} to $${freshQuote.price} (> 1% tolerance)`
            );
          }
          const reason = `Preview invalidated: ${reasons.join('; ')}`;

          // Invalidate the superseded preview immediately so a later price revert cannot resurrect it
          await repos.consumePaperPreview(preview.previewId, uid, now).catch(() => {});

          let freshPreview: Record<string, unknown> | null = null;
          let freshPreviewError: string | undefined;
          try {
            const regenerated = await buildAndPersistPaperPreview({
              uid,
              symbol: preview.symbol,
              side: preview.side,
              quantity: preview.quantity,
              correlationId: preview.correlationId,
              actorType,
              mcpTokenId,
              // Fresh previews generated during invalidation must be long enough
              // for the client to act on, regardless of test override TTL.
              ttlMsOverride: Math.max(previewTtlMs, 5_000)
            });
            freshPreview = regenerated.payload;
          } catch (regenErr) {
            freshPreviewError = (regenErr as Error).message;
          }

          await repos.appendAuditEvent({
            firebaseUid: uid,
            correlationId: preview.correlationId,
            actorType,
            mcpTokenId,
            mode: 'PAPER',
            eventType: 'EXECUTE_INVALIDATED',
            status: 'REJECTED',
            outcome: 'INVALIDATED',
            symbol: preview.symbol,
            side: preview.side,
            quantity: preview.quantity,
            price: freshQuote.price,
            priceSource: freshQuote.priceSource,
            previewId: preview.previewId,
            reason
          });

          await releaseClaimSafely();
          res.status(409).json({
            error: reason,
            code: 'PREVIEW_INVALIDATED',
            reason,
            freshPreview,
            ...(freshPreviewError ? { freshPreviewError } : {})
          });
          return;
        }

        const consumed = await repos.consumePaperPreview(preview.previewId, uid, now);
        if (!consumed) {
          await releaseClaimSafely();
          res.status(409).json({
            error: 'Preview has already been consumed',
            code: 'PREVIEW_ALREADY_CONSUMED'
          });
          return;
        }

        let execResult;
        try {
          execResult = await repos.executePaperTradeWithVersion(
            uid,
            {
              symbol: preview.symbol,
              side: preview.side,
              orderType: 'MARKET',
              quantity: preview.quantity,
              price: freshQuote.price,
              source: actorType === 'MCP' ? 'MCP' : 'MANUAL',
              correlationId: preview.correlationId,
              previewId: preview.previewId,
              priceSource: freshQuote.priceSource,
              reasoning: `Confirmed paper preview ${preview.previewId}`
            },
            preview.portfolioVersionBefore
          );
        } catch (execErr) {
          await repos.unconsumePaperPreview(preview.previewId, uid);
          await repos.appendAuditEvent({
            firebaseUid: uid,
            correlationId: preview.correlationId,
            actorType,
            mcpTokenId,
            mode: 'PAPER',
            eventType: 'EXECUTE_FAILED',
            status: 'REJECTED',
            outcome: execErr instanceof PortfolioConflictError ? 'CONFLICT' : 'REJECTED',
            symbol: preview.symbol,
            side: preview.side,
            quantity: preview.quantity,
            price: freshQuote.price,
            priceSource: freshQuote.priceSource,
            previewId: preview.previewId,
            reason: (execErr as Error).message
          }).catch(() => {});
          await releaseClaimSafely();
          throw execErr;
        }

        const posBeforeObj = execResult.portfolioBefore.positions[preview.symbol] ?? null;
        const posAfterObj = execResult.portfolio.positions[preview.symbol] ?? null;
        const posBeforeSnap = posBeforeObj
          ? { quantity: posBeforeObj.quantity, avgEntryPrice: posBeforeObj.avgEntryPrice }
          : null;
        const posAfterSnap = posAfterObj
          ? { quantity: posAfterObj.quantity, avgEntryPrice: posAfterObj.avgEntryPrice }
          : null;

        try {
          await repos.appendAuditEvent({
            firebaseUid: uid,
            correlationId: preview.correlationId,
            actorType,
            mcpTokenId,
            mode: 'PAPER',
            eventType: 'EXECUTE',
            status: 'EXECUTED',
            outcome: 'EXECUTED',
            symbol: execResult.trade.symbol,
            side: execResult.trade.side,
            quantity: execResult.trade.quantity,
            price: execResult.trade.price,
            priceSource: freshQuote.priceSource,
            tradeId: execResult.trade.id,
            previewId: preview.previewId,
            cashBeforeUsd: execResult.portfolioBefore.cashBalanceUsd,
            cashAfterUsd: execResult.portfolio.cashBalanceUsd,
            positionBefore: posBeforeSnap,
            positionAfter: posAfterSnap,
            reason: execResult.trade.reasoning,
            verification: {
              verified: true,
              source: freshQuote.priceSource,
              details: 'Confirmed server-side paper market fill'
            },
            timestamp: execResult.trade.timestamp
          });
        } catch (auditErr) {
          await repos.restorePaperPortfolioState(
            uid,
            execResult.portfolioBefore,
            execResult.portfolio.version
          );
          await repos.unconsumePaperPreview(preview.previewId, uid);
          await releaseClaimSafely();
          throw auditErr;
        }

        const responseBody: Record<string, unknown> = {
          success: true,
          mode: 'PAPER',
          idempotentReplay: false,
          previewId: preview.previewId,
          correlationId: preview.correlationId,
          price: freshQuote.price,
          priceSource: freshQuote.priceSource,
          quoteTimestamp: freshQuote.timestamp,
          cashBeforeUsd: execResult.portfolioBefore.cashBalanceUsd,
          cashAfterUsd: execResult.portfolio.cashBalanceUsd,
          positionBefore: posBeforeSnap,
          positionAfter: posAfterSnap,
          portfolio: execResult.portfolio,
          trade: execResult.trade
        };

        await repos.markIdempotencyCompleted(
          uid,
          'paper_execute',
          idempotencyKey,
          200,
          responseBody
        );

        eventListener.broadcastToUser(uid, 'PAPER_PORTFOLIO_UPDATED', execResult.portfolio);
        await eventListener
          .pushEventForUser(uid, {
            tradeId: execResult.trade.id,
            timestamp: execResult.trade.timestamp,
            status: 'EXECUTED',
            asset: execResult.trade.symbol,
            action: execResult.trade.side,
            amount: execResult.trade.quantity,
            price: execResult.trade.price,
            reason: execResult.trade.reasoning || `Paper ${execResult.trade.side}`,
            mode: 'PAPER',
            correlationId: preview.correlationId
          })
          .catch(() => {});

        res.json(responseBody);
      } catch (innerErr) {
        await releaseClaimSafely();
        throw innerErr;
      }
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to execute paper order');
    }
  });

  // Web UI paper trade endpoint (Firebase-only, rejects LIMIT orders)
  app.post('/api/paper/trade', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      if (!assertTradingNotHalted(uid, res)) {
        return;
      }
      const { symbol, side, orderType, quantity, source, aiModel, reasoning } = req.body || {};
      const resolvedSymbol = normalizeQuoteSymbol(
        typeof symbol === 'string' && symbol.trim() ? symbol.trim() : 'ETH/USDC'
      );
      const resolvedSide = side === 'SELL' ? 'SELL' : 'BUY';
      const resolvedOrderType =
        orderType !== undefined && String(orderType).toUpperCase() === 'LIMIT' ? 'LIMIT' : 'MARKET';

      const quote =
        resolvedOrderType === 'LIMIT'
          ? { price: 0, priceSource: 'n/a' }
          : await quoteService.getQuote(resolvedSymbol);

      const correlationId = generateCorrelationId();
      const { portfolioBefore, portfolio, trade } = await repos.executePaperTradeForUser(uid, {
        symbol: resolvedSymbol,
        side: resolvedSide,
        orderType: resolvedOrderType,
        quantity: Number(quantity),
        price: quote.price,
        source: source === 'AI_AGENT' || source === 'RULE_TRIGGER' ? source : 'MANUAL',
        aiModel: typeof aiModel === 'string' ? aiModel : undefined,
        reasoning: typeof reasoning === 'string' ? reasoning : undefined,
        correlationId
      });

      const posBefore = portfolioBefore.positions[trade.symbol] ?? null;
      const posAfter = portfolio.positions[trade.symbol] ?? null;
      await tryAppendBestEffortAudit({
        firebaseUid: uid,
        correlationId,
        actorType: trade.source === 'AI_AGENT' ? 'AI_AGENT' : 'WEB',
        mode: 'PAPER',
        eventType: 'EXECUTE',
        status: 'EXECUTED',
        outcome: 'EXECUTED',
        symbol: trade.symbol,
        side: trade.side,
        quantity: trade.quantity,
        price: trade.price,
        priceSource: quote.priceSource,
        tradeId: trade.id,
        cashBeforeUsd: portfolioBefore.cashBalanceUsd,
        cashAfterUsd: portfolio.cashBalanceUsd,
        positionBefore: posBefore
          ? { quantity: posBefore.quantity, avgEntryPrice: posBefore.avgEntryPrice }
          : null,
        positionAfter: posAfter
          ? { quantity: posAfter.quantity, avgEntryPrice: posAfter.avgEntryPrice }
          : null,
        reason: trade.reasoning,
        timestamp: trade.timestamp
      });

      eventListener.broadcastToUser(uid, 'PAPER_PORTFOLIO_UPDATED', portfolio);
      await eventListener.pushEventForUser(uid, {
        tradeId: trade.id,
        timestamp: trade.timestamp,
        status: 'EXECUTED',
        asset: trade.symbol,
        action: trade.side,
        amount: trade.quantity,
        price: trade.price,
        reason: trade.reasoning || `Paper ${trade.side} (${trade.source})`,
        mode: 'PAPER',
        correlationId
      });

      res.json({ success: true, portfolio, trade });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to execute paper trade');
    }
  });

  app.post('/api/paper/close', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const { symbol } = req.body || {};
      const resolvedSymbol = normalizeQuoteSymbol(typeof symbol === 'string' ? symbol : '');
      if (!resolvedSymbol) {
        return res.status(400).json({ error: 'symbol is required' });
      }
      const portfolioBefore = await repos.getOrCreatePaperPortfolio(uid);
      const pos = portfolioBefore.positions[resolvedSymbol];
      if (!pos || Math.abs(pos.quantity) < 1e-8) {
        return res.status(404).json({ error: `No open position for ${resolvedSymbol}` });
      }

      const closeSide: 'BUY' | 'SELL' = pos.quantity > 0 ? 'SELL' : 'BUY';
      const closeQuote = await quoteService.getQuote(resolvedSymbol);
      const closePrice = closeQuote.price;
      const correlationId = generateCorrelationId();
      const { portfolio, trade } = await repos.executePaperTradeForUser(uid, {
        symbol: resolvedSymbol,
        side: closeSide,
        orderType: 'MARKET',
        quantity: Math.abs(pos.quantity),
        price: closePrice,
        source: 'MANUAL',
        reasoning: `Closed ${pos.quantity > 0 ? 'LONG' : 'SHORT'} position at $${closePrice}`,
        correlationId
      });

      await tryAppendBestEffortAudit({
        firebaseUid: uid,
        correlationId,
        actorType: 'WEB',
        mode: 'PAPER',
        eventType: 'EXECUTE',
        status: 'EXECUTED',
        outcome: 'EXECUTED',
        symbol: trade.symbol,
        side: trade.side,
        quantity: trade.quantity,
        price: trade.price,
        priceSource: closeQuote.priceSource,
        tradeId: trade.id,
        cashBeforeUsd: portfolioBefore.cashBalanceUsd,
        cashAfterUsd: portfolio.cashBalanceUsd,
        positionBefore: { quantity: pos.quantity, avgEntryPrice: pos.avgEntryPrice },
        positionAfter: portfolio.positions[resolvedSymbol]
          ? {
              quantity: portfolio.positions[resolvedSymbol].quantity,
              avgEntryPrice: portfolio.positions[resolvedSymbol].avgEntryPrice
            }
          : null,
        reason: trade.reasoning,
        timestamp: trade.timestamp
      });

      eventListener.broadcastToUser(uid, 'PAPER_PORTFOLIO_UPDATED', portfolio);
      await eventListener.pushEventForUser(uid, {
        tradeId: trade.id,
        timestamp: trade.timestamp,
        status: 'EXECUTED',
        asset: trade.symbol,
        action: trade.side,
        amount: trade.quantity,
        price: trade.price,
        reason: trade.reasoning,
        mode: 'PAPER',
        correlationId
      });

      res.json({ success: true, portfolio, trade });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to close paper position');
    }
  });

  app.post('/api/paper/reset', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const portfolioBefore = await repos.getOrCreatePaperPortfolio(uid);
      const portfolio = await repos.resetPaperPortfolioForUser(uid);
      await tryAppendBestEffortAudit({
        firebaseUid: uid,
        correlationId: generateCorrelationId(),
        actorType: 'WEB',
        mode: 'PAPER',
        eventType: 'PAPER_RESET',
        status: 'RESET',
        outcome: 'RESET',
        cashBeforeUsd: portfolioBefore.cashBalanceUsd,
        cashAfterUsd: portfolio.cashBalanceUsd,
        reason: 'Paper portfolio reset to $100,000 USD'
      });
      eventListener.broadcastToUser(uid, 'PAPER_PORTFOLIO_UPDATED', portfolio);
      res.json({ success: true, portfolio });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to reset paper portfolio');
    }
  });

  app.post('/api/ai/paper-trade', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const { prompt, activeSymbol, forceExecute, previewOnly, options } = req.body || {};
      const constraints: PaperTradeConstraints | undefined =
        options && typeof options === 'object' ? (options as PaperTradeConstraints) : undefined;
      const cleanPrompt = typeof prompt === 'string' ? prompt.trim() : '';

      if (!cleanPrompt && !constraints?.applyOverrides) {
        return res.status(400).json({ error: 'Prompt instruction or agent option is required.' });
      }

      const portfolioBefore = await repos.getOrCreatePaperPortfolio(uid);
      const openSummary =
        Object.values(portfolioBefore.positions)
          .map(
            (p) =>
              `${p.symbol}: ${p.quantity > 0 ? 'LONG' : 'SHORT'} ${Math.abs(p.quantity)} @ $${p.avgEntryPrice}`
          )
          .join('; ') || 'None';

      const normalizedActive = normalizeQuoteSymbol(
        typeof activeSymbol === 'string' && activeSymbol.trim() ? activeSymbol : 'ETH/USDC'
      );
      const quoteSymbols = new Set<string>([
        'ETH/USDC',
        normalizedActive,
        ...Object.keys(portfolioBefore.positions)
      ]);
      const safePrices: Record<string, number> = {
        'ETH/USDC': priceFeed.getCurrentPrice()
      };
      await Promise.allSettled(
        Array.from(quoteSymbols).map(async (sym) => {
          const q = await quoteService.getQuote(sym);
          safePrices[sym] = q.price;
        })
      );

      const intent = await interpretPaperTradeWithAi({
        prompt: cleanPrompt,
        activeSymbol: normalizedActive,
        marketPrices: safePrices,
        cashBalanceUsd: portfolioBefore.cashBalanceUsd,
        openPositionsSummary: openSummary,
        openPositions: portfolioBefore.positions,
        constraints
      });

      if (previewOnly === true) {
        return res.json({
          status: 'parsed',
          intent,
          portfolio: portfolioBefore
        });
      }

      if (!assertTradingNotHalted(uid, res)) {
        return;
      }

      // Cancel trade / position / rule via AI prompt OR agent CANCEL option
      if (intent.action === 'CANCEL' || intent.action === 'CANCEL_ALL') {
        const correlationId = generateCorrelationId();
        const targetSym = intent.action === 'CANCEL_ALL' ? 'ALL' : intent.symbol;
        const cancelResult = await cancelUserTradesAndPositions({
          uid,
          targetSymbol: targetSym,
          clientMarketPrices: safePrices,
          reasonPrefix: `${intent.modelUsed}: ${intent.reasoning}`,
          actorType: 'AI_AGENT',
          correlationId
        });
        return res.json({
          status: 'cancelled',
          intent,
          targetSymbol: targetSym,
          deactivatedCount: cancelResult.deactivatedCount,
          cancelledOrdersCount: cancelResult.cancelledOrdersCount,
          closedPositionsCount: cancelResult.closedPositionsCount,
          rejectedPendingCount: cancelResult.rejectedPendingCount,
          portfolio: cancelResult.portfolio ?? portfolioBefore
        });
      }

      const unit = intent.symbol.split('/')[0] || 'ETH';
      const serverQuoteHint = safePrices[intent.symbol] || priceFeed.getCurrentPrice() || intent.targetPrice;

      // Enforce user-configured Max Budget USD guardrail from options under the prompt box
      const execEstimatePrice =
        intent.orderMode === 'MARKET' || forceExecute === true
          ? serverQuoteHint > 0
            ? serverQuoteHint
            : intent.targetPrice
          : intent.targetPrice;
      const estimatedNotionalUsd = intent.quantity * execEstimatePrice;
      if (
        constraints?.maxBudgetUsd &&
        Number.isFinite(constraints.maxBudgetUsd) &&
        constraints.maxBudgetUsd > 0 &&
        estimatedNotionalUsd > constraints.maxBudgetUsd + 1e-6
      ) {
        const msg = `Trade blocked by Max Budget option: ${intent.action} ${intent.quantity} ${unit} (~$${estimatedNotionalUsd.toFixed(
          2
        )}) exceeds Max Budget $${constraints.maxBudgetUsd.toFixed(2)}.`;
        await eventListener.pushEventForUser(uid, {
          tradeId: `CAP-${Date.now().toString().slice(-4)}`,
          timestamp: Date.now(),
          status: 'REJECTED',
          asset: intent.symbol,
          action: intent.action,
          amount: intent.quantity,
          price: execEstimatePrice,
          reason: msg,
          mode: 'PAPER'
        });
        return res.status(400).json({
          error: msg,
          code: 'MAX_BUDGET_EXCEEDED',
          intent
        });
      }

      if (intent.orderMode === 'MARKET' || forceExecute === true) {
        const execQuote = await quoteService.getQuote(intent.symbol);
        const execPrice = execQuote.price;
        const correlationId = generateCorrelationId();
        const {
          portfolioBefore: latestBefore,
          portfolio,
          trade
        } = await repos.executePaperTradeForUser(uid, {
          symbol: intent.symbol,
          side: intent.action,
          orderType: 'MARKET',
          quantity: intent.quantity,
          price: execPrice,
          source: 'AI_AGENT',
          aiModel: intent.modelUsed,
          reasoning: intent.reasoning,
          correlationId
        });

        const posBefore = latestBefore.positions[trade.symbol] ?? null;
        const posAfter = portfolio.positions[trade.symbol] ?? null;
        await tryAppendBestEffortAudit({
          firebaseUid: uid,
          correlationId,
          actorType: 'AI_AGENT',
          mode: 'PAPER',
          eventType: 'EXECUTE',
          status: 'EXECUTED',
          outcome: 'EXECUTED',
          symbol: trade.symbol,
          side: trade.side,
          quantity: trade.quantity,
          price: trade.price,
          priceSource: execQuote.priceSource,
          tradeId: trade.id,
          cashBeforeUsd: latestBefore.cashBalanceUsd,
          cashAfterUsd: portfolio.cashBalanceUsd,
          positionBefore: posBefore
            ? { quantity: posBefore.quantity, avgEntryPrice: posBefore.avgEntryPrice }
            : null,
          positionAfter: posAfter
            ? { quantity: posAfter.quantity, avgEntryPrice: posAfter.avgEntryPrice }
            : null,
          reason: `${intent.modelUsed}: ${intent.reasoning}`,
          timestamp: trade.timestamp
        });

        eventListener.broadcastToUser(uid, 'PAPER_PORTFOLIO_UPDATED', portfolio);
        await eventListener.pushEventForUser(uid, {
          tradeId: trade.id,
          timestamp: trade.timestamp,
          status: 'EXECUTED',
          asset: trade.symbol,
          action: trade.side,
          amount: trade.quantity,
          price: trade.price,
          reason: `${intent.modelUsed}: ${intent.reasoning}`,
          mode: 'PAPER',
          correlationId
        });

        return res.json({
          status: 'executed',
          intent,
          portfolio,
          trade
        });
      }

      // Conditional trigger armed for live market watch (PAPER mode)
      const armedConfig = await repos.upsertStrategy(
        uid,
        {
          id: `ai-paper-${unit.toLowerCase()}`,
          name: `${unit} ${intent.action} @ $${intent.targetPrice}`,
          assetPair: intent.symbol,
          action: intent.action,
          tradeAmount: intent.quantity,
          trigger: {
            asset: intent.symbol,
            type: intent.triggerType,
            targetPrice: intent.targetPrice
          },
          spendingCap: {
            maxPerTradeSpend: Math.max(intent.quantity * 2, 1),
            maxTotalSpend: Math.max(intent.quantity * 10, 5),
            currentTotalSpend: 0
          },
          approvalThreshold: {
            thresholdAmount: Math.max(intent.quantity * 5, 2)
          },
          active: true,
          executionMode: 'PAPER',
          vaultAddress: ''
        },
        { forcePaperMode: true }
      );

      ruleEngine.setUserConfig(uid, armedConfig);
      eventListener.broadcastToUser(uid, 'CONFIG_UPDATED', armedConfig);

      return res.json({
        status: 'rule_armed',
        intent,
        config: armedConfig,
        portfolio: portfolioBefore
      });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to process AI paper trade');
    }
  });

  // Price Nudge & Reset (strictly Firebase-only simulation controls; gated behind ENABLE_SIMULATION_ENDPOINTS)
  app.post('/api/price/nudge', requireFirebaseAuth, (req, res) => {
    if (!simulationEndpointsEnabled) {
      return res.status(403).json({ error: 'Simulation endpoints are disabled on this server.' });
    }
    const rawDelta = req.body?.delta;
    const delta = rawDelta === undefined ? -20 : Number(rawDelta);
    if (!Number.isFinite(delta) || Math.abs(delta) > 100000) {
      return res.status(400).json({ error: 'Valid finite delta required' });
    }
    priceFeed.nudgePrice(delta);
    res.json({ success: true, currentPrice: priceFeed.getCurrentPrice() });
  });

  app.post('/api/price/set', requireFirebaseAuth, (req, res) => {
    if (!simulationEndpointsEnabled) {
      return res.status(403).json({ error: 'Simulation endpoints are disabled on this server.' });
    }
    const price = Number(req.body?.price);
    if (!Number.isFinite(price) || price <= 0) {
      return res.status(400).json({ error: 'Valid positive price required' });
    }
    priceFeed.setPrice(price);
    res.json({ success: true, currentPrice: priceFeed.getCurrentPrice() });
  });

  app.post('/api/price/reset', requireFirebaseAuth, (_req, res) => {
    if (!simulationEndpointsEnabled) {
      return res.status(403).json({ error: 'Simulation endpoints are disabled on this server.' });
    }
    priceFeed.resetToLive();
    res.json({ success: true, mode: 'orderbook' });
  });

  // User-scoped Trade Events loaded from MongoDB Atlas
  app.get('/api/events', requireFirebaseAuth, async (req, res) => {
    try {
      const events = await repos.listTradeEventsByUid(req.auth!.uid, 100);
      res.json({ events });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to load trade events');
    }
  });

  // --- Backpack Exchange Endpoints (strictly Firebase-only) ---
  app.get('/api/backpack/ticker', requireFirebaseAuth, async (req, res) => {
    try {
      const symbol = (req.query.symbol as string) || 'ETH_USDC';
      const ticker = await backpackClient.getTicker(symbol);
      res.json(ticker);
    } catch (err) {
      const msg = (err as Error).message || '';
      if (msg.startsWith('Invalid ')) {
        res.status(400).json({ error: msg });
        return;
      }
      console.error('[backpack/ticker] Error:', err);
      res.status(502).json({ error: 'Upstream market ticker unavailable' });
    }
  });

  app.get('/api/backpack/depth', requireFirebaseAuth, async (req, res) => {
    try {
      const symbol = (req.query.symbol as string) || 'ETH_USDC';
      const depth = await backpackClient.getDepth(symbol);
      res.json(depth);
    } catch (err) {
      const msg = (err as Error).message || '';
      if (msg.startsWith('Invalid ')) {
        res.status(400).json({ error: msg });
        return;
      }
      console.error('[backpack/depth] Error:', err);
      res.status(502).json({ error: 'Upstream market depth unavailable' });
    }
  });

  app.get('/api/backpack/klines', requireFirebaseAuth, async (req, res) => {
    try {
      const symbol = (req.query.symbol as string) || 'ETH_USDC';
      const interval = (req.query.interval as string) || '1h';
      const startTime = req.query.startTime ? Number(req.query.startTime) : undefined;
      const endTime = req.query.endTime ? Number(req.query.endTime) : undefined;
      const klines = await backpackClient.getKlines(symbol, interval, startTime, endTime);
      res.json(klines);
    } catch (err) {
      const msg = (err as Error).message || '';
      if (msg.startsWith('Invalid ')) {
        res.status(400).json({ error: msg });
        return;
      }
      console.error('[backpack/klines] Error:', err);
      res.status(502).json({ error: 'Upstream market klines unavailable' });
    }
  });

  app.get('/api/backpack/trades', requireFirebaseAuth, async (req, res) => {
    try {
      const symbol = (req.query.symbol as string) || 'ETH_USDC';
      const limit = req.query.limit ? Number(req.query.limit) : 20;
      const trades = await backpackClient.getTrades(symbol, limit);
      res.json(trades);
    } catch (err) {
      const msg = (err as Error).message || '';
      if (msg.startsWith('Invalid ')) {
        res.status(400).json({ error: msg });
        return;
      }
      console.error('[backpack/trades] Error:', err);
      res.status(502).json({ error: 'Upstream market trades unavailable' });
    }
  });

  app.post('/api/backpack/sync', requireFirebaseAuth, async (_req, res) => {
    try {
      const price = await priceFeed.syncWithBackpack();
      res.json({ success: true, price });
    } catch (err) {
      console.error('[backpack/sync] Error:', err);
      res.status(502).json({ error: 'Failed to sync price with Backpack' });
    }
  });

  // --- Local Order Book Endpoints (ETH/USDC only, mode: 'LOCAL_BOOK') ---
  app.get('/api/orderbook', requireOrderbookDepthAuth, (req, res) => {
    try {
      const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol : undefined;
      matchingEngine.assertSupportedSymbol(rawSymbol);
      const depth = matchingEngine.getDepth(10);
      res.json({
        ...depth,
        symbol: matchingEngine.symbol,
        mode: 'LOCAL_BOOK'
      });
    } catch (err) {
      handleRepositoryError(res, err, 'Unsupported local order book pair');
    }
  });

  app.post('/api/orderbook/preview', requireOrdersReadAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const body = req.body || {};
      const symbol = normalizeLocalBookSymbol(
        typeof body.symbol === 'string' ? body.symbol : undefined
      );
      const orderTypeRaw = String(body.type || body.orderType || 'LIMIT').toUpperCase();
      if (orderTypeRaw !== 'LIMIT' && orderTypeRaw !== 'MARKET') {
        res.status(400).json({ error: 'type must be LIMIT or MARKET' });
        return;
      }
      if (body.side !== 'BUY' && body.side !== 'SELL') {
        res.status(400).json({ error: 'side must be BUY or SELL' });
        return;
      }

      const { actorType, mcpTokenId } = resolveActor(req);
      const correlationId = generateCorrelationId();
      const { payload } = await buildAndPersistOrderbookPreview({
        uid,
        symbol,
        side: body.side,
        type: orderTypeRaw,
        price: body.price !== undefined ? Number(body.price) : undefined,
        quantity: Number(body.quantity),
        correlationId,
        actorType,
        mcpTokenId
      });

      res.json(payload);
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to preview local order book order');
    }
  });

  app.post('/api/orderbook/execute', requireOrdersWriteAuth, async (req, res) => {
    const uid = req.auth!.uid;
    const body = req.body || {};

    const forbiddenFields = ['symbol', 'side', 'type', 'orderType', 'price', 'quantity', 'confirmed'];
    const presentForbidden = forbiddenFields.filter((f) => body[f] !== undefined);
    if (presentForbidden.length > 0) {
      res.status(400).json({
        error: `POST /api/orderbook/execute accepts only previewId and idempotencyKey; unpreviewed fields (${presentForbidden.join(', ')}) are not permitted.`,
        code: 'RAW_ORDER_FIELDS_NOT_ALLOWED'
      });
      return;
    }

    const previewId = typeof body.previewId === 'string' ? body.previewId.trim() : '';
    const idempotencyKey =
      typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
    if (!previewId || !idempotencyKey) {
      res.status(400).json({
        error: 'previewId and idempotencyKey are required',
        code: 'MISSING_PREVIEW_OR_IDEMPOTENCY'
      });
      return;
    }

    if (!assertTradingNotHalted(uid, res)) {
      return;
    }

    const { actorType, mcpTokenId } = resolveActor(req);

    try {
      const claim = await repos.claimOrLookupIdempotency(
        uid,
        'orderbook_execute',
        idempotencyKey,
        previewId
      );

      if (claim.state === 'REPLAY') {
        res.status(claim.record.responseStatus || 200).json({
          ...(claim.record.responseBody ?? {}),
          idempotentReplay: true
        });
        return;
      }
      if (claim.state === 'CONFLICT') {
        res.status(409).json({
          error: 'idempotencyKey was already completed for a different previewId',
          code: 'IDEMPOTENCY_CONFLICT'
        });
        return;
      }
      if (claim.state === 'IN_PROGRESS') {
        res.status(409).json({
          error: 'Order execution for this idempotencyKey is already in progress',
          code: 'IDEMPOTENCY_IN_PROGRESS'
        });
        return;
      }

      let claimReleased = false;
      const releaseClaimSafely = async () => {
        if (!claimReleased) {
          claimReleased = true;
          await repos.releaseIdempotencyClaim(uid, 'orderbook_execute', idempotencyKey);
        }
      };

      let createdOrderId: string | null = null;
      try {
        const preview = await repos.findOrderbookPreviewById(previewId);
        if (!preview) {
          await releaseClaimSafely();
          res.status(404).json({ error: 'Orderbook preview not found', code: 'PREVIEW_NOT_FOUND' });
          return;
        }
        if (preview.firebaseUid !== uid) {
          await releaseClaimSafely();
          res.status(403).json({ error: 'Forbidden: preview belongs to another user' });
          return;
        }
        if (preview.consumedAt !== null) {
          await releaseClaimSafely();
          res.status(409).json({
            error: 'Preview has already been consumed',
            code: 'PREVIEW_ALREADY_CONSUMED'
          });
          return;
        }

        const now = Date.now();
        if (preview.expiresAt <= now) {
          await repos.consumeOrderbookPreview(preview.previewId, uid, now).catch(() => {});
          const regenerated = await buildAndPersistOrderbookPreview({
            uid,
            symbol: preview.symbol,
            side: preview.side,
            type: preview.type,
            price: preview.price,
            quantity: preview.quantity,
            correlationId: preview.correlationId,
            actorType,
            mcpTokenId,
            ttlMsOverride: Math.max(orderbookPreviewTtlMs, 5_000)
          });
          await repos.appendAuditEvent({
            firebaseUid: uid,
            correlationId: preview.correlationId,
            actorType,
            mcpTokenId,
            mode: 'LOCAL_BOOK',
            eventType: 'EXECUTE_INVALIDATED',
            status: 'REJECTED',
            outcome: 'INVALIDATED',
            symbol: preview.symbol,
            side: preview.side,
            quantity: preview.quantity,
            price: preview.price,
            priceSource: 'local_book',
            previewId: preview.previewId,
            reason: 'Local order book preview expired'
          });
          await releaseClaimSafely();
          res.status(409).json({
            error: 'Preview invalidated: local order book preview expired',
            code: 'PREVIEW_INVALIDATED',
            reason: 'preview expired',
            freshPreview: regenerated.payload
          });
          return;
        }

        const consumed = await repos.consumeOrderbookPreview(preview.previewId, uid, now);
        if (!consumed) {
          await releaseClaimSafely();
          res.status(409).json({
            error: 'Preview has already been consumed',
            code: 'PREVIEW_ALREADY_CONSUMED'
          });
          return;
        }

        const result = matchingEngine.createOrder({
          userId: uid,
          symbol: preview.symbol,
          side: preview.side,
          type: preview.type,
          price: preview.type === 'LIMIT' ? preview.price : undefined,
          quantity: preview.quantity
        });
        createdOrderId = result.order.id;

        const persistedOrder = await repos.saveUserOrder(uid, result.order);

        for (const fill of result.fills) {
          const maker = matchingEngine.getOrderById(fill.makerOrderId);
          if (maker && maker.userId !== 'market-maker') {
            await repos.updateExistingOrderState(maker);
          }
        }

        if (result.fills.length > 0) {
          const fillRecords: OrderFillRecord[] = result.fills.map((f) => ({
            tradeId: f.tradeId,
            makerOrderId: f.makerOrderId,
            takerOrderId: f.takerOrderId,
            makerUid: f.makerUserId || 'market-maker',
            takerUid: f.takerUserId || uid,
            symbol: f.symbol || persistedOrder.symbol,
            side: f.side,
            price: f.price,
            quantity: f.quantity,
            timestamp: f.timestamp,
            correlationId: preview.correlationId
          }));
          await repos.saveOrderFills(fillRecords);

          const totalFilled = result.fills.reduce((sum, f) => sum + f.quantity, 0);
          const lastFill = result.fills[result.fills.length - 1];
          await eventListener
            .pushEventForUser(uid, {
              tradeId: lastFill.tradeId,
              timestamp: lastFill.timestamp,
              status: 'EXECUTED',
              asset: persistedOrder.symbol,
              action: persistedOrder.side,
              amount: Number(totalFilled.toFixed(4)),
              price: lastFill.price,
              mode: 'LOCAL_BOOK',
              correlationId: preview.correlationId
            })
            .catch(() => {});
        }

        await repos.appendAuditEvent({
          firebaseUid: uid,
          correlationId: preview.correlationId,
          actorType,
          mcpTokenId,
          mode: 'LOCAL_BOOK',
          eventType: 'ORDER_EXECUTE',
          status: persistedOrder.status,
          outcome: persistedOrder.status,
          symbol: persistedOrder.symbol,
          side: persistedOrder.side,
          quantity: persistedOrder.quantity,
          price: persistedOrder.price,
          priceSource: 'local_book',
          orderId: persistedOrder.id,
          previewId: preview.previewId,
          tradeId: result.fills[result.fills.length - 1]?.tradeId,
          reason: persistedOrder.finalizedReason,
          verification: {
            verified: true,
            source: 'MatchingEngine',
            details: `Local book ${persistedOrder.type} order ${persistedOrder.status}`
          },
          timestamp: persistedOrder.timestamp
        });

        for (const fill of result.fills) {
          await repos.appendAuditEvent({
            firebaseUid: uid,
            correlationId: preview.correlationId,
            actorType,
            mcpTokenId,
            mode: 'LOCAL_BOOK',
            eventType: 'FILL',
            status: 'EXECUTED',
            outcome: 'FILLED',
            symbol: fill.symbol || persistedOrder.symbol,
            side: fill.side,
            quantity: fill.quantity,
            price: fill.price,
            priceSource: 'local_book',
            orderId: persistedOrder.id,
            tradeId: fill.tradeId,
            previewId: preview.previewId,
            verification: {
              verified: true,
              source: 'MatchingEngine',
              details: `Matched against maker ${fill.makerOrderId}`
            },
            timestamp: fill.timestamp
          });
        }

        const responseBody: Record<string, unknown> = {
          success: true,
          mode: 'LOCAL_BOOK',
          idempotentReplay: false,
          previewId: preview.previewId,
          correlationId: preview.correlationId,
          order: persistedOrder,
          fills: result.fills,
          depth: matchingEngine.getDepth(10)
        };

        await repos.markIdempotencyCompleted(
          uid,
          'orderbook_execute',
          idempotencyKey,
          200,
          responseBody
        );

        res.json(responseBody);
      } catch (innerErr) {
        if (createdOrderId) {
          matchingEngine.cancelOrder(createdOrderId);
        }
        await repos.unconsumeOrderbookPreview(previewId, uid);
        await releaseClaimSafely();
        throw innerErr;
      }
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to execute local order book order');
    }
  });

  // Web UI direct order placement (Firebase-only)
  app.post('/api/orderbook/order', requireFirebaseAuth, async (req, res) => {
    const uid = req.auth!.uid;
    if (!assertTradingNotHalted(uid, res)) {
      return;
    }
    let createdOrderId: string | null = null;
    try {
      const { side, type, price, quantity, symbol } = req.body;
      const result = matchingEngine.createOrder({
        userId: uid,
        symbol: typeof symbol === 'string' && symbol.trim() ? symbol.trim() : undefined,
        side,
        type: type || 'LIMIT',
        price: price !== undefined ? Number(price) : undefined,
        quantity: Number(quantity)
      });
      createdOrderId = result.order.id;

      const persistedOrder = await repos.saveUserOrder(uid, result.order);
      const correlationId = generateCorrelationId();

      for (const fill of result.fills) {
        const maker = matchingEngine.getOrderById(fill.makerOrderId);
        if (maker && maker.userId !== 'market-maker') {
          await repos.updateExistingOrderState(maker);
        }
      }

      if (result.fills.length > 0) {
        const fillRecords: OrderFillRecord[] = result.fills.map((f) => ({
          tradeId: f.tradeId,
          makerOrderId: f.makerOrderId,
          takerOrderId: f.takerOrderId,
          makerUid: f.makerUserId || 'market-maker',
          takerUid: f.takerUserId || uid,
          symbol: f.symbol || persistedOrder.symbol,
          side: f.side,
          price: f.price,
          quantity: f.quantity,
          timestamp: f.timestamp,
          correlationId
        }));
        if (hasCustomAuditAppender || isMongoConfigured() || deps.repositories?.saveOrderFills) {
          await repos.saveOrderFills(fillRecords).catch((err) => {
            if (deps.repositories?.saveOrderFills || isMongoConfigured()) throw err;
          });
        }

        const totalFilled = result.fills.reduce((sum, f) => sum + f.quantity, 0);
        const lastFill = result.fills[result.fills.length - 1];
        await eventListener.pushEventForUser(uid, {
          tradeId: lastFill.tradeId,
          timestamp: lastFill.timestamp,
          status: 'EXECUTED',
          asset: persistedOrder.symbol,
          action: persistedOrder.side,
          amount: Number(totalFilled.toFixed(4)),
          price: lastFill.price,
          mode: 'LOCAL_BOOK',
          correlationId
        });
      }

      await tryAppendBestEffortAudit({
        firebaseUid: uid,
        correlationId,
        actorType: 'WEB',
        mode: 'LOCAL_BOOK',
        eventType: 'ORDER_EXECUTE',
        status: persistedOrder.status,
        outcome: persistedOrder.status,
        symbol: persistedOrder.symbol,
        side: persistedOrder.side,
        quantity: persistedOrder.quantity,
        price: persistedOrder.price,
        priceSource: 'local_book',
        orderId: persistedOrder.id,
        tradeId: result.fills[result.fills.length - 1]?.tradeId,
        reason: persistedOrder.finalizedReason,
        timestamp: persistedOrder.timestamp
      });

      res.json({
        success: true,
        mode: 'LOCAL_BOOK',
        order: persistedOrder,
        fills: result.fills,
        depth: matchingEngine.getDepth(10)
      });
    } catch (err) {
      if (createdOrderId) {
        matchingEngine.cancelOrder(createdOrderId);
      }
      handleRepositoryError(res, err, 'Failed to place order');
    }
  });

  app.post('/api/orderbook/cancel', requireOrdersWriteAuth, async (req, res) => {
    try {
      const { orderId } = req.body || {};
      if (typeof orderId !== 'string' || !orderId.trim() || orderId.trim().length > 128) {
        return res.status(400).json({ error: 'Valid orderId string required' });
      }
      const uid = req.auth!.uid;
      const idStr = orderId.trim();

      // Check ownership in MatchingEngine BEFORE or alongside MongoDB so neither layer can cancel another user's order
      const engineOrder = matchingEngine.getOrderById(idStr);
      if (engineOrder && engineOrder.userId !== uid) {
        return res.status(403).json({ error: 'Forbidden: order belongs to another user' });
      }

      const dbStatus = await repos.cancelOrderForUser(uid, idStr);
      const engineStatus = matchingEngine.cancelOrderForUser(idStr, uid);

      if (engineStatus === 'FORBIDDEN') {
        return res.status(403).json({ error: 'Forbidden: order belongs to another user' });
      }
      if (dbStatus === 'NOT_FOUND' && engineStatus === 'NOT_FOUND') {
        return res.status(404).json({ error: 'Order not found' });
      }

      const { actorType, mcpTokenId } = resolveActor(req);
      await tryAppendBestEffortAudit({
        firebaseUid: uid,
        correlationId: generateCorrelationId(),
        actorType,
        mcpTokenId,
        mode: 'LOCAL_BOOK',
        eventType: 'ORDER_CANCEL',
        status: 'CANCELLED',
        outcome: 'CANCELLED',
        symbol: engineOrder?.symbol || 'ETH/USDC',
        side: engineOrder?.side,
        quantity: engineOrder?.remainingQuantity ?? engineOrder?.quantity,
        price: engineOrder?.price,
        priceSource: 'local_book',
        orderId: idStr,
        reason: 'Cancelled by owner'
      });

      res.json({ success: true, mode: 'LOCAL_BOOK', orderId: idStr });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to cancel order');
    }
  });

  // List user's resting open LIMIT orders (Firebase session OR read:orders MCP token)
  app.get('/api/orderbook/orders', requireOrdersReadAuth, async (req, res) => {
    try {
      const dbOrders = await repos.listOpenOrdersByUid(req.auth!.uid);
      const orders = dbOrders.filter(
        (o) =>
          o.type === 'LIMIT' &&
          (o.status === 'OPEN' || o.status === 'PARTIALLY_FILLED') &&
          o.remainingQuantity > 0
      );
      res.json({ orders, mode: 'LOCAL_BOOK' });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to fetch open orders');
    }
  });

  // --- Audit Trail Endpoints (Firebase OR MCP read:audit) ---
  app.get('/api/audit/events', requireAuditReadAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const since = parseAuditTimestampFilter(
        typeof req.query.since === 'string' ? req.query.since : undefined,
        'since'
      );
      const until = parseAuditTimestampFilter(
        typeof req.query.until === 'string' ? req.query.until : undefined,
        'until'
      );
      const limitRaw =
        typeof req.query.limit === 'string' && req.query.limit.trim()
          ? Number(req.query.limit)
          : 50;
      if (!Number.isFinite(limitRaw) || limitRaw < 1) {
        res.status(400).json({ error: 'limit must be a positive integer' });
        return;
      }

      const [auditEvents, legacyTradeEvents, portfolio, legacyOrders] = await Promise.all([
        repos.listAuditEventsByUid(uid, 500),
        repos.listTradeEventsByUid(uid, 500),
        repos.getOrCreatePaperPortfolio(uid),
        repos.listAllOrdersByUid(uid)
      ]);

      const merged = buildMergedAuditEvents({
        uid,
        auditEvents,
        legacyTradeEvents,
        legacyPaperTrades: extractLegacyPaperTrades(portfolio),
        legacyOrders
      });

      const page = filterAndPaginateAuditEvents(merged, {
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        outcome: typeof req.query.outcome === 'string' ? req.query.outcome : undefined,
        mode: typeof req.query.mode === 'string' ? req.query.mode : undefined,
        symbol: typeof req.query.symbol === 'string' ? req.query.symbol : undefined,
        since,
        until,
        tradeId: typeof req.query.tradeId === 'string' ? req.query.tradeId : undefined,
        orderId: typeof req.query.orderId === 'string' ? req.query.orderId : undefined,
        correlationId:
          typeof req.query.correlationId === 'string' ? req.query.correlationId : undefined,
        cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
        limit: limitRaw
      });

      const datasetGaps: string[] = [];
      if (portfolio.trades.length >= 100) {
        datasetGaps.push('legacy_paper_trades_capped_at_100');
      }
      if (auditEvents.length >= 500 || legacyTradeEvents.length >= 500) {
        datasetGaps.push('audit_history_window_limited_to_500');
      }

      res.json({
        ...page,
        gaps: datasetGaps
      });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to query audit events');
    }
  });

  app.get('/api/audit/trades/:id', requireAuditReadAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const lookupId = singleParam(req.params.id);

      // Early ownership check: if lookupId is an order ID, it must belong to uid.
      // This prevents a user from seeing another user's audit trail via a shared fill.
      const ownerOrder = await repos.findOrderById(lookupId);
      if (ownerOrder && ownerOrder.firebaseUid !== uid) {
        res.status(403).json({ error: 'Forbidden: order belongs to another user' });
        return;
      }

      const [auditEvents, legacyTradeEvents, portfolio, legacyOrders, userFills] =
        await Promise.all([
          repos.listAuditEventsByUid(uid, 500),
          repos.listTradeEventsByUid(uid, 500),
          repos.getOrCreatePaperPortfolio(uid),
          repos.listAllOrdersByUid(uid),
          repos.listFillsByUid(uid, 500)
        ]);

      const merged = buildMergedAuditEvents({
        uid,
        auditEvents,
        legacyTradeEvents,
        legacyPaperTrades: extractLegacyPaperTrades(portfolio),
        legacyOrders
      });

      const trail = buildAuditTrailResponse({
        uid,
        lookupId,
        allUserEvents: merged,
        userFills
      });

      if (!trail) {
        // Check whether the requested ID belongs to another user
        const [otherAudits, otherOrder, otherFills] = await Promise.all([
          repos.findAuditEventsByLookupId(lookupId),
          repos.findOrderById(lookupId),
          repos.listFillsForOrderOrCorrelation(lookupId)
        ]);
        assertAuditTrailOwnership({ uid, otherAuditEvents: otherAudits });
        if (otherOrder && otherOrder.firebaseUid !== uid) {
          throw new ForbiddenError('Forbidden: order belongs to another user');
        }
        if (
          otherFills.some((f) => f.takerUid !== uid && f.makerUid !== uid)
        ) {
          throw new ForbiddenError('Forbidden: trade fill belongs to another user');
        }
        await repos.findTradeEventForUser(uid, lookupId);

        res.status(404).json({ error: 'Audit trail not found for trade or order ID' });
        return;
      }

      res.json(trail);
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to load trade audit trail');
    }
  });

  // --- Human-in-the-Loop Approvals & Admin/Live Endpoints (strictly Firebase-only) ---
  app.post('/api/trade/approve', requireFirebaseAuth, async (req, res) => {
    try {
      const { tradeId } = req.body || {};
      if (typeof tradeId !== 'string' && typeof tradeId !== 'number') {
        return res.status(400).json({ error: 'Valid tradeId required' });
      }
      const idStr = String(tradeId).trim();
      if (!idStr || idStr.length > 128) {
        return res.status(400).json({ error: 'Valid tradeId required' });
      }
      const uid = req.auth!.uid;
      const existing = await repos.findTradeEventForUser(uid, idStr);
      if (!existing) {
        return res.status(404).json({ error: 'Pending trade not found' });
      }

      const isNumericId = /^\d+$/.test(idStr);
      if (isNumericId && (existing.mode === 'VAULT' || contractClient.vaultAddress)) {
        if (!isAuthorizedVaultOperator(uid)) {
          throw new ForbiddenError(
            'Forbidden: only VAULT_OWNER_UID may execute on-chain AgentVault approvals'
          );
        }
        if (contractClient.vaultAddress) {
          const result = await contractClient.approveTrade(idStr);
          await tryAppendBestEffortAudit({
            firebaseUid: uid,
            correlationId: existing.correlationId || generateCorrelationId(),
            actorType: 'WEB',
            mode: 'VAULT',
            eventType: 'TRADE_APPROVED',
            status: result.outcome === 'REJECTED' || result.outcome === 'FAILED' ? 'REJECTED' : 'APPROVED',
            outcome: result.outcome === 'REJECTED' || result.outcome === 'FAILED' ? 'REJECTED' : 'APPROVED',
            symbol: existing.asset,
            side: existing.action,
            quantity: existing.amount,
            price: existing.price,
            priceSource: 'on_chain',
            tradeId: idStr,
            txHash: result.hash,
            reason: result.reason,
            verification: {
              verified: true,
              source: 'AgentVault',
              details: 'Verified on-chain approveTrade receipt'
            }
          });
          return res.json({
            success: true,
            mode: 'VAULT',
            verifiedOnChain: true,
            txHash: result.hash
          });
        }
      }

      const syntheticTxHash = `0x${randomBytes(32).toString('hex')}`;
      const correlationId = existing.correlationId || generateCorrelationId();
      const approvedEvent = await eventListener.pushEventForUser(uid, {
        tradeId: idStr,
        timestamp: Date.now(),
        status: 'APPROVED',
        asset: existing.asset,
        action: existing.action,
        amount: existing.amount,
        price: existing.price,
        txHash: syntheticTxHash,
        reason: 'Off-chain simulated approval (not submitted on-chain)',
        mode: 'SIMULATED',
        verifiedOnChain: false,
        correlationId
      });

      await tryAppendBestEffortAudit({
        firebaseUid: uid,
        correlationId,
        actorType: 'WEB',
        mode: 'SIMULATED',
        eventType: 'SIMULATED_APPROVAL',
        status: 'APPROVED',
        outcome: 'APPROVED',
        symbol: existing.asset,
        side: existing.action,
        quantity: existing.amount,
        price: existing.price,
        priceSource: 'simulated',
        tradeId: idStr,
        txHash: syntheticTxHash,
        reason: 'Off-chain simulated approval (unverified; no on-chain vault tx)',
        verification: {
          verified: false,
          source: 'simulated',
          details: 'Off-chain synthetic txHash; not verified on-chain'
        }
      });

      res.json({
        success: true,
        mode: 'SIMULATED',
        simulated: true,
        verifiedOnChain: false,
        txHash: approvedEvent.txHash,
        event: approvedEvent
      });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to approve trade');
    }
  });

  app.post('/api/trade/reject', requireFirebaseAuth, async (req, res) => {
    try {
      const { tradeId, reason } = req.body || {};
      if (typeof tradeId !== 'string' && typeof tradeId !== 'number') {
        return res.status(400).json({ error: 'Valid tradeId required' });
      }
      const idStr = String(tradeId).trim();
      if (!idStr || idStr.length > 128) {
        return res.status(400).json({ error: 'Valid tradeId required' });
      }
      const uid = req.auth!.uid;
      const rejectReason =
        typeof reason === 'string' && reason.trim()
          ? reason.trim().slice(0, 200)
          : 'Manually rejected by owner';
      const existing = await repos.findTradeEventForUser(uid, idStr);
      if (!existing) {
        return res.status(404).json({ error: 'Pending trade not found' });
      }

      const isNumericId = /^\d+$/.test(idStr);
      if (isNumericId && (existing.mode === 'VAULT' || contractClient.vaultAddress)) {
        if (!isAuthorizedVaultOperator(uid)) {
          throw new ForbiddenError(
            'Forbidden: only VAULT_OWNER_UID may execute on-chain AgentVault rejections'
          );
        }
        if (contractClient.vaultAddress) {
          const result = await contractClient.rejectTrade(idStr, rejectReason);
          await tryAppendBestEffortAudit({
            firebaseUid: uid,
            correlationId: existing.correlationId || generateCorrelationId(),
            actorType: 'WEB',
            mode: 'VAULT',
            eventType: 'TRADE_REJECTED',
            status: 'REJECTED',
            outcome: 'REJECTED',
            symbol: existing.asset,
            side: existing.action,
            quantity: existing.amount,
            price: existing.price,
            priceSource: 'on_chain',
            tradeId: idStr,
            txHash: result.hash,
            reason: rejectReason,
            verification: {
              verified: true,
              source: 'AgentVault',
              details: 'Verified on-chain rejectTrade receipt'
            }
          });
          return res.json({
            success: true,
            mode: 'VAULT',
            verifiedOnChain: true,
            txHash: result.hash
          });
        }
      }

      const correlationId = existing.correlationId || generateCorrelationId();
      const rejectedEvent = await eventListener.pushEventForUser(uid, {
        tradeId: idStr,
        timestamp: Date.now(),
        status: 'REJECTED',
        asset: existing.asset,
        action: existing.action,
        amount: existing.amount,
        price: existing.price,
        reason: `${rejectReason} [SIMULATED off-chain]`,
        mode: 'SIMULATED',
        verifiedOnChain: false,
        correlationId
      });

      await tryAppendBestEffortAudit({
        firebaseUid: uid,
        correlationId,
        actorType: 'WEB',
        mode: 'SIMULATED',
        eventType: 'SIMULATED_REJECTION',
        status: 'REJECTED',
        outcome: 'REJECTED',
        symbol: existing.asset,
        side: existing.action,
        quantity: existing.amount,
        price: existing.price,
        priceSource: 'simulated',
        tradeId: idStr,
        reason: rejectReason,
        verification: {
          verified: false,
          source: 'simulated',
          details: 'Off-chain simulated rejection; not verified on-chain'
        }
      });

      res.json({
        success: true,
        mode: 'SIMULATED',
        simulated: true,
        verifiedOnChain: false,
        event: rejectedEvent
      });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to reject trade');
    }
  });

  // Emergency Kill Switch (toggle ON halts all trading, cancels open orders/strategies/paper positions; toggle OFF resumes)
  app.post('/api/kill-switch', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const body = req.body || {};
      const correlationId = generateCorrelationId();

      if (body.active === false || body.action === 'RESUME') {
        haltedUsers.delete(uid);
        eventListener.broadcastToUser(uid, 'KILL_SWITCH_STATE', { active: false });
        const resumeEvent = await eventListener.pushEventForUser(uid, {
          tradeId: `RES-${Date.now().toString().slice(-4)}`,
          timestamp: Date.now(),
          status: 'EXECUTED',
          asset: 'SYSTEM',
          action: 'BUY',
          amount: 0,
          price: 0,
          reason: 'Kill Switch disengaged. Manual & AI trading resumed.',
          mode: 'PAPER',
          correlationId
        });
        await tryAppendBestEffortAudit({
          firebaseUid: uid,
          correlationId,
          actorType: 'WEB',
          mode: 'PAPER',
          eventType: 'KILL_SWITCH_RESUMED',
          status: 'RESUMED',
          outcome: 'RESUMED',
          tradeId: resumeEvent.tradeId,
          reason: resumeEvent.reason
        });
        return res.json({
          success: true,
          active: false,
          deactivatedCount: 0,
          cancelledOrdersCount: 0,
          closedPositionsCount: 0,
          rejectedPendingCount: 0,
          event: resumeEvent
        });
      }

      const existingStrategies = await repos.listStrategiesByUid(uid);
      const existingVaultStrategies = existingStrategies.filter(
        (s) => s.executionMode === 'VAULT' && Boolean(s.vaultAddress)
      );
      if (existingVaultStrategies.length > 0 && !isAuthorizedVaultOperator(uid)) {
        throw new ForbiddenError(
          'Forbidden: only VAULT_OWNER_UID may execute on-chain AgentVault kill-switch'
        );
      }

      haltedUsers.add(uid);
      eventListener.broadcastToUser(uid, 'KILL_SWITCH_STATE', { active: true });

      const {
        deactivatedStrategies,
        deactivatedCount,
        cancelledOrdersCount,
        closedPositionsCount,
        rejectedPendingCount,
        portfolio: latestPortfolio
      } = await cancelUserTradesAndPositions({
        uid,
        targetSymbol: 'ALL',
        reasonPrefix: 'Kill Switch toggled',
        actorType: 'WEB',
        correlationId
      });

      const vaultStrategies = deactivatedStrategies.filter(
        (s) => s.executionMode === 'VAULT' && Boolean(s.vaultAddress)
      );
      const targetVault = isAuthorizedVaultOperator(uid)
        ? vaultStrategies[0]?.vaultAddress || contractClient.vaultAddress
        : null;

      if (targetVault) {
        const result = await contractClient.killSwitch(targetVault);
        await tryAppendBestEffortAudit({
          firebaseUid: uid,
          correlationId,
          actorType: 'WEB',
          mode: 'VAULT',
          eventType: 'KILL_SWITCH',
          status: 'KILLED',
          outcome: 'KILLED',
          txHash: result.hash,
          reason: `Emergency kill-switch halted ${deactivatedCount} strategy(ies), closed ${closedPositionsCount} position(s), cancelled ${cancelledOrdersCount} order(s)`,
          verification: {
            verified: true,
            source: 'AgentVault',
            details: 'Verified on-chain killSwitch tx'
          }
        });
        return res.json({
          success: true,
          active: true,
          deactivatedCount,
          cancelledOrdersCount,
          closedPositionsCount,
          rejectedPendingCount,
          ...(latestPortfolio ? { portfolio: latestPortfolio } : {}),
          txHash: result.hash
        });
      }

      const killEvent = await eventListener.pushEventForUser(uid, {
        tradeId: `KILL-${Date.now().toString().slice(-4)}`,
        timestamp: Date.now(),
        status: 'KILLED',
        asset: 'ETH/USDC',
        action: 'BUY',
        amount: 0,
        price: 0,
        reason: `Kill Switch toggled: halted ${deactivatedCount} rule(s), closed ${closedPositionsCount} position(s), cancelled ${cancelledOrdersCount} order(s).`,
        mode: 'PAPER',
        correlationId
      });

      await tryAppendBestEffortAudit({
        firebaseUid: uid,
        correlationId,
        actorType: 'WEB',
        mode: 'PAPER',
        eventType: 'KILL_SWITCH',
        status: 'KILLED',
        outcome: 'KILLED',
        tradeId: killEvent.tradeId,
        reason: killEvent.reason
      });

      res.json({
        success: true,
        active: true,
        deactivatedCount,
        cancelledOrdersCount,
        closedPositionsCount,
        rejectedPendingCount,
        ...(latestPortfolio ? { portfolio: latestPortfolio } : {}),
        event: killEvent
      });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to execute kill switch');
    }
  });

  // Simulate trade event (strictly Firebase-only; gated behind ENABLE_SIMULATION_ENDPOINTS)
  app.post('/api/simulate-trade', requireFirebaseAuth, async (req, res) => {
    try {
      if (!simulationEndpointsEnabled) {
        return res.status(403).json({ error: 'Simulation endpoints are disabled on this server.' });
      }
      const uid = req.auth!.uid;
      const { amount, price, status, reason, action } = req.body || {};
      const parsedAmount = amount === undefined ? 0.4 : Number(amount);
      const parsedPrice = price === undefined ? priceFeed.getCurrentPrice() : Number(price);
      if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({ error: 'amount must be a positive number' });
      }
      if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
        return res.status(400).json({ error: 'price must be a positive number' });
      }
      const allowedStatuses = new Set(['EXECUTED', 'PENDING_APPROVAL', 'REJECTED', 'ATTEMPTED', 'KILLED']);
      const simStatus = typeof status === 'string' && allowedStatuses.has(status) ? status : 'EXECUTED';
      const simAction: 'BUY' | 'SELL' = action === 'SELL' ? 'SELL' : 'BUY';
      const syntheticTxHash = `0x${randomBytes(32).toString('hex')}`;
      const correlationId = generateCorrelationId();
      const simReason =
        typeof reason === 'string' && reason.trim()
          ? `[SIMULATED] ${reason.trim().slice(0, 200)}`
          : '[SIMULATED] Off-chain demo trade event (unverified)';

      const simulated = await eventListener.pushEventForUser(uid, {
        tradeId: `SIM-${Date.now().toString().slice(-4)}`,
        timestamp: Date.now(),
        status: simStatus as 'EXECUTED' | 'PENDING_APPROVAL' | 'REJECTED' | 'ATTEMPTED' | 'KILLED',
        asset: 'ETH/USDC',
        action: simAction,
        amount: parsedAmount,
        price: parsedPrice,
        txHash: syntheticTxHash,
        reason: simReason,
        mode: 'SIMULATED',
        verifiedOnChain: false,
        correlationId
      });

      await tryAppendBestEffortAudit({
        firebaseUid: uid,
        correlationId,
        actorType: 'WEB',
        mode: 'SIMULATED',
        eventType: 'SIMULATED_EVENT',
        status: simStatus,
        outcome: simStatus,
        symbol: simulated.asset,
        side: simulated.action,
        quantity: simulated.amount,
        price: simulated.price,
        priceSource: 'simulated',
        tradeId: simulated.tradeId,
        txHash: syntheticTxHash,
        reason: simReason,
        verification: {
          verified: false,
          source: 'simulated',
          details: 'Synthetic simulated trade event; not verified on-chain'
        },
        timestamp: simulated.timestamp
      });

      res.json({
        success: true,
        simulated: true,
        mode: 'SIMULATED',
        verifiedOnChain: false,
        event: simulated
      });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to simulate trade');
    }
  });

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof CorsOriginError) {
      res.status(403).json({ error: 'Origin not allowed by CORS policy' });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Invalid JSON request body' });
      return;
    }
    if (res.headersSent) {
      next(err);
      return;
    }
    console.error('[agent-runner] Unhandled Express error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
