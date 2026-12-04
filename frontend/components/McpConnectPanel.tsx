'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2
} from 'lucide-react';
import { BACKEND_HTTP_URL } from '../lib/contractAddress';
import { authFetch } from '../lib/authFetch';
import { useAuth } from '../context/AuthContext';

export type McpPermission =
  | 'read:strategies'
  | 'read:orders'
  | 'read:portfolio'
  | 'read:market'
  | 'read:audit'
  | 'write:paper'
  | 'write:strategies'
  | 'write:orders';

interface PermissionOption {
  scope: McpPermission;
  category: 'read' | 'write';
  description: string;
}

const READ_PERMISSION_OPTIONS: readonly PermissionOption[] = [
  {
    scope: 'read:strategies',
    category: 'read',
    description: 'View saved strategies & AI drafts'
  },
  {
    scope: 'read:orders',
    category: 'read',
    description: 'View local-book open orders'
  },
  {
    scope: 'read:portfolio',
    category: 'read',
    description: 'View paper cash, positions, P&L & preview paper trades'
  },
  {
    scope: 'read:market',
    category: 'read',
    description: 'View live quotes & local-book depth'
  },
  {
    scope: 'read:audit',
    category: 'read',
    description: 'View trade history & full audit trails'
  }
] as const;

const WRITE_PERMISSION_OPTIONS: readonly PermissionOption[] = [
  {
    scope: 'write:paper',
    category: 'write',
    description: 'Execute confirmed paper market trades'
  },
  {
    scope: 'write:strategies',
    category: 'write',
    description: 'Create, pause, resume, and delete paper strategies'
  },
  {
    scope: 'write:orders',
    category: 'write',
    description: 'Place confirmed local-book orders & cancel open orders'
  }
] as const;

const ALL_PERMISSION_ORDER: readonly McpPermission[] = [
  ...READ_PERMISSION_OPTIONS.map((option) => option.scope),
  ...WRITE_PERMISSION_OPTIONS.map((option) => option.scope)
];

const ALL_READ_PERMISSIONS: McpPermission[] = READ_PERMISSION_OPTIONS.map((option) => option.scope);

const TTL_DAY_OPTIONS = [7, 14, 30, 60, 90] as const;

const CODEX_ENABLED_TOOLS = [
  'list_my_strategies',
  'list_my_open_orders',
  'get_my_paper_portfolio',
  'get_market_quote',
  'preview_paper_order',
  'place_paper_order',
  'get_my_strategy',
  'draft_strategy',
  'save_my_strategy',
  'pause_my_strategy',
  'resume_my_strategy',
  'delete_my_strategy',
  'get_local_book_depth',
  'preview_local_book_order',
  'place_local_book_order',
  'cancel_local_book_order',
  'list_my_trade_events',
  'get_trade_audit_trail'
] as const;

interface McpTokenMetadata {
  id: string;
  tokenHint: string;
  label: string;
  permissions: (McpPermission | (string & {}))[];
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  status: 'active' | 'revoked' | 'expired';
}

type CopyTarget = 'token' | 'claudeConfig' | 'codexConfig';

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  } catch {
    return iso;
  }
}

function isWritePermission(permission: string): boolean {
  return permission.startsWith('write:');
}

