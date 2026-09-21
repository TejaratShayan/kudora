import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { autoDir, numericFontClass } from '@/lib/format';
import { useEscape, useFocusTrap, useScrollLock } from '@/lib/hooks';
import { Button } from './Button';

/**
 * The form vocabulary for the configuration screens.
 *
 * Every control here is deliberately plain. These screens are where somebody
 * changes what a Kudo is worth and what the store charges, and the interface
 * should be legible and boring rather than clever — a settings screen that is
 * fun to use is a settings screen somebody is playing with.
 */

export function Field({
  label,
  hint,
  flag,
  children,
  className,
}: {
  label: string;
  hint?: string;
  /** The AFFECTS MONEY marker, and nothing else — see the note in `MoneyFlag`. */
  flag?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn('flex flex-col gap-1.5', className)}>
      <span className="flex flex-wrap items-center gap-2">
        <span className="label-caps">{label}</span>
        {flag}
      </span>
      {children}
      {hint && <span className="text-xs text-muted-2">{hint}</span>}
    </label>
  );
}

/**
 * The one flag in the app that says "this changes money".
 *
 * It is a component rather than a class string so it cannot be applied casually:
 * the moment it decorates a field that does not move coins, it stops being read
 * on the fields that do.
 */
export function MoneyFlag() {
  const { t } = useTranslation();
  return (
    <span className="rounded-flag border border-warn-line bg-warn-soft px-1.5 py-0.5 text-2xs font-bold tracking-[0.06em] text-warn uppercase">
      {t('settings.affectsMoney')}
    </span>
  );
}

export function TextInput({
  value,
  onChange,
  placeholder,
  dir,
  mono = false,
  disabled = false,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  dir?: 'ltr' | 'rtl';
  mono?: boolean;
  disabled?: boolean;
}) {
  const locale = useLocale();
  return (
    <input
      value={value}
      // Follows what is typed, and the page while empty — see autoDir.
      dir={autoDir(value, dir)}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      // 16px: anything smaller makes iOS zoom the viewport on focus, and these
      // screens are edited on a laptop but checked on a phone.
      className={cn('field px-3.5 py-2.5 text-lg', mono && numericFontClass(locale))}
    />
  );
}

export function TextArea({
  value,
  onChange,
  rows = 3,
  dir,
  placeholder,
}: {
  value: string;
  onChange: (next: string) => void;
  rows?: number;
  dir?: 'ltr' | 'rtl';
  placeholder?: string;
}) {
  return (
    <textarea
      value={value}
      dir={autoDir(value, dir)}
      rows={rows}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="field resize-y px-3.5 py-2.5 text-lg leading-[1.55]"
    />
  );
}

/**
 * An English box and a Persian box, side by side, always.
 *
 * Not a single field with a language toggle. A toggle lets somebody save a
 * reward that exists in one language and is blank in the other, and they will
 * never see the blank one — the person who does is a colleague reading the store
 * in Persian and finding an empty card. Both boxes visible means both get filled.
 */
export function I18nInput({
  value,
  onChange,
  multiline = false,
}: {
  value: { en: string; fa: string };
  onChange: (next: { en: string; fa: string }) => void;
  multiline?: boolean;
}) {
  const Control = multiline ? TextArea : TextInput;
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div className="flex flex-col gap-1">
        <span className="text-2xs font-semibold text-muted-3">English</span>
        <Control value={value.en} dir="ltr" onChange={(en) => onChange({ ...value, en })} />
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-2xs font-semibold text-muted-3" lang="fa">
          فارسی
        </span>
        <Control value={value.fa} dir="rtl" onChange={(fa) => onChange({ ...value, fa })} />
      </div>
    </div>
  );
}

