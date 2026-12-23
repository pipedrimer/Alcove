import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import type { NetworkMode, ToastItem } from '../../types/treasury';
import { DEMO_W_ADDRESS, explorerTxUrl } from '../../lib/deployment';

/* ── Dialog behaviour shared by Modal and Drawer ──────────────────────────── */

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Moves focus in, keeps Tab inside, closes on Escape, locks scrolling, returns focus on close. */
function useDialog(open: boolean, onClose: () => void) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    surfaceRef.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      const surface = surfaceRef.current;
      if (e.key !== 'Tab' || !surface) return;
      const items = Array.from(surface.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.getClientRects().length > 0
      );
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = !surface.contains(active);
      if (e.shiftKey && (active === first || active === surface || outside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || outside)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [open]);

  return surfaceRef;
}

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
  neutral: 'bg-[#6B6B66]',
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
          <CopyGlyph className="h-3 w-3 shrink-0 text-[#6B6B66] group-hover:text-[#111111]" />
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

export function WAddressTerm({
  example = DEMO_W_ADDRESS,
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
      className={`inline-flex cursor-help items-center rounded border border-[#DCDCD6] bg-[#ECEBE5] px-1.5 py-0.5 font-mono text-[12px] text-[#111111] underline decoration-dotted decoration-[#6B6B66] underline-offset-2 ${className}`}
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
            Deposit address (CAP-0084, 69 characters)
          </span>
          <span className="mt-0.5 block text-[#D6D5CE]">
            A Stellar address that holds a contract and an account number. All W... addresses here
            point to the same vault, so a new customer needs no new contract.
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
  const surfaceRef = useDialog(open, onClose);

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
        className={`modal-surface w-full ${maxWidth} rounded-xl border border-[#E6E5DF] max-h-[calc(100dvh-2rem)] overflow-y-auto bg-white shadow-[0_12px_36px_rgba(17,17,17,0.08)] focus:outline-none`}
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
            className="pressable rounded-lg p-1.5 text-[#6B6B66] hover:bg-[#F3F2EE] hover:text-[#111111] cursor-pointer"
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
  const surfaceRef = useDialog(open, onClose);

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
            className="pressable rounded-lg p-1.5 text-[#6B6B66] hover:bg-[#F3F2EE] hover:text-[#111111] cursor-pointer"
          >
            <CloseGlyph className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>
  );
}

/* ── QR code ──────────────────────────────────────────────────────────────── */

export function QrCode({ value, size = 188 }: { value: string; size?: number }) {
  const { path, viewBox } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(value);
    qr.make();
    const cells = qr.getModuleCount();
    const quietZone = 4;
    let d = '';
    for (let r = 0; r < cells; r++) {
      for (let c = 0; c < cells; c++) {
        if (qr.isDark(r, c)) d += `M${c + quietZone} ${r + quietZone}h1v1h-1z`;
      }
    }
    return { path: d, viewBox: cells + quietZone * 2 };
  }, [value]);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewBox} ${viewBox}`}
      shapeRendering="crispEdges"
      className="shrink-0 rounded-xl border border-[#E6E5DF] bg-white"
      role="img"
      aria-label={`QR code for ${value}`}
    >
      <rect width={viewBox} height={viewBox} fill="#FFFFFF" />
      <path d={path} fill="#111111" />
    </svg>
  );
}

/* ── Live / Simulated label and explorer link ─────────────────────────────── */

export function SourceTag({ mode, className }: { mode: NetworkMode; className?: string }) {
  return mode === 'testnet' ? (
    <Badge tone="emerald" dot className={className}>
      Live Testnet
    </Badge>
  ) : (
    <Badge tone="gold" dot className={className}>
      Simulated
    </Badge>
  );
}

/** Only for transactions that Stellar Testnet confirmed. */
export function TxLink({ hash, className = '' }: { hash: string; className?: string }) {
  return (
    <a
      href={explorerTxUrl(hash)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open transaction ${hash.slice(0, 8)} on Stellar Expert`}
      className={`font-mono text-[11.5px] font-medium text-[#1D4ED8] hover:underline ${className}`}
    >
      {hash.slice(0, 8)}… ↗
    </a>
  );
}

/* ── Page header ──────────────────────────────────────────────────────────── */

export function PageHeader({
  title,
  mode,
  children,
  actions,
}: {
  title: string;
  mode: NetworkMode;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0">
        <SourceTag mode={mode} />
        <h1 className="font-editorial mt-3 text-4xl text-[#111111] sm:text-5xl">{title}</h1>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-[#5C5C58]">{children}</p>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div>}
    </header>
  );
}

/* ── Form field ───────────────────────────────────────────────────────────── */

export const INPUT_CLASS =
  'h-10 w-full rounded-lg border border-[#DCDCD6] bg-white px-3 text-sm text-[#111111] placeholder:text-[#6B6B66] disabled:opacity-50';

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  error?: string | null;
  children: (id: string, describedBy: string | undefined) => React.ReactNode;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error || hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-[#5C5C58]">
        {label}
      </label>
      {children(id, note ? noteId : undefined)}
      {note && (
        <p id={noteId} className={`mt-1.5 text-xs ${error ? 'text-[#B91C1C]' : 'text-[#6B6B66]'}`}>
          {note}
        </p>
      )}
    </div>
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
      className="fixed bottom-4 inset-x-4 sm:left-auto sm:right-5 z-50 flex sm:w-full sm:max-w-sm flex-col gap-2.5 pointer-events-none"
      role="region"
      aria-label="Notifications"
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
              className="rounded-md p-1 text-[#6B6B66] hover:bg-[#F3F2EE] hover:text-[#111111] cursor-pointer"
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
