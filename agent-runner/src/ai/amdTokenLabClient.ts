export type AiErrorCode =
  | 'INVALID_INPUT'
  | 'AI_NOT_CONFIGURED'
  | 'INVALID_PROVIDER_OUTPUT'
  | 'PROVIDER_UNAVAILABLE'
  | 'RATE_LIMITED';

export interface AmdTokenLabConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  isConfigured: boolean;
}

export interface ChatCompletionMessage {
  role: 'system' | 'user';
  content: string;
}

export interface AmdTokenLabClientOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface AmdTokenLabClient {
  readonly model: string;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  isConfigured(): boolean;
  createChatCompletion(messages: ChatCompletionMessage[]): Promise<string>;
}

const DEFAULT_BASE_URL = 'https://api.tokenlab.amd.com/v1';
const DEFAULT_MODEL = 'Gemma-4-31B-IT';
const DEFAULT_TIMEOUT_MS = 60_000;

export class AmdTokenLabError extends Error {
  public readonly code: AiErrorCode;
  public readonly httpStatus: number;
  public readonly retryAfterSeconds?: number;

  constructor(
    code: AiErrorCode,
    httpStatus: number,
    message: string,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'AmdTokenLabError';
    this.code = code;
    this.httpStatus = httpStatus;
    if (retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = retryAfterSeconds;
    }
  }
}

function resolveTimeoutMs(raw?: string): number {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_TIMEOUT_MS;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_TIMEOUT_MS;
  }
  return Math.floor(parsed);
}

export function getAmdTokenLabConfig(env: NodeJS.ProcessEnv = process.env): AmdTokenLabConfig {
  const apiKey = env.AMD_TOKENLAB_API_KEY?.trim() || '';
  const baseUrl = (env.AMD_TOKENLAB_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const model = env.AMD_TOKENLAB_MODEL?.trim() || DEFAULT_MODEL;
  const timeoutMs = resolveTimeoutMs(env.AMD_TOKENLAB_TIMEOUT_MS);
  return {
    apiKey,
    baseUrl,
    model,
    timeoutMs,
    isConfigured: Boolean(apiKey && baseUrl && model)
  };
}

function parseDurationHeaderSeconds(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const secs = Math.ceil(Number(trimmed));
    return Number.isFinite(secs) && secs > 0 ? secs : 1;
  }

  // Handle duration strings like "500ms", "12s", "1m30s"
  const durationMatch = trimmed.match(/^(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?(?:(\d+)ms)?$/i);
  if (durationMatch && (durationMatch[1] || durationMatch[2] || durationMatch[3])) {
    const mins = durationMatch[1] ? Number(durationMatch[1]) * 60 : 0;
    const secs = durationMatch[2] ? Number(durationMatch[2]) : 0;
    const ms = durationMatch[3] ? Number(durationMatch[3]) / 1000 : 0;
    const total = Math.ceil(mins + secs + ms);
    return Number.isFinite(total) && total > 0 ? total : 1;
  }

  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    const diffSecs = Math.ceil((parsedDateMs - Date.now()) / 1000);
    return diffSecs > 0 ? diffSecs : 1;
  }

  return undefined;
}

export function parseRetryAfterSeconds(headers: Headers): number | undefined {
  return (
    parseDurationHeaderSeconds(headers.get('retry-after')) ??
    parseDurationHeaderSeconds(headers.get('x-ratelimit-reset-requests')) ??
    parseDurationHeaderSeconds(headers.get('x-ratelimit-reset')) ??
    parseDurationHeaderSeconds(headers.get('x-ratelimit-reset-tokens'))
  );
}

function extractMessageText(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;

  const first = choices[0] as { message?: { content?: unknown } } | undefined;
  const content = first?.message?.content;

  if (typeof content === 'string') {
    return content.trim() || null;
  }

  if (Array.isArray(content)) {
    const joined = content
      .map((part) => {
        if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('')
      .trim();
    return joined || null;
  }

  return null;
}

export function createAmdTokenLabClient(
  options: AmdTokenLabClientOptions = {}
): AmdTokenLabClient {
  const envConfig = getAmdTokenLabConfig();
  const apiKey = (options.apiKey ?? envConfig.apiKey).trim();
  const baseUrl = (options.baseUrl ?? envConfig.baseUrl).trim().replace(/\/+$/, '');
  const model = (options.model ?? envConfig.model).trim();
  const timeoutMs =
    typeof options.timeoutMs === 'number' &&
    Number.isFinite(options.timeoutMs) &&
    options.timeoutMs > 0
      ? Math.floor(options.timeoutMs)
      : envConfig.timeoutMs;
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    model,
    baseUrl,
    timeoutMs,
    isConfigured() {
      return Boolean(apiKey && baseUrl && model);
    },
    async createChatCompletion(messages: ChatCompletionMessage[]): Promise<string> {
      if (!apiKey || !baseUrl || !model) {
        throw new AmdTokenLabError(
          'AI_NOT_CONFIGURED',
          503,
          'AMD Token Lab API key is not configured on the server.'
        );
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(baseUrl);
      } catch {
        throw new AmdTokenLabError(
          'AI_NOT_CONFIGURED',
          503,
          'AMD Token Lab base URL configuration is invalid.'
        );
      }

      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        throw new AmdTokenLabError(
          'AI_NOT_CONFIGURED',
          503,
          'AMD Token Lab base URL protocol must be http or https.'
        );
      }

      let res: Response;
      try {
        res = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model,
            temperature: 0.1,
            max_tokens: 600,
            messages
          }),
          signal: AbortSignal.timeout(timeoutMs)
        });
      } catch (err) {
        const errName = (err as { name?: string })?.name;
        const isTimeout = errName === 'TimeoutError' || errName === 'AbortError';
        throw new AmdTokenLabError(
          'PROVIDER_UNAVAILABLE',
          503,
          isTimeout
            ? 'AMD Token Lab request timed out. Please retry.'
            : 'Unable to reach AMD Token Lab service. Please retry.'
        );
      }

      if (res.status === 429) {
        const retryAfterSeconds = parseRetryAfterSeconds(res.headers);
        throw new AmdTokenLabError(
          'RATE_LIMITED',
          429,
          retryAfterSeconds
            ? `AI rate limit reached. Retry in ${retryAfterSeconds} seconds.`
            : 'AI rate limit reached. Please wait a moment and retry.',
          retryAfterSeconds
        );
      }

      if (!res.ok) {
        console.warn(`[ai] AMD Token Lab upstream error status=${res.status}`);
        throw new AmdTokenLabError(
          'PROVIDER_UNAVAILABLE',
          503,
          'AMD Token Lab is temporarily unavailable. Please retry.'
        );
      }

      let data: unknown;
      try {
        data = await res.json();
      } catch {
        throw new AmdTokenLabError(
          'INVALID_PROVIDER_OUTPUT',
          502,
          'AMD Token Lab returned unreadable JSON.'
        );
      }

      const content = extractMessageText(data);
      if (!content) {
        throw new AmdTokenLabError(
          'INVALID_PROVIDER_OUTPUT',
          502,
          'AMD Token Lab returned an empty completion.'
        );
      }

      return content;
    }
  };
}
