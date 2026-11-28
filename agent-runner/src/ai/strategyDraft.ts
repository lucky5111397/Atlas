import {
  AmdTokenLabError,
  createAmdTokenLabClient,
  type AmdTokenLabClient,
  type ChatCompletionMessage
} from './amdTokenLabClient.js';

export type StrategyDraftField =
  | 'assetPair'
  | 'action'
  | 'trigger.type'
  | 'trigger.targetPrice'
  | 'tradeAmount'
  | 'spendingCap.maxPerTradeSpend'
  | 'spendingCap.maxTotalSpend'
  | 'approvalThreshold.thresholdAmount';

export interface StrategyDraftReadyConfig {
  name: string;
  assetPair: 'ETH/USDC';
  action: 'BUY' | 'SELL';
  trigger: {
    asset: 'ETH/USDC';
    type: 'PRICE_BELOW' | 'PRICE_ABOVE';
    targetPrice: number;
  };
  tradeAmount: number;
  spendingCap: {
    maxTotalSpend: number;
    maxPerTradeSpend: number;
    currentTotalSpend: 0;
  };
  approvalThreshold: {
    thresholdAmount: number;
  };
  active: false;
}

export interface PartialStrategyDraft {
  name?: string;
  assetPair?: 'ETH/USDC';
  action?: 'BUY' | 'SELL';
  trigger?: {
    asset?: 'ETH/USDC';
    type?: 'PRICE_BELOW' | 'PRICE_ABOVE';
    targetPrice?: number;
  };
  tradeAmount?: number;
  spendingCap?: {
    maxTotalSpend?: number;
    maxPerTradeSpend?: number;
    currentTotalSpend?: 0;
  };
  approvalThreshold?: {
    thresholdAmount?: number;
  };
  active: false;
}

export type StrategyDraftResponse =
  | {
      status: 'draft_ready';
      draft: StrategyDraftReadyConfig;
      summary: string;
    }
  | {
      status: 'needs_input';
      question: string;
      missingFields: StrategyDraftField[];
      draft?: PartialStrategyDraft;
      summary?: string;
    };

const VALID_FIELDS = new Set<StrategyDraftField>([
  'assetPair',
  'action',
  'trigger.type',
  'trigger.targetPrice',
  'tradeAmount',
  'spendingCap.maxPerTradeSpend',
  'spendingCap.maxTotalSpend',
  'approvalThreshold.thresholdAmount'
]);

const MAX_PROMPT_LENGTH = 2000;

const SYSTEM_PROMPT = `You are Atlas's Strategy Draft Assistant. Convert the user's English or Hinglish trading instruction into a validated JSON strategy preview for Atlas.

Atlas Strategy Schema & Rules:
1. Supported assetPair: ONLY "ETH/USDC". If the user asks for any other asset/pair (e.g. BTC, SOL, ETH/USDT), do NOT coerce it; return status "needs_input" with "assetPair" in missingFields and explain that Atlas automated rules currently support only ETH/USDC.
2. action: "BUY" or "SELL".
3. trigger.asset: "ETH/USDC"
4. trigger.type:
   - "PRICE_BELOW" = triggers when market price is AT OR BELOW trigger.targetPrice (inclusive <=; e.g., "drops to 3000", "3,000 USDC ya usse neeche aaye", "<= 3000").
   - "PRICE_ABOVE" = triggers when market price is AT OR ABOVE trigger.targetPrice (inclusive >=; e.g., "rises to 3500", "3500 ke upar jaye", ">= 3500").
5. Units:
   - trigger.targetPrice is in USDC (positive number).
   - tradeAmount is in ETH (positive number).
   - spendingCap.maxPerTradeSpend is in ETH (positive number, must be >= tradeAmount).
   - spendingCap.maxTotalSpend is in ETH (positive number, must be >= maxPerTradeSpend).
   - approvalThreshold.thresholdAmount is in ETH (non-negative number >= 0; trades exceeding this amount pause for manual owner approval).
6. NEVER invent or assume default values for any missing or ambiguous field (do NOT supply defaults like 5, 1.5, 0.5, etc.). Every parameter must come explicitly from the user's prompt.
7. Output ONLY a single raw JSON object matching ONE of these two shapes (no markdown, no extra commentary):

Shape A (ONLY when ALL required fields are explicitly provided and unambiguous):
{
  "status": "draft_ready",
  "summary": "Short human-readable summary of the rule and caps.",
  "draft": {
    "name": "Short descriptive strategy name",
    "assetPair": "ETH/USDC",
    "action": "BUY" | "SELL",
    "trigger": {
      "asset": "ETH/USDC",
      "type": "PRICE_BELOW" | "PRICE_ABOVE",
      "targetPrice": number
    },
    "tradeAmount": number,
    "spendingCap": {
      "maxPerTradeSpend": number,
      "maxTotalSpend": number,
      "currentTotalSpend": 0
    },
    "approvalThreshold": {
      "thresholdAmount": number
    },
    "active": false
  }
}

Shape B (whenever ANY required field is missing, ambiguous, or unsupported):
{
  "status": "needs_input",
  "question": "Clear follow-up question asking specifically for the missing or ambiguous settings.",
  "missingFields": ["spendingCap.maxPerTradeSpend", "..."],
  "summary": "Brief summary of what was understood so far.",
  "draft": {
    // Include ONLY fields unambiguously stated by the user; omit missing ones
    "active": false
  }
}

Allowed missingFields values:
"assetPair", "action", "trigger.type", "trigger.targetPrice", "tradeAmount", "spendingCap.maxPerTradeSpend", "spendingCap.maxTotalSpend", "approvalThreshold.thresholdAmount".`;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function normalizeEthUsdcPair(raw: unknown): 'ETH/USDC' | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace(/[\s_-]+/g, '/');
  return cleaned === 'ETH/USDC' ? 'ETH/USDC' : null;
}

