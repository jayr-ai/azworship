import { useEffect, useState } from 'react';
import { LiveConnection, type LiveIdentity, type LiveSnapshot } from './connection';

export function useLive(id: LiveIdentity | null): { conn: LiveConnection | null; snap: LiveSnapshot | null } {
  const [conn, setConn] = useState<LiveConnection | null>(null);
  const [snap, setSnap] = useState<LiveSnapshot | null>(null);
  const key = id ? `${id.role}|${id.session}|${id.name}|${id.instrument}|${id.view ?? ''}` : '';
  useEffect(() => {
    if (!id) return;
    const c = new LiveConnection(id);
    setConn(c);
    const off = c.subscribe(setSnap);
    return () => {
      off();
      c.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { conn, snap };
}
