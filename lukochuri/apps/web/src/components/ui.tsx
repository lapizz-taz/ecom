// Small building blocks. Tap targets are at least 48px; the primary action is the only lantern
// button on a screen.

import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useId, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { buzz, play } from '../lib/feedback';
import { Icon, type IconName } from './Icon';

type Variant = 'primary' | 'secondary' | 'ghost';

export function Button({
  variant = 'secondary',
  icon,
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; icon?: IconName }) {
  const base =
    'inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl px-5 font-semibold transition-[transform,background-color,opacity,box-shadow] duration-200 ease-[var(--ease-out-expo)] active:scale-[0.97] disabled:opacity-40 disabled:active:scale-100';
  const look: Record<Variant, string> = {
    primary:
      'min-h-14 bg-lantern text-ember text-[1.0625rem] shadow-[0_8px_24px_-8px_rgb(255_179_33/0.55)] hover:brightness-[1.06]',
    secondary: 'bg-dusk-2 text-paper hover:bg-dusk-3',
    ghost: 'text-mist hover:text-paper hover:bg-dusk-2',
  };
  return (
    <button type="button" className={`${base} ${look[variant]} ${className}`} {...rest}>
      {icon && <Icon name={icon} size={20} />}
      {children}
    </button>
  );
}

export function IconButton({
  icon,
  label,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`grid size-12 shrink-0 place-items-center rounded-2xl text-mist transition-colors hover:bg-dusk-2 hover:text-paper ${className}`}
      {...rest}
    >
      <Icon name={icon} />
    </button>
  );
}

/** A row of mutually exclusive choices (radio group). */
export function Segmented<V extends string | number | boolean>({
  label,
  value,
  options,
  onChange,
  compact = false,
}: {
  label: string;
  value: V;
  options: { value: V; label: string }[];
  onChange: (value: V) => void;
  compact?: boolean;
}) {
  const id = useId();
  return (
    <div role="radiogroup" aria-labelledby={id} className={compact ? '' : 'space-y-2'}>
      <div id={id} className={compact ? 'sr-only' : 'text-sm font-medium text-mist'}>
        {label}
      </div>
      <div className="flex gap-1 rounded-2xl bg-dusk p-1">
        {options.map((o) => {
          const on = o.value === value;
          return (
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(o.value)}
              className={`tabular min-h-11 flex-1 rounded-xl px-2 text-[0.9375rem] font-semibold transition-colors duration-200 ${
                on
                  ? 'bg-dusk-3 text-paper shadow-[0_2px_8px_-2px_rgb(0_0_0/0.5)]'
                  : 'text-fog hover:text-mist'
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function Switch({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex min-h-12 w-full items-center gap-4 rounded-2xl py-2 text-left"
    >
      <span className="flex-1">
        <span className="block font-medium text-paper">{label}</span>
        {hint && <span className="block text-sm text-fog">{hint}</span>}
      </span>
      <span
        className={`relative h-7 w-12 shrink-0 rounded-full transition-colors duration-200 ${
          checked ? 'bg-lantern' : 'bg-dusk-3'
        }`}
      >
        <span
          className={`absolute top-1 size-5 rounded-full transition-[left,background-color] duration-200 ease-[var(--ease-out-expo)] ${
            checked ? 'left-6 bg-ember' : 'left-1 bg-mist'
          }`}
        />
      </span>
    </button>
  );
}

/** A confirm dialog. Used only where the action loses something (leaving a game). */
export function Dialog({
  open,
  title,
  body,
  confirm,
  cancel,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: string;
  confirm: string;
  cancel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center bg-night/70 p-4 backdrop-blur-sm sm:items-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onCancel}
        >
          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={id}
            className="safe-bottom w-full max-w-sm rounded-[var(--radius-card)] bg-dusk-2 p-6 shadow-[0_24px_60px_-12px_rgb(0_0_0/0.7)]"
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 36 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id={id} className="text-xl font-bold text-balance">
              {title}
            </h2>
            <p className="mt-2 text-mist">{body}</p>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <Button onClick={onCancel} autoFocus>
                {cancel}
              </Button>
              <Button variant="primary" className="!min-h-12" onClick={onConfirm}>
                {confirm}
              </Button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Toast({ message, onDone }: { message: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(onDone, 3200);
    return () => clearTimeout(t);
  }, [message, onDone]);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center p-4 safe-bottom">
      <AnimatePresence>
        {message && (
          <motion.div
            role="status"
            className="pointer-events-auto rounded-2xl bg-paper px-4 py-3 font-medium text-night shadow-[0_12px_32px_-8px_rgb(0_0_0/0.6)]"
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
          >
            {message}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** A countdown ring around a number. `left` and `total` in seconds. */
export function TimerRing({
  left,
  total,
  size = 160,
  label,
}: {
  left: number;
  total: number;
  size?: number;
  label: string;
}) {
  const r = 46;
  const c = 2 * Math.PI * r;
  const frac = total > 0 ? Math.max(0, Math.min(1, left / total)) : 0;
  const low = left <= 5;
  // The last five seconds tick.
  useEffect(() => {
    if (left > 0 && left <= 5) {
      play('tick');
      buzz('tick');
    }
  }, [left]);
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--color-dusk-3)" strokeWidth="5" />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke={low ? 'var(--color-paper)' : 'var(--color-glow)'}
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
          style={{ transition: 'stroke-dashoffset 0.25s linear, stroke 0.3s' }}
        />
      </svg>
      <span
        role="timer"
        aria-label={label}
        className="tabular font-bold tracking-tight"
        style={{ fontSize: size * 0.3 }}
      >
        {label}
      </span>
    </div>
  );
}

export function Section({
  title,
  children,
  aside,
}: {
  title: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** A panel that slides up from the bottom, for a group of choices. Done (or Escape) closes it. */
export function Sheet({
  open,
  title,
  done,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  done: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center bg-night/70 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby={id}
            className="safe-bottom flex max-h-[90svh] w-full max-w-md flex-col rounded-t-[var(--radius-card)] bg-dusk-2 shadow-[0_-24px_60px_-12px_rgb(0_0_0/0.7)]"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 420, damping: 40 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 px-5 pt-3 pb-2">
              <span
                aria-hidden="true"
                className="absolute top-2 left-1/2 h-1 w-10 -translate-x-1/2 rounded-full bg-line"
              />
              <h2 id={id} className="flex-1 pt-2 text-xl font-bold">
                {title}
              </h2>
              <button
                type="button"
                autoFocus
                onClick={onClose}
                className="mt-2 min-h-11 rounded-xl px-3 font-semibold text-lantern hover:bg-dusk-3"
              >
                {done}
              </button>
            </div>
            <div className="overflow-y-auto overscroll-contain px-5 pt-2 pb-6">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