function invalidProviderOutput(message: string): AmdTokenLabError {
  return new AmdTokenLabError('INVALID_PROVIDER_OUTPUT', 502, message);
}

export function validatePromptInput(body: unknown): string {
  if (!isPlainObject(body) || typeof body.prompt !== 'string') {
    throw new AmdTokenLabError(
      'INVALID_INPUT',
      400,
      'Request body must contain a string "prompt" field.'
    );
  }

  const prompt = body.prompt.trim();
  if (!prompt) {
    throw new AmdTokenLabError('INVALID_INPUT', 400, 'Prompt cannot be empty.');
  }

  if (prompt.length > MAX_PROMPT_LENGTH) {
    throw new AmdTokenLabError(
      'INVALID_INPUT',
      400,
      `Prompt must be ${MAX_PROMPT_LENGTH} characters or fewer.`
    );
  }

  return prompt;
}

export function extractJsonFromCompletion(rawText: string): unknown {
  let cleaned = rawText.replace(/<thought>[\s\S]*?<\/thought>/gi, '').trim();

  const fenceMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const slice = cleaned.slice(firstBrace, lastBrace + 1);
      try {
        return JSON.parse(slice);
      } catch {
        // Fall through to structured error
      }
    }
    throw invalidProviderOutput('Model completion did not contain valid JSON.');
  }
}

