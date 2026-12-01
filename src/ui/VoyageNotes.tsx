import { useEffect, useState } from 'react';

/** A voyage's free-text notes under its title, with an edit button. */
export function VoyageNotes({ notes, onSave, readOnly }: { notes?: string; onSave: (text: string) => void; readOnly?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(notes ?? '');
  useEffect(() => { setText(notes ?? ''); setEditing(false); }, [notes]);
  if (editing) return (
    <div className="voyage-notes editing">
      <textarea value={text} rows={3} autoFocus onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') { setText(notes ?? ''); setEditing(false); } }} />
      <div className="bar">
        <button onClick={() => { onSave(text.trim()); setEditing(false); }}>Save notes</button>
        <button onClick={() => { setText(notes ?? ''); setEditing(false); }}>Cancel</button>
      </div>
    </div>
  );
  return (
    <p className="voyage-notes">
      {notes ? <span>{notes}</span> : <span className="muted">No notes.</span>}
      {!readOnly && <button className="link edit" onClick={() => setEditing(true)} title="Edit notes">✎ edit</button>}
    </p>
  );
}
