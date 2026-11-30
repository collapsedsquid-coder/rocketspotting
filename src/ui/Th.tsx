import type { ReactNode } from 'react';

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
