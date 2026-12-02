import { useEffect, useRef, useState } from 'react';

/** The game menu: loading and saving, and going back to the starter scenario. */
export function GameMenu({ onFiles, onSave, onReset }: { onFiles: (f: FileList | null) => void; onSave: () => void; onReset: () => void }) {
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
      <button aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)} title="Menu">☰ Menu</button>
      {open && <div className="options-panel game-menu" role="menu" aria-label="Menu">
        <label className="btn" role="menuitem">Load save or mod… <input type="file" accept=".json" multiple hidden onChange={e => { onFiles(e.target.files); setOpen(false); }} /></label>
        <button role="menuitem" onClick={() => { onSave(); setOpen(false); }}>Download save</button>
        <button role="menuitem" onClick={() => { onReset(); setOpen(false); }}>Reset to starter</button>
      </div>}
    </div>
  );
}
