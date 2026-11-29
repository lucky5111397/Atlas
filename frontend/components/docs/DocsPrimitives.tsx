'use client';

import React, { useState } from 'react';
import { Check, Copy, Hash, Info, ShieldCheck, AlertTriangle } from 'lucide-react';

interface DocSectionHeaderProps {
  id: string;
  eyebrow?: string;
  title: string;
  subtitle?: string;
}

export const DocSectionHeader: React.FC<DocSectionHeaderProps> = ({
  id,
  eyebrow,
  title,
  subtitle
}) => (
  <div id={id} className="scroll-mt-28 pb-4 border-b border-[#e4ddd0] space-y-1.5">
    {eyebrow && (
      <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#3B6B40] font-semibold">
        {eyebrow}
      </div>
    )}
    <h2 className="group flex items-center gap-2 text-2xl sm:text-[28px] font-semibold tracking-[-0.025em] text-stone-900">
      <a
        href={`#${id}`}
        className="inline-flex items-center gap-2 hover:text-stone-950 transition-colors"
      >
        <span>{title}</span>
        <Hash
          aria-hidden="true"
          className="w-4 h-4 text-stone-400 opacity-0 group-hover:opacity-100 transition-opacity"
        />
      </a>
    </h2>
    {subtitle && (
      <p className="text-sm text-stone-600 leading-relaxed max-w-3xl">{subtitle}</p>
    )}
  </div>
);

interface DocCodeBlockProps {
  code: string;
  language?: string;
  filename?: string;
}

export const DocCodeBlock: React.FC<DocCodeBlockProps> = ({
  code,
  language = 'json',
  filename
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard write unavailable in restricted contexts
    }
  };

  return (
    <div className="rounded-xl overflow-hidden border border-stone-800 bg-[#171615] text-stone-100 shadow-sm">
      <div className="flex items-center justify-between px-4 py-2 bg-[#201e1c] border-b border-stone-800/90 text-[11px] font-mono text-stone-400">
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-1.5 py-0.5 rounded bg-stone-800 text-stone-300 uppercase text-[10px]">
            {language}
          </span>
          {filename && <span className="truncate text-stone-300">{filename}</span>}
        </div>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-stone-800 text-stone-300 hover:text-white transition shrink-0"
          aria-label="Copy code snippet"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-emerald-400">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-4 text-xs font-mono leading-relaxed overflow-x-auto text-stone-100">
        <code>{code}</code>
      </pre>
    </div>
  );
};

interface DocCalloutProps {
  variant?: 'security' | 'note' | 'warning';
  title: string;
  children: React.ReactNode;
}

export const DocCallout: React.FC<DocCalloutProps> = ({
  variant = 'note',
  title,
  children
}) => {
  const styles =
    variant === 'security'
      ? {
          wrap: 'bg-[#f3faf2] border-[#cde8c9]',
          icon: <ShieldCheck aria-hidden="true" className="w-4 h-4 text-[#2D8653] shrink-0 mt-0.5" />,
          title: 'text-[#1f4f32]'
        }
      : variant === 'warning'
        ? {
            wrap: 'bg-[#fef6ec] border-[#edd0aa]',
            icon: <AlertTriangle aria-hidden="true" className="w-4 h-4 text-[#c2542d] shrink-0 mt-0.5" />,
            title: 'text-[#8c361a]'
          }
        : {
            wrap: 'bg-[#faf6ef] border-[#e4ddd0]',
            icon: <Info aria-hidden="true" className="w-4 h-4 text-stone-700 shrink-0 mt-0.5" />,
            title: 'text-stone-900'
          };

  return (
    <div
      role="note"
      className={`rounded-xl border p-4 flex items-start gap-3 ${styles.wrap}`}
    >
      {styles.icon}
      <div className="space-y-1 text-xs sm:text-[13px] text-stone-700 leading-relaxed">
        <div className={`font-semibold ${styles.title}`}>{title}</div>
        <div>{children}</div>
      </div>
    </div>
  );
};

interface DocEndpointRowProps {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  auth: string;
  summary: string;
}

export const DocEndpointRow: React.FC<DocEndpointRowProps> = ({
  method,
  path,
  auth,
  summary
}) => {
  const badgeClass =
    method === 'GET'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : method === 'POST'
        ? 'bg-amber-50 text-amber-900 border-amber-200'
        : 'bg-rose-50 text-rose-800 border-rose-200';

  return (
    <tr className="border-t border-[#e4ddd0] align-top hover:bg-[#faf6ef]/70 transition-colors">
      <td className="py-3 px-3 whitespace-nowrap">
        <span
          className={`inline-block px-2 py-0.5 rounded font-mono text-[10px] font-semibold border ${badgeClass}`}
        >
          {method}
        </span>
      </td>
      <td className="py-3 px-3 font-mono text-xs text-stone-900 whitespace-nowrap">
        {path}
      </td>
      <td className="py-3 px-3 font-mono text-[11px] text-stone-500 whitespace-nowrap">
        {auth}
      </td>
      <td className="py-3 px-3 text-xs text-stone-600 leading-relaxed min-w-[240px]">
        {summary}
      </td>
    </tr>
  );
};
