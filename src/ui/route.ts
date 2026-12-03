import { useEffect, useState } from 'react';

// Hash routes, so any screen can link to any other and the back button works:
//   #/              the planner, where courses are built (also #/legs and #/planner; once called the leg planner)
//   #/voyages       the voyages: saved drafts and what is under way (once called the planner)
//   #/atlas         the Atlas: groups
//   #/atlas/group/<id>, #/atlas/body/<id>, #/atlas/node/<id>
//   #/parked        parked movers; #/parked/<mover> one of them
//   #/requests      the requests; #/requests/<id> one of them

const parse = () => window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);

export function useRoute(): string[] {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => { setRoute(parse()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export const href = (...parts: string[]) => `#/${parts.map(encodeURIComponent).join('/')}`;
export const atlasHref = (kind: 'group' | 'body' | 'node', id: string) => href('atlas', kind, id);
