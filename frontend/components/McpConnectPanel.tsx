'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Trash2
} from 'lucide-react';
import { BACKEND_HTTP_URL } from '../lib/contractAddress';
import { authFetch } from '../lib/authFetch';
import { useAuth } from '../context/AuthContext';

type McpPermission = 'read:strategies' | 'read:orders';

interface McpTokenMetadata {
  id: string;
  tokenHint: string;
  label: string;
  permissions: McpPermission[];
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  status: 'active' | 'revoked' | 'expired';
}

type CopyTarget = 'token' | 'config';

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

export const McpConnectPanel: React.FC = () => {
  const { user } = useAuth();
  const [tokens, setTokens] = useState<McpTokenMetadata[]>([]);
  const [label, setLabel] = useState('Claude Desktop');
  const [isLoading, setIsLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rawTokenOnce, setRawTokenOnce] = useState<string | null>(null);

  const [copyStatus, setCopyStatus] = useState<Record<CopyTarget, 'idle' | 'copied' | 'failed'>>({
    token: 'idle',
    config: 'idle'
  });
  const [liveMessage, setLiveMessage] = useState<Record<CopyTarget, string>>({
    token: '',
    config: ''
  });
  const lastAnnouncementRef = useRef<string>('');
  const copyTimersRef = useRef<Partial<Record<CopyTarget, ReturnType<typeof setTimeout>>>>({});

  const configSnippet = JSON.stringify(
    {
      mcpServers: {
        atlas: {
          command: 'node',
          args: ['<PATH_TO_ATLAS>\\mcp-server\\dist\\index.js'],
          env: {
            ATLAS_API_URL: BACKEND_HTTP_URL,
            ATLAS_MCP_TOKEN: '<PASTE_YOUR_GENERATED_TOKEN>'
          }
        }
      }
    },
    null,
    2
  );

  const loadTokens = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/mcp/tokens`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Failed to load Claude Desktop connection tokens.');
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
    void loadTokens();
    return () => {
      for (const timer of Object.values(copyTimersRef.current)) {
        if (timer) clearTimeout(timer);
      }
    };
  }, [loadTokens]);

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

  const handleGenerateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setIsCreating(true);
    setError(null);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/mcp/tokens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: label.trim() || 'Claude Desktop', ttlDays: 30 })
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
    <section
      aria-labelledby="claude-desktop-mcp-heading"
      className="max-w-3xl mx-auto font-sans"
    >
      <div className="cohere-card-console p-6 space-y-5 shadow-2xl border border-console-border">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-console-border">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2">
              <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-mono text-[10px] uppercase font-semibold tracking-wider">
                READ-ONLY MCP
              </span>
              <span className="font-mono text-[11px] text-muted">
                // read:strategies • read:orders
              </span>
            </div>
            <h2
              id="claude-desktop-mcp-heading"
              className="text-xl font-semibold text-white tracking-[-0.03em]"
            >
              Connect to Claude Desktop
            </h2>
            <p className="text-xs text-muted leading-relaxed">
              Generate a scoped, read-only connection token for your Atlas account. Only a cryptographic hash is stored in MongoDB; trading, approvals, and strategy writes remain blocked.
            </p>
          </div>
        </div>

        <form onSubmit={handleGenerateToken} className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
          <div className="flex-1">
            <label
              htmlFor="mcp-token-label"
              className="block text-xs text-muted mb-1.5 font-mono uppercase tracking-[0.28px]"
            >
              Token Label
            </label>
            <input
              id="mcp-token-label"
              type="text"
              maxLength={64}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Claude Desktop"
              className="block w-full px-3.5 py-2.5 bg-console-elevated border border-console-border rounded-lg text-white font-mono text-xs focus:outline-none focus:border-coral transition"
            />
          </div>

          <button
            type="submit"
            disabled={isCreating || !user}
            className="cohere-btn-primary !py-2.5 !px-5 text-xs font-semibold min-h-[40px] disabled:opacity-50 shrink-0"
          >
            <KeyRound aria-hidden="true" className="w-3.5 h-3.5" />
            <span>{isCreating ? 'Generating...' : 'Generate Read-Only Token'}</span>
          </button>
        </form>

        {error && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 text-xs font-mono flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2">
              <AlertCircle aria-hidden="true" className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadTokens()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500/20 hover:bg-rose-500/30 text-white border border-rose-400/40 min-h-[28px]"
            >
              <RefreshCw aria-hidden="true" className="w-3 h-3" />
              <span>Retry</span>
            </button>
          </div>
        )}

        {rawTokenOnce && (
          <div className="p-4 rounded-xl bg-emerald-950/30 border border-emerald-500/40 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-mono text-emerald-300 font-semibold">
                <ShieldCheck aria-hidden="true" className="w-4 h-4 text-emerald-400" />
                <span>Copy this token now — it is shown only once</span>
              </div>
              <button
                type="button"
                onClick={() => setRawTokenOnce(null)}
                className="text-[11px] font-mono text-zinc-300 hover:text-white px-2.5 py-1 rounded border border-console-border min-h-[28px]"
              >
                Hide Token
              </button>
            </div>

            <div className="flex items-center gap-2 bg-black/50 border border-console-border rounded-lg p-2.5">
              <code
                id="mcp-raw-token"
                className="flex-1 text-xs font-mono text-emerald-200 break-all select-all"
              >
                {rawTokenOnce}
              </code>
              <div className="relative flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopy('token', rawTokenOnce)}
                  aria-label="Copy MCP connection token"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-console-elevated hover:bg-zinc-800 border border-console-border text-xs font-mono text-white min-h-[32px] min-w-[32px] transition"
                >
                  {copyStatus.token === 'copied' ? (
                    <Check aria-hidden="true" className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy aria-hidden="true" className="w-3.5 h-3.5 text-zinc-300" />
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

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-mono uppercase tracking-[0.28px] text-muted">
              Active Connection Tokens ({activeTokens.length})
            </h3>
            <button
              type="button"
              onClick={() => void loadTokens()}
              disabled={isLoading}
              className="inline-flex items-center gap-1 text-[11px] font-mono text-zinc-400 hover:text-white px-2 py-1 rounded min-h-[28px]"
            >
              <RefreshCw aria-hidden="true" className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {tokens.length === 0 ? (
            <div className="p-4 rounded-xl bg-console-elevated border border-console-border text-xs font-mono text-muted">
              {isLoading
                ? 'Loading tokens...'
                : 'No Claude Desktop connection tokens issued yet for this account.'}
            </div>
          ) : (
            <ul className="space-y-2">
              {tokens.map((t) => (
                <li
                  key={t.id}
                  className="p-3 rounded-xl bg-console-elevated border border-console-border flex flex-wrap items-center justify-between gap-3 text-xs font-mono"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-white font-semibold">{t.label}</span>
                      <span className="text-zinc-400">{t.tokenHint}</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] border ${
                          t.status === 'active'
                            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                            : 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                        }`}
                      >
                        {t.status.toUpperCase()}
                      </span>
                    </div>
                    <div className="text-[11px] text-muted flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>Scopes: {t.permissions.join(', ')}</span>
                      <span>Expires: {formatShortDate(t.expiresAt)}</span>
                      {t.lastUsedAt && <span>Last used: {formatShortDate(t.lastUsedAt)}</span>}
                    </div>
                  </div>

                  {t.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => void handleRevokeToken(t.id)}
                      disabled={revokingId === t.id}
                      aria-label={`Revoke token ${t.label} (${t.tokenHint})`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-950/50 hover:bg-rose-900/70 text-rose-300 border border-rose-500/30 text-[11px] font-medium min-h-[32px] transition disabled:opacity-50"
                    >
                      <Trash2 aria-hidden="true" className="w-3 h-3" />
                      <span>{revokingId === t.id ? 'Revoking...' : 'Revoke'}</span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <details className="rounded-xl bg-console-elevated border border-console-border p-3.5 text-xs">
          <summary className="cursor-pointer font-mono text-zinc-200 font-medium select-none">
            Claude Desktop configuration template (paste your token locally)
          </summary>
          <div className="mt-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted font-mono">
                %APPDATA%\Claude\claude_desktop_config.json
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy('config', configSnippet)}
                  aria-label="Copy Claude Desktop config template"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/40 hover:bg-zinc-800 border border-console-border text-[11px] font-mono text-white min-h-[28px]"
                >
                  {copyStatus.config === 'copied' ? (
                    <Check aria-hidden="true" className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy aria-hidden="true" className="w-3 h-3 text-zinc-300" />
                  )}
                  <span>Copy JSON</span>
                </button>
                <span
                  role="status"
                  className={`text-[11px] font-mono transition-opacity duration-150 ${
                    liveMessage.config ? 'opacity-100 text-emerald-300' : 'opacity-0 pointer-events-none'
                  }`}
                >
                  {liveMessage.config}
                </span>
              </div>
            </div>
            <pre className="p-3 rounded-lg bg-black/50 border border-console-border overflow-x-auto text-[11px] font-mono text-zinc-300">
              <code>{configSnippet}</code>
            </pre>
          </div>
        </details>
      </div>
    </section>
  );
};
