import { Duel } from './match.js';
// Set this to the permanent WSS URL before packaging a static build.
export const SERVER = '';
export function endpoint() {
  let saved = '';
  try {
    saved = localStorage.getItem('sw-server') || '';
  } catch {}
  return (
    saved ||
    SERVER ||
    (location.protocol === 'file:' ? 'ws://localhost:8080/ws' : '') ||
    (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'
  );
}
export function inviteURL(code, trio = false) {
  const u = new URL(endpoint());
  if (
    u.protocol !== 'wss:' ||
    u.hostname.endsWith('itch.zone') ||
    u.hostname === 'localhost' ||
    u.hostname === '127.0.0.1'
  )
    return '';
  u.protocol = 'https:';
  u.pathname = trio ? '/trio.html' : '/';
  u.search = '';
  u.searchParams.set('room', code);
  return u.href;
}
export function connect(local, hello, receive) {
  let active = true;
  if (!local) {
    const ws = new WebSocket(endpoint());
    ws.onopen = () => ws.send(JSON.stringify(hello));
    ws.onmessage = (e) => {
      if (active) receive(JSON.parse(e.data));
    };
    ws.onclose = () => {
      if (active) receive({ type: 'OPPONENT_LEFT' });
    };
    return {
      send(m) {
        if (ws.readyState === 1) ws.send(JSON.stringify(m));
      },
      close() {
        active = false;
        ws.close();
      },
    };
  }
  const host = !hello.code,
    code = hello.code || Math.random().toString(36).slice(2, 6).toUpperCase();
  const channel = new BroadcastChannel('sw-up-' + code);
  const id = Math.random().toString(36);
  let peer,
    duel,
    timer,
    again = new Set();
  const post = (m) => channel.postMessage({ ...m, id });
  function start() {
    again.clear();
    duel = new Duel(
      {
        blitz: hello.blitz,
        map: hello.map,
        fog: hello.fog,
        generalA: hello.general,
        generalB: peer.general,
        seed: Math.floor(Math.random() * 250),
      },
      (p, m) => (p === 'A' ? receive(m) : post({ ...m, to: peer.id })),
    );
    duel.start();
  }
  function handle(p, m) {
    if (m.type === 'REMATCH' && duel?.phase === 'end') {
      again.add(p);
      if (again.size === 2) start();
      else if (p === 'A') post({ type: 'INVITE', to: peer.id });
      else receive({ type: 'INVITE' });
    } else duel?.receive(p, m);
  }
  channel.onmessage = ({ data: m }) => {
    if (!active || (m.to && m.to !== id)) return;
    if (host && m.type === 'JOIN_ROOM') {
      if (peer) return post({ type: 'MISSING', to: m.id });
      peer = m;
      start();
      return;
    }
    if (m.type === 'OPPONENT_LEFT') {
      if (host && m.id !== peer?.id) return;
      duel?.stop();
      receive(m);
      return;
    }
    if (host) {
      if (m.id === peer?.id) handle('B', m);
    } else if (m.to === id) {
      clearTimeout(timer);
      receive(m);
    }
  };
  if (host) queueMicrotask(() => receive({ type: 'WAIT', code }));
  else {
    post(hello);
    timer = setTimeout(() => receive({ type: 'MISSING' }), 3500);
  }
  return {
    send(m) {
      if (host) handle('A', m);
      else post(m);
    },
    close() {
      active = false;
      clearTimeout(timer);
      duel?.stop();
      post({ type: 'OPPONENT_LEFT' });
      channel.close();
    },
  };
}
