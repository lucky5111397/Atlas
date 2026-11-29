import type { AgentConfig, TriggerCondition } from '../../shared/types/agentConfig.js';
import type { ContractClient } from './contractClient.js';
import type { PriceTick } from './priceFeed.js';
import type { MatchingEngine } from './orderbook/matchingEngine.js';
import { generateCorrelationId } from './db/paperPreviewRepository.js';

export interface EvaluationResult {
  firebaseUid: string;
  strategyId: string;
  strategyName?: string;
  executionMode: 'PAPER' | 'VAULT';
  correlationId?: string;
  triggered: boolean;
  outcome?: 'EXECUTED' | 'PENDING_APPROVAL' | 'REJECTED' | 'FAILED';
  tradeId?: string;
  reason: string;
  action?: 'BUY' | 'SELL';
  amount?: number;
  price?: number;
  txHash?: string;
  fillsCount?: number;
  error?: string;
}

export class RuleEngine {
  private userConfigs = new Map<string, Map<string, AgentConfig>>();
  private contractClient: ContractClient;
  private matchingEngine: MatchingEngine;
  private lastTriggeredByKey = new Map<string, number>();
  private inFlightKeys = new Set<string>();
  private cooldownMs = 5000;

  constructor(contractClient: ContractClient, matchingEngine: MatchingEngine) {
    this.contractClient = contractClient;
    this.matchingEngine = matchingEngine;
  }

  public getUserConfig(uid: string): AgentConfig | undefined {
    const strategies = this.userConfigs.get(uid);
    if (!strategies || strategies.size === 0) return undefined;
    for (const cfg of strategies.values()) {
      if (cfg.active) return cfg;
    }
    return strategies.values().next().value;
  }

  public getUserConfigs(uid: string): AgentConfig[] {
    const strategies = this.userConfigs.get(uid);
    return strategies ? Array.from(strategies.values()) : [];
  }

  public getStrategyConfig(uid: string, strategyId: string): AgentConfig | undefined {
    return this.userConfigs.get(uid)?.get(strategyId);
  }

  public setUserConfig(uid: string, config: AgentConfig): AgentConfig {
    const strategyId = config.id?.trim() || 'default';
    let userMap = this.userConfigs.get(uid);
    if (!userMap) {
      userMap = new Map<string, AgentConfig>();
      this.userConfigs.set(uid, userMap);
    }

    const executionMode: 'PAPER' | 'VAULT' =
      config.executionMode === 'PAPER'
        ? 'PAPER'
        : config.executionMode === 'VAULT'
          ? 'VAULT'
          : config.vaultAddress && config.vaultAddress.trim()
            ? 'VAULT'
            : 'PAPER';

    const stored: AgentConfig = {
      ...config,
      id: strategyId,
      executionMode,
      vaultAddress: executionMode === 'PAPER' ? '' : (config.vaultAddress ?? '').trim()
    };

    userMap.set(strategyId, stored);
    return stored;
  }

  public removeStrategy(uid: string, strategyId: string): boolean {
    const userMap = this.userConfigs.get(uid);
    if (!userMap) return false;
    const deleted = userMap.delete(strategyId);
    const key = `${uid}:${strategyId}`;
    this.lastTriggeredByKey.delete(key);
    this.inFlightKeys.delete(key);
    if (userMap.size === 0) {
      this.userConfigs.delete(uid);
    }
    return deleted;
  }

  public deactivateAllForUser(uid: string): AgentConfig[] {
    const userMap = this.userConfigs.get(uid);
    if (!userMap) return [];
    const updated: AgentConfig[] = [];
    for (const [strategyId, cfg] of userMap.entries()) {
      const next: AgentConfig = { ...cfg, active: false };
      userMap.set(strategyId, next);
      updated.push(next);
    }
    return updated;
  }

  public removeUserConfig(uid: string): void {
    const userMap = this.userConfigs.get(uid);
    if (userMap) {
      for (const strategyId of userMap.keys()) {
        const key = `${uid}:${strategyId}`;
        this.lastTriggeredByKey.delete(key);
        this.inFlightKeys.delete(key);
      }
    }
    this.userConfigs.delete(uid);
  }

  public getActiveAssetPairs(): string[] {
    const pairs = new Set<string>();
    for (const userMap of this.userConfigs.values()) {
      for (const config of userMap.values()) {
        if (config.active) {
          const raw = (config.trigger?.asset || config.assetPair || 'ETH/USDC')
            .trim()
            .toUpperCase();
          pairs.add(raw.replace('_', '/'));
        }
      }
    }
    return Array.from(pairs);
  }

  public async evaluateAll(tick: PriceTick): Promise<EvaluationResult[]> {
    const results: EvaluationResult[] = [];
    for (const [uid, userMap] of this.userConfigs.entries()) {
      for (const [strategyId, config] of userMap.entries()) {
        const result = await this.evaluateForStrategy(uid, strategyId, config, tick);
        if (result.triggered) {
          results.push(result);
        }
      }
    }
    return results;
  }