export const McpConnectPanel: React.FC = () => {
  const { user } = useAuth();
  const [tokens, setTokens] = useState<McpTokenMetadata[]>([]);
  const [label, setLabel] = useState('Claude Desktop');
  const [ttlDays, setTtlDays] = useState<number>(30);
  const [selectedPermissions, setSelectedPermissions] = useState<McpPermission[]>(() => [
    ...ALL_PERMISSION_ORDER
  ]);
  const [isLoading, setIsLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rawTokenOnce, setRawTokenOnce] = useState<string | null>(null);

  const [copyStatus, setCopyStatus] = useState<Record<CopyTarget, 'idle' | 'copied' | 'failed'>>({
    token: 'idle',
    claudeConfig: 'idle',
    codexConfig: 'idle'
  });
  const [liveMessage, setLiveMessage] = useState<Record<CopyTarget, string>>({
    token: '',
    claudeConfig: '',
    codexConfig: ''
  });
  const lastAnnouncementRef = useRef<string>('');
  const copyTimersRef = useRef<Partial<Record<CopyTarget, ReturnType<typeof setTimeout>>>>({});

  const orderedSelectedPermissions = useMemo(
    () => ALL_PERMISSION_ORDER.filter((scope) => selectedPermissions.includes(scope)),
    [selectedPermissions]
  );

  const hasWriteSelected = useMemo(
    () => orderedSelectedPermissions.some((scope) => isWritePermission(scope)),
    [orderedSelectedPermissions]
  );

  const tokenPlaceholder = rawTokenOnce || '<PASTE_YOUR_GENERATED_TOKEN>';

  const claudeConfigSnippet = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            atlas: {
              command: 'node',
              args: ['<PATH_TO_ATLAS>/mcp-server/dist/index.js'],
              env: {
                ATLAS_API_URL: BACKEND_HTTP_URL,
                ATLAS_MCP_TOKEN: tokenPlaceholder
              }
            }
          }
        },
        null,
        2
      ),
    [tokenPlaceholder]
  );

  const codexTomlSnippet = useMemo(
    () =>
      [
        '# Add to ~/.codex/config.toml (preserve any existing Codex settings)',
        '[mcp_servers.atlas]',
        'command = "node"',
        'args = ["<PATH_TO_ATLAS>/mcp-server/dist/index.js"]',
        'enabled_tools = [',
        ...CODEX_ENABLED_TOOLS.map((tool, index) => {
          const comma = index < CODEX_ENABLED_TOOLS.length - 1 ? ',' : '';
          return `  ${JSON.stringify(tool)}${comma}`;
        }),
        ']',
        '',
        '[mcp_servers.atlas.env]',
        `ATLAS_API_URL = ${JSON.stringify(BACKEND_HTTP_URL)}`,
        `ATLAS_MCP_TOKEN = ${JSON.stringify(tokenPlaceholder)}`
      ].join('\n'),
    [tokenPlaceholder]
  );

  const loadTokens = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/mcp/tokens`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Failed to load MCP connection tokens.');
        return;
      }
      if (Array.isArray(json.tokens)) {
        setTokens(json.tokens);
      }
    } catch {
      setError('Unable to reach backend to load MCP connection tokens.');
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    setRawTokenOnce(null);
    if (!user) {
      setTokens([]);
      return;
    }
    void loadTokens();
  }, [user, loadTokens]);

  useEffect(() => {
    return () => {
      for (const timer of Object.values(copyTimersRef.current)) {
        if (timer) clearTimeout(timer);
      }
    };
  }, []);

  const announceCopy = (target: CopyTarget, ok: boolean) => {
    const existingTimer = copyTimersRef.current[target];
    if (existingTimer) clearTimeout(existingTimer);

    let msg = ok ? 'Copied' : 'Copy failed';
    if (msg === lastAnnouncementRef.current) {
      msg = `${msg}\u00A0`;
    }
    lastAnnouncementRef.current = msg;

    setCopyStatus((prev) => ({ ...prev, [target]: ok ? 'copied' : 'failed' }));
    setLiveMessage((prev) => ({ ...prev, [target]: '' }));
    requestAnimationFrame(() => {
      setLiveMessage((prev) => ({ ...prev, [target]: msg }));
    });

    copyTimersRef.current[target] = setTimeout(() => {
      setCopyStatus((prev) => ({ ...prev, [target]: 'idle' }));
      setLiveMessage((prev) => ({ ...prev, [target]: '' }));
    }, 2200);
  };

  const handleCopy = async (target: CopyTarget, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      announceCopy(target, true);
    } catch {
      announceCopy(target, false);
    }
  };

  const togglePermission = (scope: McpPermission) => {
    setSelectedPermissions((prev) =>
      prev.includes(scope) ? prev.filter((item) => item !== scope) : [...prev, scope]
    );
  };

  const handleGenerateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || orderedSelectedPermissions.length === 0) return;
    setIsCreating(true);
    setError(null);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/mcp/tokens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: label.trim() || 'Claude Desktop',
          ttlDays,
          permissions: orderedSelectedPermissions
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Failed to generate MCP connection token.');
        return;
      }
      if (json.token) {
        setRawTokenOnce(json.token);
      }
      if (json.tokenMeta) {
        setTokens((prev) => [json.tokenMeta, ...prev.filter((t) => t.id !== json.tokenMeta.id)]);
      } else {
        await loadTokens();
      }
      setSelectedPermissions([...ALL_PERMISSION_ORDER]);
    } catch {
      setError('Unable to reach backend to generate MCP connection token.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleRevokeToken = async (tokenId: string) => {
    if (!user) return;
    setRevokingId(tokenId);
    setError(null);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/mcp/tokens/${encodeURIComponent(tokenId)}`, {
        method: 'DELETE'
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Failed to revoke MCP connection token.');
        return;
      }
      if (json.tokenMeta) {
        setTokens((prev) => prev.map((t) => (t.id === tokenId ? json.tokenMeta : t)));
      } else {
        await loadTokens();
      }
      setRawTokenOnce(null);
    } catch {
      setError('Unable to reach backend to revoke MCP connection token.');
    } finally {
      setRevokingId(null);
    }
  };

  const activeTokens = tokens.filter((t) => t.status === 'active');

  return (
    <section aria-labelledby="claude-desktop-mcp-heading" className="font-sans">
      <div className="bg-[#fffdf9] p-6 space-y-6 shadow-sm border border-stone-200 rounded-2xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-stone-200">
          <div className="space-y-1.5">
            <div className="inline-flex flex-wrap items-center gap-2">
              <span
                className={`px-2 py-0.5 rounded border font-mono text-[10px] uppercase font-semibold tracking-wider ${
                  orderedSelectedPermissions.length === 0
                    ? 'bg-stone-100 text-stone-600 border-stone-300'
                    : hasWriteSelected
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                }`}
              >
                {orderedSelectedPermissions.length === 0
                  ? 'SELECT SCOPES'
                  : orderedSelectedPermissions.length === ALL_PERMISSION_ORDER.length
                  ? 'ALL SCOPES (READ + WRITE)'
                  : hasWriteSelected
                  ? 'SCOPED READ + WRITE'
                  : 'READ-ONLY MCP'}
              </span>
              <span className="font-mono text-[11px] text-stone-500">
                {'// '}{orderedSelectedPermissions.length} of {ALL_PERMISSION_ORDER.length} scopes selected
              </span>
            </div>
            <h2
              id="claude-desktop-mcp-heading"
              className="text-xl font-semibold text-stone-900 tracking-[-0.03em]"
            >
              Connect Claude Desktop, Codex CLI &amp; MCP Clients
            </h2>
            <p className="text-xs text-stone-600 leading-relaxed max-w-3xl">
              Generate a scoped, revocable token for your signed-in Atlas account at{' '}
              <code className="font-mono text-[11px] bg-[#f3ede3] px-1.5 py-0.5 rounded">/mcp</code>. Only a SHA-256 hash is stored in MongoDB, raw tokens are revealed once, and MCP access never touches live exchange funds or on-chain wallet signers.
            </p>
          </div>
        </div>

        {!user && (
          <div
            role="note"
            className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2"
          >
            <Lock aria-hidden="true" className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Firebase sign-in is required to generate, view, or revoke Atlas MCP connection tokens.
            </span>
          </div>
        )}

        <form onSubmit={handleGenerateToken} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-6">
              <label
                htmlFor="mcp-token-label"
                className="block text-xs text-stone-600 mb-1.5 font-mono uppercase tracking-[0.28px]"
              >
                Token Label
              </label>
              <input
                id="mcp-token-label"
                type="text"
                maxLength={64}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Claude Desktop or Codex CLI"
                className="block w-full px-3.5 py-2.5 bg-[#faf6ef] border border-stone-200 rounded-lg text-stone-900 font-mono text-xs focus:outline-none focus:border-stone-900 transition"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="mcp-token-ttl"
                className="block text-xs text-stone-600 mb-1.5 font-mono uppercase tracking-[0.28px]"
              >
                Expiry
              </label>
              <select
                id="mcp-token-ttl"
                value={ttlDays}
                onChange={(e) => setTtlDays(Number(e.target.value))}
                className="block w-full px-3 py-2.5 bg-[#faf6ef] border border-stone-200 rounded-lg text-stone-900 font-mono text-xs focus:outline-none focus:border-stone-900 transition"
              >
                {TTL_DAY_OPTIONS.map((days) => (
                  <option key={days} value={days}>
                    {days} days
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-4 flex flex-col">
              <button
                type="submit"
                disabled={isCreating || !user || orderedSelectedPermissions.length === 0}
                className="cohere-btn-primary !py-2.5 !px-5 text-xs font-semibold min-h-[40px] w-full disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <KeyRound aria-hidden="true" className="w-3.5 h-3.5" />
                <span>{isCreating ? 'Generating...' : 'Generate Token'}</span>
              </button>
            </div>
          </div>

          {/* Granular Permission Selector */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-mono uppercase tracking-[0.28px] text-stone-600">
                Token Permissions ({orderedSelectedPermissions.length} selected)
              </span>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                <button
                  type="button"
                  onClick={() => setSelectedPermissions([...ALL_PERMISSION_ORDER])}
                  className="px-2.5 py-1 rounded-full bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 transition"
                >
                  Select All (Default)
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPermissions([...ALL_READ_PERMISSIONS])}
                  className="px-2.5 py-1 rounded-full bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 transition"
                >
                  Read-Only Scopes
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPermissions([])}
                  className="px-2.5 py-1 rounded-full bg-white hover:bg-stone-100 border border-stone-200 text-stone-600 transition"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Read Scopes */}
              <fieldset className="p-4 rounded-xl bg-[#faf6ef] border border-stone-200 space-y-2.5">
                <legend className="px-1.5 text-[11px] font-mono uppercase tracking-wider font-semibold text-emerald-800">
                  Read Permissions
                </legend>
                <div className="space-y-2">
                  {READ_PERMISSION_OPTIONS.map((option) => {
                    const checked = selectedPermissions.includes(option.scope);
                    const inputId = `perm-${option.scope.replace(':', '-')}`;
                    return (
                      <label
                        key={option.scope}
                        htmlFor={inputId}
                        className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition ${
                          checked
                            ? 'bg-white border-emerald-300 shadow-sm'
                            : 'bg-white/60 border-stone-200 hover:border-stone-300'
                        }`}
                      >
                        <input
                          id={inputId}
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePermission(option.scope)}
                          className="mt-0.5 h-4 w-4 rounded border-stone-300 text-emerald-700 focus:ring-emerald-600"
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <code className="text-xs font-mono font-semibold text-stone-900">
                              {option.scope}
                            </code>
                            <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono text-[9px] uppercase font-semibold">
                              READ
                            </span>
                          </div>
                          <p className="text-[11px] text-stone-600 leading-snug">
                            {option.description}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              {/* Write Scopes */}
              <fieldset className="p-4 rounded-xl bg-amber-50/45 border border-amber-200 space-y-2.5">
                <legend className="px-1.5 text-[11px] font-mono uppercase tracking-wider font-semibold text-amber-900">
                  Write Permissions (Mutation Actions)
                </legend>

                <div
                  role="note"
                  className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2"
                >
                  <ShieldAlert aria-hidden="true" className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    <strong>Write warning:</strong> These scopes allow an MCP client to mutate your paper portfolio, strategies, or local ETH/USDC order book (all 8 read and write scopes are selected by default; uncheck any scope to restrict access). Trades still require preview + confirmation and never touch live exchange funds or on-chain signers.
                  </p>
                </div>

                <div className="space-y-2">
                  {WRITE_PERMISSION_OPTIONS.map((option) => {
                    const checked = selectedPermissions.includes(option.scope);
                    const inputId = `perm-${option.scope.replace(':', '-')}`;
                    return (
                      <label
                        key={option.scope}
                        htmlFor={inputId}
                        className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition ${
                          checked
                            ? 'bg-white border-amber-400 shadow-sm'
                            : 'bg-white/75 border-amber-200/80 hover:border-amber-300'
                        }`}
                      >
                        <input
                          id={inputId}
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePermission(option.scope)}
                          className="mt-0.5 h-4 w-4 rounded border-amber-300 text-amber-700 focus:ring-amber-600"
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <code className="text-xs font-mono font-semibold text-stone-900">
                              {option.scope}
                            </code>
                            <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300 font-mono text-[9px] uppercase font-semibold">
                              WRITE • MUTATION
                            </span>
                          </div>
                          <p className="text-[11px] text-stone-700 leading-snug">
                            {option.description}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>

                {hasWriteSelected && (
                  <div className="p-2.5 rounded-lg bg-[#fff5ed] border border-[#f2c6a7] text-[11px] text-[#9a3b18] flex items-start gap-2">
                    <AlertTriangle aria-hidden="true" className="w-4 h-4 text-[#c2542d] shrink-0 mt-0.5" />
                    <span>
                      Write permissions enabled for this token. Only paste it into a trusted local MCP client and revoke it immediately below if no longer needed.
                    </span>
                  </div>
                )}
              </fieldset>
            </div>

            {orderedSelectedPermissions.length === 0 && (
              <p className="text-xs font-mono text-rose-700">
                Select at least one permission scope to generate a token.
              </p>
            )}
          </div>
        </form>

        {error && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-mono flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2">
              <AlertCircle aria-hidden="true" className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadTokens()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-100 hover:bg-rose-200 text-rose-900 border border-rose-300 min-h-[28px]"
            >
              <RefreshCw aria-hidden="true" className="w-3 h-3" />
              <span>Retry</span>
            </button>
          </div>
        )}

        {rawTokenOnce && (
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-mono text-emerald-800 font-semibold">
                <ShieldCheck aria-hidden="true" className="w-4 h-4 text-emerald-600" />
                <span>Copy this token now — it is shown only once and never stored in plaintext</span>
              </div>
              <button
                type="button"
                onClick={() => setRawTokenOnce(null)}
                className="text-[11px] font-mono text-stone-600 hover:text-stone-900 px-2.5 py-1 rounded border border-stone-300 bg-white min-h-[28px]"
              >
                Hide Token
              </button>
            </div>

            <div className="flex items-center gap-2 bg-stone-900 border border-stone-800 rounded-lg p-2.5">
              <code
                id="mcp-raw-token"
                className="flex-1 text-xs font-mono text-emerald-300 break-all select-all"
              >
                {rawTokenOnce}
              </code>
              <div className="relative flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopy('token', rawTokenOnce)}
                  aria-label="Copy MCP connection token"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 border border-stone-700 text-xs font-mono text-white min-h-[32px] min-w-[32px] transition"
                >
                  {copyStatus.token === 'copied' ? (
                    <Check aria-hidden="true" className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy aria-hidden="true" className="w-3.5 h-3.5 text-stone-300" />
                  )}
                  <span>Copy</span>
                </button>
                <span
                  role="status"
                  className={`text-[11px] font-mono transition-opacity duration-150 ${
                    liveMessage.token ? 'opacity-100 text-emerald-300' : 'opacity-0 pointer-events-none'
                  }`}
                >
                  {liveMessage.token}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Token Inventory */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-mono uppercase tracking-[0.28px] text-stone-500">
              Active Connection Tokens ({activeTokens.length})
            </h3>
            <button
              type="button"
              onClick={() => void loadTokens()}
              disabled={isLoading || !user}
              className="inline-flex items-center gap-1 text-[11px] font-mono text-stone-500 hover:text-stone-900 px-2 py-1 rounded min-h-[28px] disabled:opacity-50"
            >
              <RefreshCw aria-hidden="true" className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {tokens.length === 0 ? (
            <div className="p-4 rounded-xl bg-[#faf6ef] border border-stone-200 text-xs font-mono text-stone-500">
              {isLoading
                ? 'Loading tokens...'
                : 'No MCP connection tokens issued yet for this account.'}
            </div>
          ) : (
            <ul className="space-y-2">
              {tokens.map((t) => {
                const tokenHasWrite = t.permissions.some((perm) => isWritePermission(perm));
                const statusBadgeStyle =
                  t.status === 'active'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : t.status === 'expired'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-rose-50 text-rose-700 border-rose-200';

                return (
                  <li
                    key={t.id}
                    className="p-3.5 rounded-xl bg-[#faf6ef] border border-stone-200 flex flex-wrap items-start justify-between gap-3 text-xs font-mono"
                  >
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-stone-900 font-semibold">{t.label}</span>
                        <span className="text-stone-500">{t.tokenHint}</span>
                        <span className={`px-2 py-0.5 rounded text-[10px] border ${statusBadgeStyle}`}>
                          {t.status.toUpperCase()}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] border ${
                            tokenHasWrite
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-stone-100 text-stone-600 border-stone-200'
                          }`}
                        >
                          {tokenHasWrite ? 'SCOPED WRITE' : 'READ-ONLY'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5" aria-label="Token scopes">
                        {t.permissions.length > 0 ? (
                          t.permissions.map((perm) => (
                            <span
                              key={perm}
                              className={`px-2 py-0.5 rounded text-[10px] border ${
                                isWritePermission(perm)
                                  ? 'bg-amber-50 text-amber-900 border-amber-200 font-semibold'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}
                            >
                              {perm}
                            </span>
                          ))
                        ) : (
                          <span className="text-[11px] text-stone-500">No scopes recorded</span>
                        )}
                      </div>

                      <div className="text-[11px] text-stone-500 flex flex-wrap gap-x-3 gap-y-0.5">
                        <span>Created: {formatShortDate(t.createdAt)}</span>
                        <span>Expires: {formatShortDate(t.expiresAt)}</span>
                        {t.lastUsedAt && <span>Last used: {formatShortDate(t.lastUsedAt)}</span>}
                        {t.revokedAt && <span>Revoked: {formatShortDate(t.revokedAt)}</span>}
                      </div>
                    </div>

                    {t.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => void handleRevokeToken(t.id)}
                        disabled={revokingId === t.id}
                        aria-label={`Revoke token ${t.label} (${t.tokenHint})`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-medium min-h-[32px] transition disabled:opacity-50"
                      >
                        <Trash2 aria-hidden="true" className="w-3 h-3" />
                        <span>{revokingId === t.id ? 'Revoking...' : 'Revoke'}</span>
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Client Configuration Snippets */}
        <div className="space-y-4">
          <details open className="rounded-xl bg-[#faf6ef] border border-stone-200 p-4 text-xs">
            <summary className="cursor-pointer font-mono text-stone-900 font-semibold select-none">
              Claude Desktop Configuration (JSON)
            </summary>
            <div className="mt-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-stone-600 font-mono space-y-0.5">
                  <div>macOS: ~/Library/Application Support/Claude/claude_desktop_config.json</div>
                  <div>Windows: %APPDATA%\Claude\claude_desktop_config.json</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopy('claudeConfig', claudeConfigSnippet)}
                    aria-label="Copy Claude Desktop config template"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-[11px] font-mono text-white min-h-[28px]"
                  >
                    {copyStatus.claudeConfig === 'copied' ? (
                      <Check aria-hidden="true" className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy aria-hidden="true" className="w-3 h-3 text-stone-300" />
                    )}
                    <span>Copy JSON</span>
                  </button>
                  <span
                    role="status"
                    className={`text-[11px] font-mono transition-opacity duration-150 ${
                      liveMessage.claudeConfig
                        ? 'opacity-100 text-emerald-700'
                        : 'opacity-0 pointer-events-none'
                    }`}
                  >
                    {liveMessage.claudeConfig}
                  </span>
                </div>
              </div>
              <pre className="p-3.5 rounded-lg bg-stone-900 border border-stone-800 overflow-x-auto text-[11px] font-mono text-stone-100">
                <code>{claudeConfigSnippet}</code>
              </pre>
            </div>
          </details>

          <details open className="rounded-xl bg-[#faf6ef] border border-stone-200 p-4 text-xs">
            <summary className="cursor-pointer font-mono text-stone-900 font-semibold select-none">
              <span className="inline-flex items-center gap-2 align-middle">
                <Terminal aria-hidden="true" className="w-3.5 h-3.5 text-stone-700" />
                <span>Codex CLI Configuration (TOML with 18-tool enabled_tools allowlist)</span>
              </span>
            </summary>
            <div className="mt-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-stone-600 font-mono space-y-0.5">
                  <div>Config path: ~/.codex/config.toml (merge under [mcp_servers.atlas])</div>
                  <div>
                    Generate your token on <code className="bg-[#f3ede3] px-1 rounded">/mcp</code> and replace{' '}
                    <code className="bg-[#f3ede3] px-1 rounded">&lt;PASTE_YOUR_GENERATED_TOKEN&gt;</code>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopy('codexConfig', codexTomlSnippet)}
                    aria-label="Copy Codex CLI TOML config template"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-[11px] font-mono text-white min-h-[28px]"
                  >
                    {copyStatus.codexConfig === 'copied' ? (
                      <Check aria-hidden="true" className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy aria-hidden="true" className="w-3 h-3 text-stone-300" />
                    )}
                    <span>Copy TOML</span>
                  </button>
                  <span
                    role="status"
                    className={`text-[11px] font-mono transition-opacity duration-150 ${
                      liveMessage.codexConfig
                        ? 'opacity-100 text-emerald-700'
                        : 'opacity-0 pointer-events-none'
                    }`}
                  >
                    {liveMessage.codexConfig}
                  </span>
                </div>
              </div>
              <pre className="p-3.5 rounded-lg bg-stone-900 border border-stone-800 overflow-x-auto text-[11px] font-mono text-stone-100">
                <code>{codexTomlSnippet}</code>
              </pre>
            </div>
          </details>
        </div>
      </div>
    </section>
  );
};