export function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  /** Renders an empty box for null — "unlimited", not zero. */
  nullable = false,
  suffix,
}: {
  value: number | null;
  onChange: (next: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  nullable?: boolean;
  suffix?: string;
}) {
  const locale = useLocale();
  return (
    <span className="flex items-center gap-2">
      <input
        type="number"
        inputMode="numeric"
        value={value ?? ''}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const raw = e.target.value;
          /**
           * An empty box is NULL when the field allows it, and null means
           * "unlimited" on every field that uses it — stock, daily limit,
           * voucher TTL. Coercing it to 0 would silently mean "sold out",
           * "nobody may buy this" and "expires immediately".
           */
          if (raw === '') onChange(nullable ? null : 0);
          else onChange(Number(raw));
        }}
        className={cn('field w-32 px-3 py-2.5 text-lg', numericFontClass(locale))}
      />
      {suffix && <span className="text-sm text-muted-2">{suffix}</span>}
    </span>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
  flag,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
  flag?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-md font-semibold text-ink">{label}</span>
          {flag}
        </span>
        {hint && <span className="mt-1 block max-w-[58ch] text-sm text-muted-2">{hint}</span>}
      </span>

      {/*
        A real checkbox under a drawn switch. The native control keeps the label
        association, the keyboard behaviour and the forced-colours rendering that
        a div with `role="switch"` has to reimplement and usually gets wrong.
      */}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={cn(
          'pressable relative h-6 w-11 shrink-0 rounded-pill border transition-colors',
          checked ? 'border-accent-strong bg-accent-strong' : 'border-line-input bg-surface-alt',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'absolute top-0.5 size-4.5 rounded-full bg-surface shadow-nav transition-[inset-inline-start]',
            checked ? 'inset-inline-start-[22px]' : 'inset-inline-start-0.5',
          )}
        />
      </button>
    </div>
  );
}

export function Select<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (next: T) => void;
  options: { value: T; label: string }[];
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className="field px-3 py-2.5 text-lg"
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/**
 * The editor: a side sheet, not a centred modal.
 *
 * A reward has fourteen fields and a survey has an unbounded list of questions.
 * A centred dialog either scrolls inside a box floating in the middle of the
 * screen or grows until it is a page pretending to be a dialog; a sheet anchored
 * to the inline edge has the full height to work with and keeps the list it came
 * from visible behind it, which is what makes "is this the row I meant?"
 * answerable without closing anything.
 */
export function EditorSheet({
  open,
  title,
  subtitle,
  onClose,
  onSave,
  saving = false,
  saveLabel,
  error,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  onSave: () => void;
  saving?: boolean;
  saveLabel?: string;
  error?: string | null;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const trap = useFocusTrap(open);
  useEscape(onClose, open);
  useScrollLock(open);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-60 flex justify-end">
      <button
        type="button"
        aria-label={t('common.close')}
        onClick={onClose}
        className="absolute inset-0 bg-scrim"
      />

      <div
        ref={trap}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative flex h-full w-full max-w-[560px] flex-col bg-bg shadow-sheet"
      >
        <header className="flex items-start justify-between gap-4 border-b border-line-2 px-6 py-5">
          <div className="min-w-0">
            <h2 className="text-2xl font-bold tracking-[-0.02em] text-ink">{title}</h2>
            {subtitle && <p className="mt-1 max-w-[52ch] text-sm text-muted-2">{subtitle}</p>}
          </div>
          <Button size="sm" variant="ghost" onClick={onClose}>
            {t('common.close')}
          </Button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="flex flex-col gap-5">{children}</div>
        </div>

        <footer className="flex items-center gap-3 border-t border-line-2 px-6 py-4">
          <Button variant="primary" busy={saving} onClick={onSave}>
            {saveLabel ?? t('common.save')}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          {/*
            The server's own sentence, verbatim. These endpoints reject for real
            reasons — a duplicate slug, an instant voucher that also wants
            approval — and paraphrasing them into "Something went wrong" throws
            away the only part that tells the admin what to change.
          */}
          {error && (
            <p role="alert" className="min-w-0 flex-1 text-sm text-danger">
              {error}
            </p>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** A row in a configuration list: title, meta, and the controls at the end. */
export function ConfigRow({
  title,
  meta,
  badges,
  actions,
  dimmed = false,
}: {
  title: ReactNode;
  meta?: ReactNode;
  badges?: ReactNode;
  actions?: ReactNode;
  dimmed?: boolean;
}) {
  return (
    <li className={cn('card flex flex-wrap items-center gap-4 px-4.5 py-3.5', dimmed && 'opacity-65')}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-md font-semibold text-ink">{title}</span>
          {badges}
        </div>
        {meta && <p className="mt-0.5 text-sm text-muted-2">{meta}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </li>
  );
}

/** A small neutral marker: RETIRED, DRAFT, INSTANT. */
export function Pill({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'accent' | 'warn' | 'danger';
}) {
  const tones = {
    neutral: 'bg-surface-alt text-muted',
    accent: 'border border-accent-line bg-accent-soft text-accent-strong',
    warn: 'border border-warn-line bg-warn-soft text-warn',
    danger: 'bg-danger-soft text-danger',
  } as const;

  return (
    <span
      className={cn(
        'rounded-flag px-1.5 py-0.5 text-2xs font-bold tracking-[0.06em] uppercase',
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}