  private async evaluateForStrategy(
    uid: string,
    strategyId: string,
    config: AgentConfig,
    tick: PriceTick
  ): Promise<EvaluationResult> {
    const executionMode: 'PAPER' | 'VAULT' =
      config.executionMode === 'PAPER' || !config.vaultAddress?.trim() ? 'PAPER' : 'VAULT';

    if (!config.active) {
      return {
        firebaseUid: uid,
        strategyId,
        strategyName: config.name,
        executionMode,
        triggered: false,
        reason: 'agent disabled'
      };
    }

    const key = `${uid}:${strategyId}`;
    const now = Date.now();
    const lastTriggeredAt = this.lastTriggeredByKey.get(key) || 0;
    if (now - lastTriggeredAt < this.cooldownMs) {
      return {
        firebaseUid: uid,
        strategyId,
        strategyName: config.name,
        executionMode,
        triggered: false,
        reason: 'cooldown'
      };
    }

    if (this.inFlightKeys.has(key)) {
      return {
        firebaseUid: uid,
        strategyId,
        strategyName: config.name,
        executionMode,
        triggered: false,
        reason: 'in-flight'
      };
    }

    const trigger = config.trigger;
    const configAsset = (trigger?.asset || config.assetPair || 'ETH/USDC')
      .replace('_', '/')
      .toUpperCase();
    const tickAsset = (tick.asset || 'ETH/USDC').replace('_', '/').toUpperCase();
    if (configAsset !== tickAsset) {
      return {
        firebaseUid: uid,
        strategyId,
        strategyName: config.name,
        executionMode,
        triggered: false,
        reason: `tick ${tickAsset} does not match strategy pair ${configAsset}`
      };
    }

    const isTriggerMet = this.checkTrigger(tick.price, trigger);
    if (!isTriggerMet) {
      return {
        firebaseUid: uid,
        strategyId,
        strategyName: config.name,
        executionMode,
        triggered: false,
        reason: `price ${tick.price} outside trigger (${trigger.type} ${trigger.targetPrice})`
      };
    }

    this.inFlightKeys.add(key);
    this.lastTriggeredByKey.set(key, now);
    const correlationId = generateCorrelationId();
    console.log(
      `[rule-engine] trigger fired for user ${uid.slice(0, 6)}... strategy ${strategyId} (${executionMode}): ${tick.price} matched ${trigger.type} $${trigger.targetPrice}`
    );

    try {
      let txHash: string | undefined;
      let vaultTradeId: string | undefined;

      if (executionMode === 'VAULT') {
        const vaultAddr = config.vaultAddress?.trim() || undefined;
        const vaultResult = await this.contractClient.submitTrade(
          config.tradeAmount,
          tick.price,
          undefined,
          vaultAddr
        );
        txHash = vaultResult.hash;
        vaultTradeId = vaultResult.tradeId;

        if (vaultResult.outcome === 'PENDING_APPROVAL') {
          return {
            firebaseUid: uid,
            strategyId,
            strategyName: config.name,
            executionMode,
            correlationId,
            triggered: true,
            outcome: 'PENDING_APPROVAL',
            tradeId: vaultTradeId,
            reason: 'Pending owner approval on-chain',
            action: config.action,
            amount: config.tradeAmount,
            price: tick.price,
            txHash
          };
        }

        if (vaultResult.outcome === 'REJECTED' || vaultResult.outcome === 'FAILED') {
          return {
            firebaseUid: uid,
            strategyId,
            strategyName: config.name,
            executionMode,
            correlationId,
            triggered: true,
            outcome: 'REJECTED',
            tradeId: vaultTradeId,
            reason: vaultResult.reason || 'Rejected by AgentVault',
            action: config.action,
            amount: config.tradeAmount,
            price: tick.price,
            txHash,
            error: vaultResult.reason || 'Rejected by AgentVault'
          };
        }
      }

      let fillsCount = 0;
      const normalizedPair = (config.assetPair || 'ETH/USDC').replace('_', '/').toUpperCase();
      if (normalizedPair === this.matchingEngine.symbol) {
        const { fills } = this.matchingEngine.createOrder({
          userId: uid,
          symbol: normalizedPair,
          side: config.action,
          type: 'MARKET',
          quantity: config.tradeAmount
        });
        fillsCount = fills.length;
      }

      if (executionMode === 'VAULT') {
        try {
          const { logTradeToHederaHCS } = await import('./hederaClient.js');
          await logTradeToHederaHCS({
            tradeId: vaultTradeId || Date.now(),
            symbol: config.assetPair,
            side: config.action,
            amount: config.tradeAmount,
            price: tick.price,
            status: 'EXECUTED',
            timestamp: Date.now()
          });
        } catch (hcsErr) {
          console.warn(
            '[rule-engine] Hedera HCS background log warning:',
            (hcsErr as Error).message
          );
        }
      }

      return {
        firebaseUid: uid,
        strategyId,
        strategyName: config.name,
        executionMode,
        correlationId,
        triggered: true,
        outcome: 'EXECUTED',
        tradeId: vaultTradeId,
        reason: txHash
          ? 'executed on-chain and matched in orderbook'
          : fillsCount > 0
            ? 'paper rule triggered and matched in orderbook'
            : 'paper rule triggered',
        action: config.action,
        amount: config.tradeAmount,
        price: tick.price,
        txHash,
        fillsCount
      };
    } catch (err) {
      const errorMsg = (err as Error).message;
      console.error('[rule-engine] trade submission failed:', errorMsg);
      return {
        firebaseUid: uid,
        strategyId,
        strategyName: config.name,
        executionMode,
        correlationId,
        triggered: true,
        outcome: 'FAILED',
        reason: executionMode === 'VAULT' ? 'reverted on-chain' : 'paper rule execution failed',
        action: config.action,
        amount: config.tradeAmount,
        price: tick.price,
        error: errorMsg
      };
    } finally {
      this.inFlightKeys.delete(key);
    }
  }

  private checkTrigger(currentPrice: number, trigger: TriggerCondition): boolean {
    if (trigger.type === 'PRICE_BELOW') {
      return currentPrice <= trigger.targetPrice;
    }
    if (trigger.type === 'PRICE_ABOVE') {
      return currentPrice >= trigger.targetPrice;
    }
    return false;
  }
}
