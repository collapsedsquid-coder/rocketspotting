import { useEffect, useState } from 'react';

/** The voyage's operation: a free-text tag of the player's own, or none. Suggests the ones in use. */
export function VoyageOperation({ operation, known, onSave }: { operation?: string; known: string[]; onSave: (op: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(operation ?? '');
  useEffect(() => { setText(operation ?? ''); setEditing(false); }, [operation]);
  const save = () => { onSave(text.trim()); setEditing(false); };
  if (editing) return (
    <p className="voyage-op editing">
      <label>Operation <input list="known-operations" value={text} autoFocus placeholder="none"
        onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setText(operation ?? ''); setEditing(false); } }} /></label>
      <datalist id="known-operations">{known.map(k => <option key={k} value={k} />)}</datalist>
      <button onClick={save}>Save</button> <button onClick={() => { setText(operation ?? ''); setEditing(false); }}>Cancel</button>
    </p>
  );
  return (
    <p className="voyage-op">
      {operation ? <span className="chip op-chip">{operation}</span> : <span className="muted">No operation.</span>}{" "}
      <button className="link edit" onClick={() => setEditing(true)} title="Set the operation">✎ edit</button>
    </p>
  );
}
