import { createContext, useContext, useEffect, useId, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { editLength, parseLength } from '@/model/units';
import { useEditor } from './useEditor';

/** The id of the row's label, so a text box in the row is named by it for screen readers. */
const RowLabel = createContext<string | undefined>(undefined);

export function Row({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[7.5rem_1fr] items-center gap-2" title={hint}>
      <span id={id} className="truncate text-xs text-muted-foreground">{label}</span>
      <div className="min-w-0"><RowLabel.Provider value={id}>{children}</RowLabel.Provider></div>
    </div>
  );
}

/** A text box that commits on Enter or when it loses focus, and puts back the value on Escape. */
function CommitInput({ value, onCommit, className, ...rest }: { value: string; onCommit: (v: string) => boolean | void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState(value);
  const [bad, setBad] = useState(false);
  const labelledBy = useContext(RowLabel);
  useEffect(() => { setText(value); setBad(false); }, [value]);
  const commit = () => {
    if (text === value) return;
    const ok = onCommit(text);
    if (ok === false) setBad(true);
  };
  return (
    <Input
      aria-labelledby={rest['aria-label'] ? undefined : labelledBy}
      {...rest}
      value={text}
      aria-invalid={bad}
      className={cn('h-8 px-2 text-sm', bad && 'border-destructive', className)}
      onChange={(e) => { setText(e.target.value); setBad(false); }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); }
        if (e.key === 'Escape') { setText(value); setBad(false); (e.target as HTMLInputElement).blur(); }
      }}
    />
  );
}

export function TextField({ label, value, onChange, placeholder }: { label: string; value: string | undefined; onChange: (v: string | undefined) => void; placeholder?: string }) {
  return (
    <Row label={label}>
      <CommitInput value={value ?? ''} placeholder={placeholder} onCommit={(v) => onChange(v.trim() || undefined)} />
    </Row>
  );
}

export function LengthField({ label, value, onChange, min = 0, hint }: { label: string; value: number | undefined; onChange: (mm: number) => void; min?: number; hint?: string }) {
  const ed = useEditor();
  return (
    <Row label={label} hint={hint}>
      <CommitInput
        value={value === undefined ? '' : editLength(value, ed.units)}
        inputMode="decimal"
        onCommit={(t) => {
          const mm = parseLength(t, ed.units);
          if (mm === null || mm < min) return false;
          onChange(Math.round(mm * 10) / 10);
        }}
      />
    </Row>
  );
}

export function NumberField({ label, value, onChange, min, max, integer, step, hint }: {
  label: string; value: number | undefined; onChange: (v: number | undefined) => void; min?: number; max?: number; integer?: boolean; step?: number; hint?: string;
}) {
  return (
    <Row label={label} hint={hint}>
      <CommitInput
        value={value === undefined ? '' : String(value)}
        inputMode="decimal"
        step={step}
        onCommit={(t) => {
          if (!t.trim()) return onChange(undefined);
          const v = Number(t);
          if (!Number.isFinite(v) || (min !== undefined && v < min) || (max !== undefined && v > max) || (integer && !Number.isInteger(v))) return false;
          onChange(v);
        }}
      />
    </Row>
  );
}

export function PointField({ label, value, onChange }: { label: string; value: [number, number]; onChange: (p: [number, number]) => void }) {
  const ed = useEditor();
  const set = (i: 0 | 1) => (t: string) => {
    const v = parseLength(t, ed.units);
    if (v === null) return false;
    const p: [number, number] = [...value];
    p[i] = Math.round(v * 10) / 10;
    onChange(p);
  };
  return (
    <Row label={label}>
      <div className="grid grid-cols-2 gap-1.5">
        <CommitInput aria-label={`${label} x`} value={editLength(value[0], ed.units)} onCommit={set(0)} />
        <CommitInput aria-label={`${label} y`} value={editLength(value[1], ed.units)} onCommit={set(1)} />
      </div>
    </Row>
  );
}

export function SelectField<T extends string>({ label, value, options, onChange, placeholder, bare }: {
  label: string; value: T | undefined; options: { value: T; label: string }[]; onChange: (v: T) => void; placeholder?: string;
  /** Without the label column, for use inside a row of its own. */
  bare?: boolean;
}) {
  const select = (
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger className="h-8 px-2 text-sm [&>span]:min-w-0 [&>span]:text-left [&>svg]:shrink-0" aria-label={label}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  if (bare) return select;
  return (
    <Row label={label}>
      <Select value={value} onValueChange={(v) => onChange(v as T)}>
        <SelectTrigger className="h-8 px-2 text-sm [&>span]:min-w-0 [&>span]:text-left [&>svg]:shrink-0" aria-label={label}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Row>
  );
}

/**
 * A tick box for a setting that has a default. Shows the setting in force; ticking or unticking
 * stores it on the element. "(default)" shows when the element doesn't set it.
 */
export function CheckField({ label, value, fallback, onChange, hint }: { label: string; value: boolean | undefined; fallback?: boolean; onChange: (v: boolean) => void; hint?: string }) {
  const id = useId();
  const on = value ?? fallback ?? false;
  return (
    <div className="flex items-center gap-2" title={hint}>
      <Checkbox id={id} checked={on} onCheckedChange={(c) => onChange(c === true)} />
      <Label htmlFor={id} className="text-xs font-normal">
        {label}
        {value === undefined && fallback !== undefined && <span className="ml-1 text-muted-foreground">(default)</span>}
      </Label>
    </div>
  );
}

export function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="space-y-2 border-b border-border px-4 py-3 last:border-b-0">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: boolean }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-2 text-sm', sub && 'pl-3 text-xs')}>
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums">{value}</span>
    </div>
  );
}