function validatePartialDraft(
  rawDraft: unknown,
  allowOmitUnsupportedPair = false
): PartialStrategyDraft {
  if (!isPlainObject(rawDraft)) {
    throw invalidProviderOutput('Model "draft" must be an object.');
  }

  const result: PartialStrategyDraft = { active: false };

  if (rawDraft.name !== undefined) {
    if (typeof rawDraft.name !== 'string' || !rawDraft.name.trim()) {
      throw invalidProviderOutput('Model "draft.name" must be a non-empty string.');
    }
    result.name = rawDraft.name.trim().slice(0, 80);
  }

  if (rawDraft.assetPair !== undefined) {
    const pair = normalizeEthUsdcPair(rawDraft.assetPair);
    if (!pair) {
      if (!allowOmitUnsupportedPair) {
        throw invalidProviderOutput('Model "draft.assetPair" must be "ETH/USDC" when present.');
      }
    } else {
      result.assetPair = pair;
    }
  }

  if (rawDraft.action !== undefined) {
    if (rawDraft.action !== 'BUY' && rawDraft.action !== 'SELL') {
      throw invalidProviderOutput('Model "draft.action" must be "BUY" or "SELL".');
    }
    result.action = rawDraft.action;
  }

  if (rawDraft.tradeAmount !== undefined) {
    if (!isPositiveFiniteNumber(rawDraft.tradeAmount)) {
      throw invalidProviderOutput('Model "draft.tradeAmount" must be a positive number.');
    }
    result.tradeAmount = rawDraft.tradeAmount;
  }

  if (rawDraft.trigger !== undefined) {
    if (!isPlainObject(rawDraft.trigger)) {
      throw invalidProviderOutput('Model "draft.trigger" must be an object.');
    }
    const trigger: NonNullable<PartialStrategyDraft['trigger']> = {};

    if (rawDraft.trigger.asset !== undefined) {
      const pair = normalizeEthUsdcPair(rawDraft.trigger.asset);
      if (!pair) {
        if (!allowOmitUnsupportedPair) {
          throw invalidProviderOutput('Model "draft.trigger.asset" must be "ETH/USDC".');
        }
      } else {
        trigger.asset = pair;
      }
    }

    if (rawDraft.trigger.type !== undefined) {
      if (rawDraft.trigger.type !== 'PRICE_BELOW' && rawDraft.trigger.type !== 'PRICE_ABOVE') {
        throw invalidProviderOutput(
          'Model "draft.trigger.type" must be "PRICE_BELOW" or "PRICE_ABOVE".'
        );
      }
      trigger.type = rawDraft.trigger.type;
    }

    if (rawDraft.trigger.targetPrice !== undefined) {
      if (!isPositiveFiniteNumber(rawDraft.trigger.targetPrice)) {
        throw invalidProviderOutput(
          'Model "draft.trigger.targetPrice" must be a positive number.'
        );
      }
      trigger.targetPrice = rawDraft.trigger.targetPrice;
    }

    if (Object.keys(trigger).length > 0) {
      if (result.assetPair && !trigger.asset) {
        trigger.asset = result.assetPair;
      }
      result.trigger = trigger;
    }
  }

  if (rawDraft.spendingCap !== undefined) {
    if (!isPlainObject(rawDraft.spendingCap)) {
      throw invalidProviderOutput('Model "draft.spendingCap" must be an object.');
    }
    const spendingCap: NonNullable<PartialStrategyDraft['spendingCap']> = {};

    if (rawDraft.spendingCap.maxPerTradeSpend !== undefined) {
      if (!isPositiveFiniteNumber(rawDraft.spendingCap.maxPerTradeSpend)) {
        throw invalidProviderOutput(
          'Model "draft.spendingCap.maxPerTradeSpend" must be a positive number.'
        );
      }
      spendingCap.maxPerTradeSpend = rawDraft.spendingCap.maxPerTradeSpend;
    }

    if (rawDraft.spendingCap.maxTotalSpend !== undefined) {
      if (!isPositiveFiniteNumber(rawDraft.spendingCap.maxTotalSpend)) {
        throw invalidProviderOutput(
          'Model "draft.spendingCap.maxTotalSpend" must be a positive number.'
        );
      }
      spendingCap.maxTotalSpend = rawDraft.spendingCap.maxTotalSpend;
    }

    if (Object.keys(spendingCap).length > 0) {
      spendingCap.currentTotalSpend = 0;
      result.spendingCap = spendingCap;
    }
  }

  if (rawDraft.approvalThreshold !== undefined) {
    if (!isPlainObject(rawDraft.approvalThreshold)) {
      throw invalidProviderOutput('Model "draft.approvalThreshold" must be an object.');
    }
    if (rawDraft.approvalThreshold.thresholdAmount !== undefined) {
      if (!isNonNegativeFiniteNumber(rawDraft.approvalThreshold.thresholdAmount)) {
        throw invalidProviderOutput(
          'Model "draft.approvalThreshold.thresholdAmount" must be a non-negative number.'
        );
      }
      result.approvalThreshold = {
        thresholdAmount: rawDraft.approvalThreshold.thresholdAmount
      };
    }
  }

  return result;
}

