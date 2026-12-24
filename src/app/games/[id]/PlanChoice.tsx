'use client';
import { useState } from 'react';
import { TRADEOFFS } from '@/lib/engine/explain';

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/**
 * One instruction (mentality, pressing, tempo...) with what the choice gives and
 * costs under it. Pointing at another choice shows that one's before picking it.
 */
export function PlanChoice({ kind, label, options, value, onChange, disabled, small }: {
  kind: string; label: string; options: readonly string[]; value: string; onChange: (v: string) => void; disabled?: boolean; small?: boolean;
}) {
  const [peek, setPeek] = useState<string | null>(null);
  const t = TRADEOFFS[kind]?.[peek ?? value];
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="lbl">{label}</span>
      <div className={small ? 'seg small' : 'seg'} role="group" aria-label={label} onPointerLeave={() => setPeek(null)}>
        {options.map((o) => (
          <button key={o} aria-pressed={value === o} disabled={disabled} onPointerEnter={(e) => { if (e.pointerType === 'mouse' && !disabled) setPeek(o); }}
            onClick={() => { setPeek(null); onChange(o); }}>{cap(o)}</button>
        ))}
      </div>
      <span className="tradeoff" data-peek={(peek !== null && peek !== value) || undefined} aria-live="polite">
        {t ? <><span><b>+</b>{t.gain}</span><span><b>−</b>{t.cost}</span></> : <span className="muted">No gain, no cost</span>}
      </span>
    </div>
  );
}
