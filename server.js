/**
 * server.js — Minimal zero-dependency authoritative Node.js WebSocket + static HTTP server.
 * Clients NEVER see opponent moves until both players lock in or turn timer expires.
 * Supports: CREATE_ROOM, JOIN_ROOM (by 4-char code), QUICK_MATCH, REMATCH.
 *
 * Run: `node server.js`  (default: http://localhost:8080)
 */

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInitialState, validateMove, autoCompleteMove, resolveTurn } from './engine.js';

const PORT = Number(process.env.PORT) || 8080;
const REVEAL_MS = 1500;
const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

// --- Minimal RFC 6455 WebSocket wrapper over raw TCP socket ---
function encodeWsFrame(text, opcode = 0x1) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function attachWsClient(socket, onMessage, onClose) {
  let buf = Buffer.alloc(0);
  const client = {
    roomCode: null,
    player: null,
    send(obj) {
      if (!socket.destroyed) socket.write(encodeWsFrame(JSON.stringify(obj)));
    },
    close() {
      if (!socket.destroyed) socket.end(encodeWsFrame('', 0x8));
    },
  };

  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let payloadLen = buf[1] & 0x7f;
      let offset = 2;
      if (payloadLen === 126) {
        if (buf.length < 4) return;
        payloadLen = buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buf.length < 10) return;
        payloadLen = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + payloadLen) return;

      const mask = masked ? buf.subarray(offset, offset + 4) : null;
      const data = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + payloadLen));
      buf = buf.subarray(offset + maskLen + payloadLen);

      if (mask) {
        for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      }
      if (opcode === 0x8) {
        socket.end();
        return;
      }
      if (opcode === 0x9) {
        socket.write(encodeWsFrame(data.toString('utf8'), 0xa)); // pong
        continue;
      }
      if (opcode === 0x1) {
        try {
          onMessage(client, JSON.parse(data.toString('utf8')));
        } catch (_) {
          // ignore malformed JSON
        }
      }
    }
  });

  socket.on('close', () => onClose(client));
  socket.on('error', () => onClose(client));
  return client;
}

// --- Authoritative Room & Matchmaking State ---
const rooms = new Map();
let quickQueue = null;

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  } while (rooms.has(code));
  return code;
}

function clearRoomTimer(room) {
  if (room.timer) {
    clearTimeout(room.timer);
    room.timer = null;
  }
}

function armTurnTimer(room, delayMs) {
  clearRoomTimer(room);
  if (!room.state || room.state.phase === 'FINISHED') return;
  room.timer = setTimeout(() => {
    if (!room.state || room.state.phase === 'FINISHED') return;
    if (!room.moves.A) room.moves.A = autoCompleteMove(room.state, 'A', room.partials.A);
    if (!room.moves.B) room.moves.B = autoCompleteMove(room.state, 'B', room.partials.B);
    resolveRoomTurn(room);
  }, delayMs);
}

function startRoomMatch(room, configOverride = null) {
  if (configOverride) room.config = { ...room.config, ...configOverride };
  room.state = createInitialState(room.config);
  room.moves = { A: null, B: null };
  room.partials = { A: [], B: [] };
  const turnMs = Math.max(3, Number(room.state.config.turnTimerSec) || 12) * 1000;
  const deadlineMs = Date.now() + turnMs;

  room.players.A?.send({ type: 'MATCH_START', roomCode: room.code, player: 'A', state: room.state, deadlineMs });
  room.players.B?.send({ type: 'MATCH_START', roomCode: room.code, player: 'B', state: room.state, deadlineMs });
  armTurnTimer(room, turnMs + 350);
}

