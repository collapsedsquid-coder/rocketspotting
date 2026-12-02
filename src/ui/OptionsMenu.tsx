import { useEffect, useRef, useState } from 'react';
import type { CourseModel, Options, Theme, VoyageView } from './options';

/** The options menu: a gear button that opens a panel. New settings go in the panel. */
export function OptionsMenu({ options, onChange }: { options: Options; onChange: (o: Options) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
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
    <div className="options" ref={ref}>
      <button aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)} title="Options">⚙ Options</button>
      {open && <div className="options-panel" role="dialog" aria-label="Options">
        <h2>Options</h2>
        <label>Theme
          <select value={options.theme} onChange={e => onChange({ ...options, theme: e.target.value as Theme })}>
            <option value="system">match system</option><option value="light">light</option><option value="dark">night</option>
          </select>
        </label>
        <label>Voyage view
          <select value={options.voyageView} onChange={e => onChange({ ...options, voyageView: e.target.value as VoyageView })}>
            <option value="states">phases and states</option><option value="table">table</option>
          </select>
        </label>
        <label>Leg planner sums
          <select value={options.courseModel} onChange={e => onChange({ ...options, courseModel: e.target.value as CourseModel })}>
            <option value="stored">stored edges</option><option value="live">patched conics (live)</option>
          </select>
        </label>
        <p className="muted">Options are kept in this browser, not in saves.</p>
      </div>}
    </div>
  );
}
