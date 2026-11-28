import type { AgentConfig, TriggerCondition } from '../../shared/types/agentConfig.js';
import type { ContractClient } from './contractClient.js';
import type { PriceTick } from './priceFeed.js';
import type { MatchingEngine } from './orderbook/matchingEngine.js';

export interface EvaluationResult {
  firebaseUid: string;
  triggered: boolean;
  reason: string;
  action?: 'BUY' | 'SELL';
  amount?: number;
  price?: number;
  txHash?: string;
  fillsCount?: number;
  error?: string;
}

export class RuleEngine {
  private userConfigs = new Map<string, AgentConfig>();
  private contractClient: ContractClient;
  private matchingEngine: MatchingEngine;
  private lastTriggeredByUid = new Map<string, number>();
  private inFlightUids = new Set<string>();
  private cooldownMs = 5000;

  constructor(contractClient: ContractClient, matchingEngine: MatchingEngine) {
    this.contractClient = contractClient;
    this.matchingEngine = matchingEngine;
  }

  public getUserConfig(uid: string): AgentConfig | undefined {
    return this.userConfigs.get(uid);
  }

  public setUserConfig(uid: string, config: AgentConfig): AgentConfig {
    this.userConfigs.set(uid, config);
    if (config.vaultAddress) {
      this.contractClient.setVaultAddress(config.vaultAddress);
    }
    return config;
  }

  public removeUserConfig(uid: string): void {
    this.userConfigs.delete(uid);
    this.lastTriggeredByUid.delete(uid);
    this.inFlightUids.delete(uid);
  }

  public getActiveAssetPairs(): string[] {
    const pairs = new Set<string>();
    for (const config of this.userConfigs.values()) {
      if (config.active) {
        const raw = (config.trigger?.asset || config.assetPair || 'ETH/USDC').trim().toUpperCase();
        pairs.add(raw.replace('_', '/'));
      }
    }
    return Array.from(pairs);
  }

  public async evaluateAll(tick: PriceTick): Promise<EvaluationResult[]> {
    const results: EvaluationResult[] = [];
    for (const [uid, config] of this.userConfigs.entries()) {
      const result = await this.evaluateForUser(uid, config, tick);
      if (result.triggered) {
        results.push(result);
      }
    }
    return results;
  }

  private async evaluateForUser(
    uid: string,
    config: AgentConfig,
    tick: PriceTick
  ): Promise<EvaluationResult> {
    if (!config.active) {
      return { firebaseUid: uid, triggered: false, reason: 'agent disabled' };
    }

    const now = Date.now();
    const lastTriggeredAt = this.lastTriggeredByUid.get(uid) || 0;
    if (now - lastTriggeredAt < this.cooldownMs) {
      return { firebaseUid: uid, triggered: false, reason: 'cooldown' };
    }

    if (this.inFlightUids.has(uid)) {
      return { firebaseUid: uid, triggered: false, reason: 'in-flight' };
    }

    const trigger = config.trigger;
    const configAsset = (trigger?.asset || config.assetPair || 'ETH/USDC')
      .replace('_', '/')
      .toUpperCase();
    const tickAsset = (tick.asset || 'ETH/USDC').replace('_', '/').toUpperCase();
    if (configAsset !== tickAsset) {
      return {
        firebaseUid: uid,
        triggered: false,
        reason: `tick ${tickAsset} does not match strategy pair ${configAsset}`
      };
    }

    const isTriggerMet = this.checkTrigger(tick.price, trigger);
    if (!isTriggerMet) {
      return {
        firebaseUid: uid,
        triggered: false,
        reason: `price ${tick.price} outside trigger (${trigger.type} ${trigger.targetPrice})`
      };
    }

    this.inFlightUids.add(uid);
    this.lastTriggeredByUid.set(uid, now);
    console.log(
      `[rule-engine] trigger fired for user ${uid.slice(0, 6)}...: ${tick.price} matched ${trigger.type} $${trigger.targetPrice}`
    );

    try {
      let txHash: string | undefined;

      if (this.contractClient.vaultAddress) {
        const result = await this.contractClient.submitTrade(
          config.tradeAmount,
          tick.price
        );
        txHash = result.hash;
      }

      const { fills } = this.matchingEngine.createOrder({
        userId: uid,
        symbol: config.assetPair || 'ETH/USDC',
        side: config.action,
        type: 'MARKET',
        quantity: config.tradeAmount
      });

      try {
        const { logTradeToHederaHCS } = await import('./hederaClient.js');
        await logTradeToHederaHCS({
          tradeId: Date.now(),
          symbol: config.assetPair,
          side: config.action,
          amount: config.tradeAmount,
          price: tick.price,
          status: 'EXECUTED',
          timestamp: Date.now()
        });
      } catch (hcsErr) {
        console.warn('[rule-engine] Hedera HCS background log warning:', (hcsErr as Error).message);
      }

      return {
        firebaseUid: uid,
        triggered: true,
        reason: txHash ? 'submitted on-chain and matched in orderbook' : 'matched in orderbook',
        action: config.action,
        amount: config.tradeAmount,
        price: tick.price,
        txHash,
        fillsCount: fills.length
      };
    } catch (err) {
      const errorMsg = (err as Error).message;
      console.error('[rule-engine] trade submission failed:', errorMsg);
      return {
        firebaseUid: uid,
        triggered: true,
        reason: 'reverted on-chain',
        action: config.action,
        amount: config.tradeAmount,
        price: tick.price,
        error: errorMsg
      };
    } finally {
      this.inFlightUids.delete(uid);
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
