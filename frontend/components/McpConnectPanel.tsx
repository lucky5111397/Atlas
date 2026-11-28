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
          args: ['<PATH_TO_ATLAS>/mcp-server/dist/index.js'],
          env: {
            ATLAS_API_URL: BACKEND_HTTP_URL,
            ATLAS_MCP_TOKEN: rawTokenOnce || '<PASTE_YOUR_GENERATED_TOKEN>'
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
    <section aria-labelledby="claude-desktop-mcp-heading" className="font-sans">
      <div className="bg-[#fffdf9] p-6 space-y-5 shadow-sm border border-stone-200 rounded-2xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-stone-200">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2">
              <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono text-[10px] uppercase font-semibold tracking-wider">
                READ-ONLY MCP
              </span>
              <span className="font-mono text-[11px] text-stone-500">
                // read:strategies • read:orders
              </span>
            </div>
            <h2
              id="claude-desktop-mcp-heading"
              className="text-xl font-semibold text-stone-900 tracking-[-0.03em]"
            >
              Connect to Claude Desktop &amp; MCP Clients
            </h2>
            <p className="text-xs text-stone-600 leading-relaxed">
              Generate a scoped, read-only connection token for your Atlas account. Only a cryptographic hash is stored in MongoDB; trading, approvals, and strategy writes remain blocked.
            </p>
          </div>
        </div>

        <form onSubmit={handleGenerateToken} className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
          <div className="flex-1">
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
              placeholder="Claude Desktop"
              className="block w-full px-3.5 py-2.5 bg-[#faf6ef] border border-stone-200 rounded-lg text-stone-900 font-mono text-xs focus:outline-none focus:border-stone-900 transition"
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
                <span>Copy this token now — it is shown only once</span>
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

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-mono uppercase tracking-[0.28px] text-stone-500">
              Active Connection Tokens ({activeTokens.length})
            </h3>
            <button
              type="button"
              onClick={() => void loadTokens()}
              disabled={isLoading}
              className="inline-flex items-center gap-1 text-[11px] font-mono text-stone-500 hover:text-stone-900 px-2 py-1 rounded min-h-[28px]"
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
              {tokens.map((t) => (
                <li
                  key={t.id}
                  className="p-3 rounded-xl bg-[#faf6ef] border border-stone-200 flex flex-wrap items-center justify-between gap-3 text-xs font-mono"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-stone-900 font-semibold">{t.label}</span>
                      <span className="text-stone-500">{t.tokenHint}</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] border ${
                          t.status === 'active'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                        }`}
                      >
                        {t.status.toUpperCase()}
                      </span>
                    </div>
                    <div className="text-[11px] text-stone-500 flex flex-wrap gap-x-3 gap-y-0.5">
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
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-medium min-h-[32px] transition disabled:opacity-50"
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

        <details open className="rounded-xl bg-[#faf6ef] border border-stone-200 p-4 text-xs">
          <summary className="cursor-pointer font-mono text-stone-900 font-semibold select-none">
            Claude Desktop &amp; MCP Client JSON Configuration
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
                  onClick={() => void handleCopy('config', configSnippet)}
                  aria-label="Copy Claude Desktop config template"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-[11px] font-mono text-white min-h-[28px]"
                >
                  {copyStatus.config === 'copied' ? (
                    <Check aria-hidden="true" className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy aria-hidden="true" className="w-3 h-3 text-stone-300" />
                  )}
                  <span>Copy JSON</span>
                </button>
                <span
                  role="status"
                  className={`text-[11px] font-mono transition-opacity duration-150 ${
                    liveMessage.config ? 'opacity-100 text-emerald-700' : 'opacity-0 pointer-events-none'
                  }`}
                >
                  {liveMessage.config}
                </span>
              </div>
            </div>
            <pre className="p-3.5 rounded-lg bg-stone-900 border border-stone-800 overflow-x-auto text-[11px] font-mono text-stone-100">
              <code>{configSnippet}</code>
            </pre>
          </div>
        </details>
      </div>
    </section>
  );
};
