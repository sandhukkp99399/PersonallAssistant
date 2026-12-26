import { AlertCircle, CheckCircle2, LoaderCircle, type LucideIcon, X } from 'lucide-react';
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useId, useRef } from 'react';
import { messageOf } from '../services/api';
import { useToasts } from '../stores/toast';

const VARIANTS = {
  primary: 'bg-accent text-on-accent hover:opacity-90',
  secondary: 'border bg-surface hover:bg-sunken',
  ghost: 'text-muted hover:bg-sunken hover:text-ink',
  danger: 'bg-danger-soft text-danger hover:opacity-80',
};
interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof VARIANTS;
  busy?: boolean;
  icon?: LucideIcon;
  small?: boolean;
}
export function Button({ variant = 'secondary', busy, icon: Icon, small, children, className = '', disabled, ...p }: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      aria-busy={busy}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition disabled:opacity-50 ${small ? 'min-h-8 px-2.5 text-sm' : 'min-h-10 px-3.5'} ${VARIANTS[variant]} ${className}`}
      {...p}
    >
      {busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden /> : Icon && <Icon size={16} aria-hidden />}
      {children}
    </button>
  );
}
export function IconButton({
  label,
  icon: Icon,
  className = '',
  active,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: LucideIcon; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex size-10 shrink-0 items-center justify-center rounded-lg transition disabled:opacity-40 ${active ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-sunken hover:text-ink'} ${className}`}
      {...p}
    >
      <Icon size={18} aria-hidden />
    </button>
  );
}
export function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: (a: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode;
}) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': note ? `${id}-n` : undefined })}
      {note && (
        <p id={`${id}-n`} className={`mt-1 text-sm ${error ? 'text-danger' : 'text-muted'}`}>
          {note}
        </p>
      )}
    </div>
  );
}
export function Switch({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div>
        <span id={id} className="font-medium">
          {label}
        </span>
        {hint && <p className="text-sm text-muted">{hint}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={id}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition disabled:opacity-50 ${checked ? 'border-accent bg-accent' : 'bg-sunken'}`}
      >
        <span
          className={`absolute top-0.5 left-0.5 size-[1.125rem] rounded-full transition ${checked ? 'translate-x-5 bg-on-accent' : 'bg-muted'}`}
        />
      </button>
    </div>
  );
}
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onClose={onClose}
      onMouseDown={(e) => e.target === ref.current && ref.current?.close()}
      className="m-auto max-h-[90dvh] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border bg-surface p-0"
    >
      <div className="p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id={id} className="text-lg font-semibold">
            {title}
          </h2>
          <IconButton label="Close" icon={X} onClick={() => ref.current?.close()} className="-mr-2" />
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Confirm({
  title,
  body,
  action,
  onConfirm,
  onClose,
}: {
  title: string;
  body: string;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      <p className="text-muted">{body}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>Keep</Button>
        <Button
          variant="danger"
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {action}
        </Button>
      </div>
    </Modal>
  );
}
export function Page({ title, actions, children, intro }: { title: string; intro?: string; actions?: ReactNode; children: ReactNode }) {
  useEffect(() => {
    document.title = `${title} · Personal Assistant`;
  }, [title]);
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 lg:py-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {intro && <p className="mt-1 max-w-prose text-muted">{intro}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}
export function Tabs<T extends string>({
  value,
  onChange,
  items,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  items: readonly (readonly [T, string])[];
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex max-w-full gap-1 overflow-x-auto rounded-lg bg-sunken p-1">
      {items.map(([v, text]) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={v === value}
          onClick={() => onChange(v)}
          className={`min-h-8 rounded-md px-3 text-sm font-medium whitespace-nowrap ${v === value ? 'bg-surface shadow-sm' : 'text-muted hover:text-ink'}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
export function Empty({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <Icon size={26} className="mb-3 text-muted" aria-hidden />
      <p className="font-medium">{title}</p>
      {children && <p className="mt-1 max-w-sm text-sm text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
export const Skeleton = ({ rows = 3 }: { rows?: number }) => (
  <div aria-label="Loading" role="status" className="space-y-3 p-4">
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="h-10 animate-pulse rounded-lg bg-sunken" />
    ))}
  </div>
);
export const ErrorNote = ({ error, retry }: { error: unknown; retry?: () => void }) => (
  <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-danger-soft p-4 text-danger">
    <AlertCircle size={18} aria-hidden />
    <span className="flex-1">{typeof error === 'string' ? error : messageOf(error)}</span>
    {retry && (
      <Button small onClick={retry}>
        Try again
      </Button>
    )}
  </div>
);
/** Loading, error, empty and loaded states for one query. */
export function Async<T>({
  query,
  empty,
  isEmpty,
  children,
  rows,
}: {
  query: { data?: T; error: unknown; refetch: () => unknown };
  empty?: ReactNode;
  isEmpty?: (d: T) => boolean;
  rows?: number;
  children: (d: T) => ReactNode;
}) {
  if (query.data === undefined)
    return query.error ? <ErrorNote error={query.error} retry={() => void query.refetch()} /> : <Skeleton rows={rows} />;
  return <>{isEmpty?.(query.data) ? empty : children(query.data)}</>;
}
export function Toaster() {
  const items = useToasts((s) => s.items);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-20 z-50 flex flex-col items-center gap-2 lg:bottom-6">
      {items.map((t) => (
        <div key={t.id} className="flex max-w-md items-center gap-2 rounded-lg bg-ink px-4 py-2.5 text-bg shadow-lg">
          {t.tone === 'ok' ? <CheckCircle2 size={17} aria-hidden /> : <AlertCircle size={17} aria-hidden />}
          {t.text}
        </div>
      ))}
    </div>
  );
}
export const Meter = ({ value, label }: { value: number; label: string }) => (
  <div
    role="progressbar"
    aria-valuenow={value}
    aria-valuemin={0}
    aria-valuemax={100}
    aria-label={`${label} progress`}
    className="mt-1.5 h-2 overflow-hidden rounded-full bg-sunken"
  >
    <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${value}%` }} />
  </div>
);
