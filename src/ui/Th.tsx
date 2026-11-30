import { useEffect, useRef, useState, type ReactNode } from 'react';

/** A table header with a "?" that shows a short tip on hover or focus. */
export function Th({ children, tip }: { children: ReactNode; tip: string }) {
  return (
    <th>
      {children}
      <span className="tip" tabIndex={0} role="note" aria-label={tip}>?<span className="bubble">{tip}</span></span>
    </th>
  );
}

/** Inline text with a hover/focus tip, e.g. "prep" in the mission-time column. */
export function Hint({ children, tip }: { children: ReactNode; tip: string }) {
  return <span className="hint" tabIndex={0} aria-label={tip}>{children}<span className="bubble">{tip}</span></span>;
}

/** A value you click to open a small panel (closes on outside click or Escape). */
export function ClickTip({ label, children }: { label: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  return (
    <span className="clicktip" ref={ref}>
      <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>
      {open && <span className="panel" role="dialog">{children}</span>}
    </span>
  );
}
