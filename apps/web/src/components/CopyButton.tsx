'use client';

import { useState } from 'react';
import { FiCheck, FiCopy } from 'react-icons/fi';

export function CopyButton({
  value,
  label,
  className = '',
}: {
  value: string;
  label: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      title={copied ? 'Copied' : `Copy ${label}`}
      className={`inline-flex h-7 items-center gap-1 rounded border border-[var(--line)] bg-[var(--sheet)] px-2 text-[11.5px] font-medium text-[var(--ink-2)] transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--hover)] hover:text-[var(--ink)] active:translate-y-px ${className}`}
    >
      {copied ? (
        <FiCheck className="h-3 w-3 shrink-0 text-[var(--ready-ink)]" aria-hidden="true" />
      ) : (
        <FiCopy className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}
