import { useEffect, useState } from 'react';


/** The voyage's operation: a free-text tag of the player's own, or none. Suggests the ones in use. */
export function VoyageOperation({ operation, description, known, onSave, onSaveDescription, readOnly }: {
  operation?: string; description?: string; known: string[]; onSave: (op: string) => void; onSaveDescription: (d: string) => void; readOnly?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(operation ?? '');
  const [describing, setDescribing] = useState(false);
  const [desc, setDesc] = useState(description ?? '');
  useEffect(() => { setText(operation ?? ''); setEditing(false); }, [operation]);
  useEffect(() => { setDesc(description ?? ''); setDescribing(false); }, [operation, description]);
  if (describing) return (
    <div className="voyage-op editing">
      <p><span className="chip op-chip">{operation}</span> <span className="muted">what is this operation for? Shared by all its voyages.</span></p>
      <textarea value={desc} rows={2} autoFocus onChange={e => setDesc(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') { setDesc(description ?? ''); setDescribing(false); } }} />
      <div className="bar"><button onClick={() => { onSaveDescription(desc.trim()); setDescribing(false); }}>Save description</button> <button onClick={() => { setDesc(description ?? ''); setDescribing(false); }}>Cancel</button></div>
    </div>
  );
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
      {!readOnly && <button className="link edit" onClick={() => setEditing(true)} title="Set this voyage's operation">✎ edit</button>}
      {operation && <>{' · '}<span className="muted op-desc">{description || 'No description.'}</span>{' '}
        {!readOnly && <button className="link edit" onClick={() => setDescribing(true)} title="Describe the operation (shared by all its voyages)">✎ describe</button>}</>}
    </p>
  );
}

