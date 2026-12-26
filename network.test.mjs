import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lessonMove } from './match.js';
import { suggest } from './trio.js';
const port = process.env.TEST_PORT || 18746,
  base = 'http://127.0.0.1:' + port,
  server = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: port },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
const clients = [];
async function player() {
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws');
  clients.push(ws);
  let q = [],
    pending;
  ws.onmessage = (e) => {
    const d = JSON.parse(e.data);
    if (pending) {
      pending(d);
      pending = null;
    } else q.push(d);
  };
  await once(ws, 'open');
  return {
    send(m) {
      ws.send(JSON.stringify(m));
    },
    next() {
      return new Promise((ok, bad) => {
        const timeout = setTimeout(() => bad(new Error('Missing WS message')), 6000);
        const consume = (m) => {
          clearTimeout(timeout);
          ok(m);
        };
        if (q.length) consume(q.shift());
        else pending = consume;
      });
    },
    close() {
      ws.close();
    },
  };
}
try {
  await once(server.stdout, 'data');
  assert.equal(await (await fetch(base + '/health')).text(), 'ok');
  assert.equal((await fetch(base + '/server.js')).status, 403);
  assert.equal((await fetch(base + '/simulator.js')).status, 403);
  const a = await player(),
    b = await player();
  a.send({ type: 'CREATE_ROOM', general: 'ren', map: 'river' });
  const wait = await a.next();
  b.send({ type: 'JOIN_ROOM', code: wait.code, general: 'tomoe' });
  const pa = await a.next(),
    pb = await b.next();
  assert.equal(pa.side, 'A');
  assert.equal(pb.side, 'B');
  assert.equal(pa.phase, 'plan');
  assert.equal(pa.time, 12);
  const m = lessonMove(0),
    n = m.map((c) => ({ q: -c.q || 0, r: -c.r || 0 }));
  const lock = (phase, move) => ({ type: 'LOCK', turn: 1, phase, move });
  a.send(lock('plan', m));
  b.send(lock('plan', n));
  const x = await a.next(),
    y = await b.next();
  assert.equal(x.time, 4);
  assert.equal(x.phase, 'shift');
  assert.deepEqual(x.other, n);
  assert.deepEqual(y.other, m);
  a.send(lock('shift', lessonMove(1)));
  a.send(lock('shift', m));
  b.send(lock('shift', n));
  let r = await a.next();
  assert.equal(r.phase, 'reveal');
  assert.deepEqual(r.state.history[0].moveA, m);
  assert.deepEqual(r.state, (await b.next()).state);
  b.close();
  assert.equal((await a.next()).type, 'OPPONENT_LEFT');
  const c = await player(),
    d = await player(),
    e = await player();
  c.send({ type: 'TRIO_JOIN' });
  const code = (await c.next()).code;
  d.send({ type: 'TRIO_JOIN', code });
  await c.next();
  await d.next();
  e.send({ type: 'TRIO_JOIN', code });
  const group = [c, d, e];
  for (const p of group) {
    const t = await p.next();
    assert.equal(t.count, 3);
    p.send({ type: 'TRIO_MOVE', turn: 1, move: suggest(t.state, t.player) });
  }
  for (const p of group) {
    let m;
    do {
      m = await p.next();
    } while (m.state.turn === 1);
    assert.equal(m.state.turn, 2);
  }
  const f = await player(),
    g = await player();
  f.send({ type: 'QUICK_MATCH' });
  await f.next();
  g.send({ type: 'QUICK_MATCH' });
  assert.equal((await f.next()).phase, 'plan');
  assert.equal((await g.next()).phase, 'plan');
  console.log(
    'Health, static allowlist, matchmaking, 12 + 4 s duel, illegal shift, disconnect, 3-player WS resolution OK',
  );
} finally {
  for (const ws of clients) ws.close();
  server.kill();
}