export function validateModelStrategyDraft(rawParsed: unknown): StrategyDraftResponse {
  if (!isPlainObject(rawParsed)) {
    throw invalidProviderOutput('Model output must be a JSON object.');
  }

  const status = rawParsed.status;
  if (status !== 'draft_ready' && status !== 'needs_input') {
    throw invalidProviderOutput('Model output "status" must be "draft_ready" or "needs_input".');
  }

  if (status === 'needs_input') {
    if (typeof rawParsed.question !== 'string' || !rawParsed.question.trim()) {
      throw invalidProviderOutput('Model "needs_input" response requires a non-empty "question".');
    }

    if (!Array.isArray(rawParsed.missingFields) || rawParsed.missingFields.length === 0) {
      throw invalidProviderOutput(
        'Model "needs_input" response requires a non-empty "missingFields" array.'
      );
    }

    const dedupedFields: StrategyDraftField[] = [];
    for (const field of rawParsed.missingFields) {
      if (typeof field !== 'string' || !VALID_FIELDS.has(field as StrategyDraftField)) {
        throw invalidProviderOutput(`Model returned unsupported missingField: ${String(field)}`);
      }
      if (!dedupedFields.includes(field as StrategyDraftField)) {
        dedupedFields.push(field as StrategyDraftField);
      }
    }

    const response: StrategyDraftResponse = {
      status: 'needs_input',
      question: rawParsed.question.trim(),
      missingFields: dedupedFields
    };

    if (rawParsed.draft !== undefined) {
      response.draft = validatePartialDraft(
        rawParsed.draft,
        dedupedFields.includes('assetPair')
      );
    }

    if (typeof rawParsed.summary === 'string' && rawParsed.summary.trim()) {
      response.summary = rawParsed.summary.trim();
    }

    return response;
  }

  // status === 'draft_ready'
  if (typeof rawParsed.summary !== 'string' || !rawParsed.summary.trim()) {
    throw invalidProviderOutput('Model "draft_ready" response requires a non-empty "summary".');
  }

  const partial = validatePartialDraft(rawParsed.draft);
  const missing: StrategyDraftField[] = [];
  if (!partial.assetPair) missing.push('assetPair');
  if (!partial.action) missing.push('action');
  if (!partial.trigger?.type) missing.push('trigger.type');
  if (!partial.trigger?.targetPrice) missing.push('trigger.targetPrice');
  if (!partial.tradeAmount) missing.push('tradeAmount');
  if (!partial.spendingCap?.maxPerTradeSpend) missing.push('spendingCap.maxPerTradeSpend');
  if (!partial.spendingCap?.maxTotalSpend) missing.push('spendingCap.maxTotalSpend');
  if (partial.approvalThreshold?.thresholdAmount === undefined) {
    missing.push('approvalThreshold.thresholdAmount');
  }

  if (missing.length > 0) {
    throw invalidProviderOutput(
      `Model returned draft_ready while omitting required fields: ${missing.join(', ')}`
    );
  }

  const assetPair = partial.assetPair!;
  const action = partial.action!;
  const triggerType = partial.trigger!.type!;
  const targetPrice = partial.trigger!.targetPrice!;
  const tradeAmount = partial.tradeAmount!;
  const maxPerTradeSpend = partial.spendingCap!.maxPerTradeSpend!;
  const maxTotalSpend = partial.spendingCap!.maxTotalSpend!;
  const thresholdAmount = partial.approvalThreshold!.thresholdAmount!;

  const normalizedDraft: StrategyDraftReadyConfig = {
    name:
      partial.name ||
      `${assetPair} ${action} ${triggerType === 'PRICE_BELOW' ? '<=' : '>='} $${targetPrice}`,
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
      currentTotalSpend: 0
    },
    approvalThreshold: {
      thresholdAmount
    },
    active: false
  };

  if (tradeAmount > maxPerTradeSpend || maxPerTradeSpend > maxTotalSpend) {
    const conflictingFields: StrategyDraftField[] = [];
    if (tradeAmount > maxPerTradeSpend) {
      conflictingFields.push('spendingCap.maxPerTradeSpend', 'tradeAmount');
    }
    if (maxPerTradeSpend > maxTotalSpend) {
      conflictingFields.push('spendingCap.maxTotalSpend', 'spendingCap.maxPerTradeSpend');
    }

    return {
      status: 'needs_input',
      question: `Your caps conflict with the order size (tradeAmount=${tradeAmount} ETH, maxPerTradeSpend=${maxPerTradeSpend} ETH, maxTotalSpend=${maxTotalSpend} ETH). Ensure tradeAmount <= maxPerTradeSpend <= maxTotalSpend—what values would you like to use?`,
      missingFields: Array.from(new Set(conflictingFields)),
      draft: normalizedDraft,
      summary: rawParsed.summary.trim()
    };
  }

  return {
    status: 'draft_ready',
    draft: normalizedDraft,
    summary: rawParsed.summary.trim()
  };
}

export function buildStrategyDraftMessages(prompt: string): ChatCompletionMessage[] {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: prompt }
  ];
}

export type StrategyDraftGenerator = (body: unknown) => Promise<StrategyDraftResponse>;

export function createStrategyDraftGenerator(
  client: AmdTokenLabClient = createAmdTokenLabClient()
): StrategyDraftGenerator {
  return async function generateStrategyDraft(body: unknown): Promise<StrategyDraftResponse> {
    const prompt = validatePromptInput(body);
    const completionText = await client.createChatCompletion(buildStrategyDraftMessages(prompt));
    const parsed = extractJsonFromCompletion(completionText);
    return validateModelStrategyDraft(parsed);
  };
}
