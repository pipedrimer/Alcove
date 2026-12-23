import React, { useEffect, useId, useRef, useState } from 'react';
import type { ToastItem } from '../../types/treasury';

/* ── Minimal Uniform-Stroke Inline Icons ──────────────────────────────────── */

function CheckGlyph({ className = 'h-3 w-3' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3.25 8.5 6.5 11.75 12.75 4.75" />
    </svg>
  );
}

function CopyGlyph({ className = 'h-3 w-3' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M3.5 10.5H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5" />
    </svg>
  );
}

function CloseGlyph({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

/* ── Panel ────────────────────────────────────────────────────────────────── */

export interface PanelProps extends React.HTMLAttributes<HTMLDivElement> {
  elevated?: boolean;
  accent?: 'none' | 'cyan' | 'gold' | 'crimson' | 'emerald';
}

const ACCENT_BORDER: Record<NonNullable<PanelProps['accent']>, string> = {
  none: 'border-[#E6E5DF]',
  cyan: 'border-[#BFDBFE]',
  gold: 'border-[#FDE68A]',
  crimson: 'border-[#FECACA]',
  emerald: 'border-[#A7F3D0]',
};

export function Panel({
  elevated = false,
  accent = 'none',
  className = '',
  children,
  ...rest
}: PanelProps) {
  return (
    <div
      className={`bg-white border rounded-xl ${
        elevated
          ? 'shadow-[0_1px_3px_rgba(0,0,0,0.04)]'
          : 'shadow-[0_1px_2px_rgba(0,0,0,0.03)]'
      } ${ACCENT_BORDER[accent]} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

/* ── Badge ────────────────────────────────────────────────────────────────── */

export type BadgeTone = 'neutral' | 'cyan' | 'gold' | 'emerald' | 'crimson';

const BADGE_STYLES: Record<BadgeTone, string> = {
  neutral: 'bg-[#F3F2EE] text-[#111111] border-[#E6E5DF]',
  cyan: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
  gold: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]',
  emerald: 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]',
  crimson: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]',
};

const BADGE_DOT_COLORS: Record<BadgeTone, string> = {
  neutral: 'bg-[#8A8A84]',
  cyan: 'bg-[#2563EB]',
  gold: 'bg-[#D97706]',
  emerald: 'bg-[#059669]',
  crimson: 'bg-[#DC2626]',
};

export interface BadgeProps {
  tone?: BadgeTone;
  dot?: boolean;
  pulse?: boolean;
  className?: string;
  children: React.ReactNode;
}

export function Badge({
  tone = 'neutral',
  dot = false,
  pulse = false,
  className = '',
  children,
}: BadgeProps) {
  const dotColor = BADGE_DOT_COLORS[tone];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tracking-[0.01em] whitespace-nowrap ${BADGE_STYLES[tone]} ${className}`}
    >
      {dot && (
        <span className="relative flex h-2 w-2 items-center justify-center">
          {pulse && (
            <span
              className={`status-pulse-ring absolute inline-flex h-full w-full rounded-full ${dotColor}`}
            />
          )}
          <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${dotColor}`} />
        </span>
      )}
      {children}
    </span>
  );
}

/* ── Button ───────────────────────────────────────────────────────────────── */

export type ButtonVariant = 'primary' | 'gold' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-[#111111] text-white font-medium border border-[#111111] hover:bg-[#262626] hover:border-[#262626]',
  gold:
    'bg-[#FFFBEB] text-[#92400E] font-medium border border-[#FDE68A] hover:bg-[#FEF3C7] hover:border-[#FCD34D]',
  secondary:
    'bg-white text-[#111111] font-medium border border-[#DCDCD6] hover:bg-[#F5F4F0] hover:border-[#CBCAC2]',
  ghost:
    'bg-transparent text-[#5C5C58] font-medium border border-transparent hover:bg-[#EFECE6] hover:text-[#111111]',
  danger:
    'bg-[#DC2626] text-white font-medium border border-[#DC2626] hover:bg-[#B91C1C] hover:border-[#B91C1C]',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs gap-1.5 rounded-lg',
  md: 'h-9.5 px-4 text-[13px] gap-2 rounded-lg',
  lg: 'h-11 px-5 text-sm gap-2 rounded-lg',
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  leftIcon,
  rightIcon,
  className = '',
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={props.type ?? 'button'}
      className={`pressable inline-flex items-center justify-center whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${className}`}
      {...props}
    >
      {leftIcon && <span className="shrink-0 flex items-center">{leftIcon}</span>}
      <span>{children}</span>
      {rightIcon && <span className="shrink-0 flex items-center">{rightIcon}</span>}
    </button>
  );
}

/* ── CopyChip ─────────────────────────────────────────────────────────────── */

export function CopyChip({
  value,
  display,
  className = '',
}: {
  value: string;
  display?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [tipRect, setTipRect] = useState<{ left: number; top: number; placeBelow: boolean } | null>(
    null
  );
  const btnRef = useRef<HTMLButtonElement>(null);
  const isTruncated = Boolean(display && display !== value);

  const openTip = () => {
    if (!isTruncated || !btnRef.current) return;
    const rect = btnRef.current.getBoundingClientRect();
    const placeBelow = rect.top < 110;
    const halfWidth = Math.min(180, (window.innerWidth - 32) / 2);
    const edgePad = halfWidth + 16;
    const clampedLeft = Math.min(
      Math.max(rect.left + rect.width / 2, edgePad),
      window.innerWidth - edgePad
    );
    setTipRect({
      left: clampedLeft,
      top: placeBelow ? rect.bottom + 8 : rect.top - 8,
      placeBelow,
    });
  };

  const closeTip = () => setTipRect(null);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Fallback ignored gracefully
    }
  };

  return (
    <span className="relative inline-flex max-w-full items-center">
      <button
        ref={btnRef}
        type="button"
        onClick={handleCopy}
        onMouseEnter={openTip}
        onMouseLeave={closeTip}
        onFocus={openTip}
        onBlur={closeTip}
        title={value}
        aria-label={copied ? `Copied ${value}` : `Copy ${value}`}
        className={`pressable group inline-flex max-w-full items-center gap-1.5 rounded-md border border-[#E6E5DF] bg-[#F3F2EE] px-2 py-1 font-mono text-[11.5px] text-[#111111] hover:border-[#CFCFC8] hover:bg-[#ECEBE5] cursor-pointer ${className}`}
      >
        <span className="truncate">{display ?? value}</span>
        {copied ? (
          <CheckGlyph className="h-3 w-3 shrink-0 text-[#065F46]" />
        ) : (
          <CopyGlyph className="h-3 w-3 shrink-0 text-[#8A8A84] group-hover:text-[#111111]" />
        )}
      </button>
      {isTruncated && tipRect && (
        <span
          role="tooltip"
          style={{
            position: 'fixed',
            left: `${tipRect.left}px`,
            top: `${tipRect.top}px`,
            transform: tipRect.placeBelow ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
          }}
          className="pointer-events-none z-[9999] w-max max-w-[min(360px,calc(100vw-2rem))] rounded-lg border border-[#262624] bg-[#111111] px-3 py-2 text-left font-mono text-[11px] leading-snug text-[#F7F6F3] shadow-[0_12px_32px_-8px_rgba(17,17,17,0.48)]"
        >
          <span className="block break-all text-white">{value}</span>
          <span className="mt-1 block font-sans text-[10.5px] text-[#A3A39D]">
            {copied ? 'Copied to clipboard' : 'Full value · click to copy'}
          </span>
        </span>
      )}
    </span>
  );
}

/* ── WAddressTerm (Inline W... badge with full live 69-char example on hover) */

const LIVE_W_EXAMPLE =
  'WDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIAAAAAAAAAAD5HWZO';

export function WAddressTerm({
  example = LIVE_W_EXAMPLE,
  className = '',
}: {
  example?: string;
  className?: string;
}) {
  const [tipRect, setTipRect] = useState<{ left: number; top: number; placeBelow: boolean } | null>(
    null
  );
  const elRef = useRef<HTMLSpanElement>(null);

  const openTip = () => {
    if (!elRef.current) return;
    const rect = elRef.current.getBoundingClientRect();
    const placeBelow = rect.top < 140;
    const halfWidth = Math.min(170, (window.innerWidth - 32) / 2);
    const edgePad = halfWidth + 16;
    const clampedLeft = Math.min(
      Math.max(rect.left + rect.width / 2, edgePad),
      window.innerWidth - edgePad
    );
    setTipRect({
      left: clampedLeft,
      top: placeBelow ? rect.bottom + 8 : rect.top - 8,
      placeBelow,
    });
  };

  return (
    <span
      ref={elRef}
      tabIndex={0}
      onMouseEnter={openTip}
      onMouseLeave={() => setTipRect(null)}
      onFocus={openTip}
      onBlur={() => setTipRect(null)}
      title={`CAP-0084 Muxed Contract Address (69 chars). Example: ${example}`}
      className={`inline-flex cursor-help items-center rounded border border-[#DCDCD6] bg-[#ECEBE5] px-1.5 py-0.5 font-mono text-[12px] text-[#111111] underline decoration-dotted decoration-[#8A8A84] underline-offset-2 ${className}`}
    >
      W...
      {tipRect && (
        <span
          role="tooltip"
          style={{
            position: 'fixed',
            left: `${tipRect.left}px`,
            top: `${tipRect.top}px`,
            transform: tipRect.placeBelow ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
          }}
          className="pointer-events-none z-[9999] w-[340px] max-w-[calc(100vw-2rem)] rounded-lg border border-[#262624] bg-[#111111] px-3 py-2.5 text-left font-sans text-[11.5px] leading-relaxed font-normal text-[#F7F6F3] shadow-[0_14px_34px_-8px_rgba(17,17,17,0.5)]"
        >
          <span className="block text-[11px] font-semibold text-white">
            Virtual Deposit Address (CAP-0084 · 69 chars)
          </span>
          <span className="mt-0.5 block text-[#D6D5CE]">
            &ldquo;W...&rdquo; is a Stellar Protocol 30 address format that combines one shared vault
            with a unique customer ID—no new contract needed.
          </span>
          <span className="mt-1.5 block rounded bg-white/10 px-2 py-1 font-mono text-[10.5px] break-all text-[#93C5FD]">
            {example}
          </span>
        </span>
      )}
    </span>
  );
}

/* ── Modal ────────────────────────────────────────────────────────────────── */

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = 'max-w-lg',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  const titleId = useId();
  const subtitleId = useId();
  const surfaceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    surfaceRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 backdrop-blur-[2px] p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={subtitle ? subtitleId : undefined}
    >
      <div
        ref={surfaceRef}
        tabIndex={-1}
        className={`modal-surface w-full ${maxWidth} rounded-xl border border-[#E6E5DF] bg-white shadow-[0_12px_36px_rgba(17,17,17,0.08)] overflow-hidden focus:outline-none`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#E6E5DF] px-6 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[15px] font-semibold text-[#111111]">
              {title}
            </h2>
            {subtitle && (
              <p id={subtitleId} className="mt-1 text-xs leading-relaxed text-[#5C5C58]">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="pressable rounded-lg p-1.5 text-[#8A8A84] hover:bg-[#F3F2EE] hover:text-[#111111] cursor-pointer"
          >
            <CloseGlyph className="h-4 w-4" />
          </button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}

/* ── Drawer ───────────────────────────────────────────────────────────────── */

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const titleId = useId();
  const subtitleId = useId();
  const surfaceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    surfaceRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/25 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={subtitle ? subtitleId : undefined}
    >
      <div
        ref={surfaceRef}
        tabIndex={-1}
        className="drawer-surface flex h-full w-full max-w-xl flex-col border-l border-[#E6E5DF] bg-white shadow-[0_0_32px_rgba(17,17,17,0.08)] focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#E6E5DF] px-6 py-5">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate text-[17px] font-semibold text-[#111111]">
              {title}
            </h2>
            {subtitle && (
              <p id={subtitleId} className="mt-0.5 truncate text-xs text-[#5C5C58]">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="pressable rounded-lg p-1.5 text-[#8A8A84] hover:bg-[#F3F2EE] hover:text-[#111111] cursor-pointer"
          >
            <CloseGlyph className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>
  );
}

/* ── Deterministic Precision QR SVG (for W... deposit modal) ─────────────── */

export function DeterministicQrSvg({ value, size = 188 }: { value: string; size?: number }) {
  const cells = 25;
  const grid: boolean[][] = Array.from({ length: cells }, () => Array(cells).fill(false));

  const drawFinder = (r0: number, c0: number) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const isEdge = r === 0 || r === 6 || c === 0 || c === 6;
        const isCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        grid[r0 + r][c0 + c] = isEdge || isCore;
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, cells - 7);
  drawFinder(cells - 7, 0);

  // Deterministic hash-seeded data modules from W... string
  let seed = 2166136261;
  for (let i = 0; i < value.length; i++) {
    seed ^= value.charCodeAt(i);
    seed = Math.imul(seed, 16777619) >>> 0;
  }

  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      const inFinder =
        (r < 8 && c < 8) || (r < 8 && c >= cells - 8) || (r >= cells - 8 && c < 8);
      if (inFinder) continue;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      grid[r][c] = ((seed >>> 24) & 1) === 1;
    }
  }

  const pad = 2;
  const viewBox = cells + pad * 2;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewBox} ${viewBox}`}
      className="rounded-xl border border-[#E6E5DF] bg-white p-2.5"
      role="img"
      aria-label={`QR code for ${value}`}
    >
      <rect width={viewBox} height={viewBox} fill="#FFFFFF" />
      {grid.map((row, r) =>
        row.map((filled, c) =>
          filled ? (
            <rect
              key={`${r}-${c}`}
              x={c + pad}
              y={r + pad}
              width={0.96}
              height={0.96}
              rx={0.14}
              fill="#111111"
            />
          ) : null
        )
      )}
    </svg>
  );
}

/* ── Toast Stack ──────────────────────────────────────────────────────────── */

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-5 right-5 z-50 flex w-full max-w-sm flex-col gap-2.5 pointer-events-none"
      role="region"
      aria-label="Treasury notifications"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((toast) => {
        const borderTone =
          toast.tone === 'emerald'
            ? 'border-[#A7F3D0]'
            : toast.tone === 'gold'
              ? 'border-[#FDE68A]'
              : toast.tone === 'crimson'
                ? 'border-[#FECACA]'
                : 'border-[#BFDBFE]';

        const dot =
          toast.tone === 'emerald'
            ? 'bg-[#059669]'
            : toast.tone === 'gold'
              ? 'bg-[#D97706]'
              : toast.tone === 'crimson'
                ? 'bg-[#DC2626]'
                : 'bg-[#2563EB]';

        return (
          <div
            key={toast.id}
            role={toast.tone === 'crimson' ? 'alert' : 'status'}
            className={`modal-surface pointer-events-auto flex items-start gap-3 rounded-xl border bg-white px-4 py-3 shadow-[0_4px_16px_rgba(17,17,17,0.07)] ${borderTone}`}
          >
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-[#111111]">{toast.title}</p>
              {toast.description && (
                <p className="mt-0.5 text-xs leading-relaxed text-[#5C5C58]">
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label={`Dismiss ${toast.title}`}
              className="rounded-md p-1 text-[#8A8A84] hover:bg-[#F3F2EE] hover:text-[#111111] cursor-pointer"
            >
              <CloseGlyph className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/* ── HoverHint (Accessible hover + focus tooltip popover) ────────────────── */

export function HoverHint({
  hint,
  title,
  position = 'top',
  align = 'center',
  children,
  className = '',
}: {
  hint: string;
  title?: string;
  position?: 'top' | 'bottom';
  align?: 'left' | 'center' | 'right';
  children: React.ReactNode;
  className?: string;
}) {
  const posClasses =
    position === 'bottom'
      ? 'top-full mt-2'
      : 'bottom-full mb-2';

  const alignClasses =
    align === 'left'
      ? 'left-0'
      : align === 'right'
        ? 'right-0'
        : 'left-1/2 -translate-x-1/2';

  const arrowPos =
    position === 'bottom'
      ? '-top-1 border-t border-l'
      : '-bottom-1 border-b border-r';

  const arrowAlign =
    align === 'left'
      ? 'left-4'
      : align === 'right'
        ? 'right-4'
        : 'left-1/2 -translate-x-1/2';

  return (
    <span className={`group/hint relative inline-flex items-center ${className}`}>
      {children}
      <span
        role="tooltip"
        className={`hidden md:block pointer-events-none invisible absolute z-[90] w-64 rounded-lg border border-[#262624] bg-[#111111] px-3 py-2 text-left text-[11.5px] leading-relaxed font-normal text-[#F7F6F3] opacity-0 shadow-[0_12px_32px_-8px_rgba(17,17,17,0.45)] transition-opacity duration-75 group-hover/hint:visible group-hover/hint:opacity-100 group-focus-within/hint:visible group-focus-within/hint:opacity-100 ${posClasses} ${alignClasses}`}
      >
        {title && (
          <span className="mb-0.5 block text-[11px] font-semibold tracking-tight text-white">
            {title}
          </span>
        )}
        <span className="block text-[#D6D5CE]">{hint}</span>
        <span
          aria-hidden="true"
          className={`absolute h-2 w-2 rotate-45 border-[#262624] bg-[#111111] ${arrowPos} ${arrowAlign}`}
        />
      </span>
    </span>
  );
}