function resolveRoomTurn(room) {
  if (!room.moves.A || !room.moves.B || !room.state || room.state.phase === 'FINISHED') return;
  clearRoomTimer(room);

  const { nextState, events } = resolveTurn(room.state, room.moves.A, room.moves.B);
  room.state = nextState;
  room.moves = { A: null, B: null };
  room.partials = { A: [], B: [] };

  const turnMs = Math.max(3, Number(nextState.config.turnTimerSec) || 12) * 1000;
  const nextDeadlineMs = nextState.phase !== 'FINISHED' ? Date.now() + REVEAL_MS + turnMs : null;

  const payload = { type: 'TURN_RESOLVED', nextState, events, nextDeadlineMs };
  room.players.A?.send(payload);
  room.players.B?.send(payload);

  if (nextState.phase !== 'FINISHED') {
    armTurnTimer(room, REVEAL_MS + turnMs + 350);
  }
}

function handleClientMessage(client, msg) {
  if (msg.type === 'CREATE_ROOM') {
    const code = makeCode();
    const room = { code, config: msg.config || {}, players: { A: client, B: null }, state: null, moves: {}, partials: {}, timer: null };
    rooms.set(code, room);
    client.roomCode = code;
    client.player = 'A';
    client.send({ type: 'WAITING', roomCode: code, player: 'A', message: `Room ${code} created. Share code with opponent.` });
    return;
  }

  if (msg.type === 'JOIN_ROOM') {
    const code = String(msg.roomCode || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return client.send({ type: 'ERROR', message: `Room ${code} not found.` });
    if (room.players.B) return client.send({ type: 'ERROR', message: `Room ${code} is full.` });
    room.players.B = client;
    client.roomCode = code;
    client.player = 'B';
    startRoomMatch(room);
    return;
  }

  if (msg.type === 'QUICK_MATCH') {
    if (quickQueue && quickQueue !== client) {
      const host = quickQueue;
      quickQueue = null;
      const code = makeCode();
      const room = { code, config: host._quickConfig || msg.config || {}, players: { A: host, B: client }, state: null, moves: {}, partials: {}, timer: null };
      rooms.set(code, room);
      host.roomCode = code;
      host.player = 'A';
      client.roomCode = code;
      client.player = 'B';
      startRoomMatch(room);
    } else {
      quickQueue = client;
      client._quickConfig = msg.config || {};
      client.send({ type: 'WAITING', message: 'Searching for Quick Match opponent...' });
    }
    return;
  }

  const room = client.roomCode ? rooms.get(client.roomCode) : null;
  if (!room || !room.state) return;

  if (msg.type === 'PARTIAL_MOVE' && msg.turn === room.state.turn) {
    room.partials[client.player] = Array.isArray(msg.cells) ? msg.cells : [];
    return;
  }

  if (msg.type === 'SUBMIT_MOVE' && msg.turn === room.state.turn && !room.moves[client.player]) {
    const check = validateMove(room.state, client.player, msg.cells);
    if (!check.valid) return client.send({ type: 'ERROR', message: check.message });
    room.moves[client.player] = msg.cells;
    const other = client.player === 'A' ? room.players.B : room.players.A;
    other?.send({ type: 'OPPONENT_LOCKED', turn: room.state.turn });
    if (room.moves.A && room.moves.B) resolveRoomTurn(room);
    return;
  }

  if (msg.type === 'REMATCH' && room.players.A && room.players.B) {
    startRoomMatch(room, msg.config || null);
  }
}

function handleClientClose(client) {
  if (quickQueue === client) quickQueue = null;
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  if (!room) return;
  clearRoomTimer(room);
  const other = client.player === 'A' ? room.players.B : room.players.A;
  other?.send({ type: 'OPPONENT_LEFT' });
  rooms.delete(client.roomCode);
}

// --- Static HTTP + WebSocket Upgrade Server ---
const server = http.createServer((req, res) => {
  const cleanPath = (req.url || '/').split('?')[0];
  const relPath = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
  const fullPath = path.resolve(ROOT_DIR, relPath);
  if (!fullPath.startsWith(ROOT_DIR) || relPath.startsWith('server')) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = path.extname(fullPath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) return socket.destroy();
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  attachWsClient(socket, handleClientMessage, handleClientClose);
});

server.listen(PORT, () => {
  console.log(`Silhouette Wars server listening on http://localhost:${PORT} (WS at /ws)`);
});
