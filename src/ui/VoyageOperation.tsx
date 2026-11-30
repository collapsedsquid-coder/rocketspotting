import { useEffect, useState } from 'react';
import type { Operation } from '../data/schema';

/** The voyage's operation: a free-text tag of the player's own, or none. Suggests the ones in use. */
export function VoyageOperation({ operation, description, known, onSave }: { operation?: string; description?: string; known: string[]; onSave: (op: string) => void }) {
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
      {operation ? <span className="chip op-chip" title={description}>{operation}</span> : <span className="muted">No operation.</span>}{' '}
      <button className="link edit" onClick={() => setEditing(true)} title="Set the operation">✎ edit</button>
      {description && <span className="muted op-desc"> · {description}</span>}
    </p>
  );
}

/** An operation's description, shown when the voyage list is narrowed to it, and editable there. */
export function OperationPanel({ op, onSave }: { op: Operation; onSave: (description: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(op.description ?? '');
  useEffect(() => { setText(op.description ?? ''); setEditing(false); }, [op.name, op.description]);
  if (editing) return (
    <div className="op-panel editing">
      <textarea value={text} rows={4} autoFocus onChange={e => setText(e.target.value)} placeholder="What is this operation for?"
        onKeyDown={e => { if (e.key === 'Escape') { setText(op.description ?? ''); setEditing(false); } }} />
      <div><button onClick={() => { onSave(text.trim()); setEditing(false); }}>Save</button> <button onClick={() => { setText(op.description ?? ''); setEditing(false); }}>Cancel</button></div>
    </div>
  );
  return (
    <div className="op-panel">
      {op.description ? <span>{op.description}</span> : <span className="muted">No description.</span>}{' '}
      <button className="link edit" onClick={() => setEditing(true)} title="Describe this operation">✎ edit</button>
    </div>
  );
}
