/**
 * transport.js — Multiplayer & Solo transport abstraction for Silhouette Wars.
 * Supports:
 *   1. SoloAITransport           — Instant play vs 3-level AI bot.
 *   2. BroadcastChannelTransport — 2-Tab hidden WEGO room via ?room=CODE (zero server).
 *   3. WebSocketTransport        — Authoritative Node.js WebSocket server (Room Code + Quick Match).
 */

import { createInitialState, validateMove, autoCompleteMove, resolveTurn, turnView, playerView } from './engine.js';
import { chooseBotMove, BOT_LEVELS, botOrder } from './bot.js';

export const REVEAL_DURATION_MS = 1500;

function randomId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID().slice(0, 8);
  }
  return Math.random().toString(36).slice(2, 10);
}

export function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

class BaseTransport {
  constructor() {
    this._listeners = new Map();
    this._destroyed = false;
  }
  on(event, fn) {
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event).add(fn);
    return () => this._listeners.get(event)?.delete(fn);
  }
  emit(event, payload) {
    if (this._destroyed) return;
    const set = this._listeners.get(event);
    if (!set) return;
    for (const fn of set) fn(payload);
  }
  destroy() {
    this._destroyed = true;
    this._listeners.clear();
  }
}

/**
 * 1. Solo vs AI Transport
 */
export class SoloAITransport extends BaseTransport {
  constructor({ lesson = false, botLevel = 'tactical', config = {} } = {}) {
    super();
    this.mode = 'solo';
    this.lesson = lesson;
    this.botLevel = botLevel;
    this.config = { ...config };
    this.localPlayer = 'A';
    this.state = null;
    this.locked = false;
    this.partialCells = [];
    this._turnTimer = null;
    this._revealTimer = null;
    this._deadlineMs = 0;
  }

  start() {
    this.state = createInitialState(this.config);
    this.locked = false;
    this.partialCells = [];
    const botName = BOT_LEVELS[this.botLevel]?.name || this.botLevel;
    this.emit('ready', {
      mode: 'solo',
      localPlayer: 'A',
      roomCode: null,
      opponentLabel: `AI · ${botName}`,
      state: playerView(this.state,this.localPlayer),
    });
    this._startTurnClock();
  }

  setPartialCells(cells) {
    this.partialCells = cells;
  }

  _clearTimers() {
    if (this._turnTimer) clearTimeout(this._turnTimer);
    if (this._revealTimer) clearTimeout(this._revealTimer);
    this._turnTimer = null;
    this._revealTimer = null;
  }

  _startTurnClock() {
    this._clearTimers();
    if (!this.state || this.state.phase === 'FINISHED') return;
    this.locked = false;
    if (this.lesson || this.config.untimed) {
      this.emit('turn_start',{turn:this.state.turn,deadlineMs:null});
      return;
    }
    const sec = Math.max(3, Number(this.state.config.turnTimerSec) || 12);
    this._deadlineMs = Date.now() + sec * 1000;
    this.emit('turn_start', { turn: this.state.turn, deadlineMs: this._deadlineMs });
    this._turnTimer = setTimeout(() => {
      if (!this.locked && !this._destroyed) {
        const completed = autoCompleteMove(this.state, 'A', this.partialCells);
        this.submitMove(completed, true);
      }
    }, sec * 1000);
  }

  submitMove(cells, isAuto = false, useSkill = false) {
    if (this._destroyed || !this.state || this.state.phase === 'FINISHED' || this.locked) return;
    const check = validateMove(this.state, 'A', cells);
    const finalA = check.valid ? cells : autoCompleteMove(this.state, 'A', cells);
    this.locked = true;
    this._clearTimers();

    this.emit('player_locked', { player: 'A', auto: isAuto });
    const moveB = this.lesson
      ? [[1,-5],[2,-5],[3,-5],[2,-4],[1,-4]].map(([q,r])=>({q,r}))
      : chooseBotMove(this.state, 'B', this.botLevel);
    const { nextState, events } = resolveTurn(this.state, finalA, moveB, { A: useSkill, B: botOrder(this.state,'B',moveB) });
    this.state = nextState;
    this.partialCells = [];

    this.emit('turn_resolved', turnView(nextState, events, 'A'));

    if (nextState.phase !== 'FINISHED') {
      this._revealTimer = setTimeout(() => {
        if (!this._destroyed) this._startTurnClock();
      }, REVEAL_DURATION_MS);
    }
  }

  requestRematch(newConfig = {}) {
    this.config = { ...this.config, ...newConfig };
    this._clearTimers();
    this.start();
  }

  destroy() {
    this._clearTimers();
    super.destroy();
  }
}

/**
 * 2. Local 2-Tab Room Transport using BroadcastChannel (?room=CODE).
 * Ensures hidden WEGO moves: neither tab sees the other tab's silhouette until both lock in or timer expires.
 */
export class BroadcastChannelTransport extends BaseTransport {
  constructor({ roomCode, config = {} } = {}) {
    super();
    this.mode = 'broadcast';
    this.roomCode = (roomCode || generateRoomCode()).toUpperCase();
    this.config = { ...config };
    this.peerId = randomId();
    this.channel = null;
    this.localPlayer = null; // 'A' (host) | 'B' (guest)
    this.state = null;
    this.matched = false;
    this.partialCells = [];
    this.lockedLocal = false;

    // Host-only private move slots (never rendered in host UI until resolution)
    this._hostMoveA = null;
    this._hostMoveB = null;
    this._hostPartialB = [];
    this._turnTimer = null;
    this._revealTimer = null;
    this._helloTimer = null;
    this._beforeUnload = () => {
      try {
        this._post({ type: 'PEER_LEAVE', peerId: this.peerId });
      } catch (_) {
        // ignore
      }
    };
  }

  _post(msg) {
    if (this.channel && !this._destroyed) {
      this.channel.postMessage(msg);
    }
  }

  _clearTimers() {
    if (this._turnTimer) clearTimeout(this._turnTimer);
    if (this._revealTimer) clearTimeout(this._revealTimer);
    if (this._helloTimer) clearTimeout(this._helloTimer);
    this._turnTimer = null;
    this._revealTimer = null;
    this._helloTimer = null;
  }

  start() {
    if (typeof BroadcastChannel === 'undefined') {
      this.emit('status', { type: 'error', message: 'Этот браузер не поддерживает игру в двух вкладках.' });
      return;
    }
    this.channel = new BroadcastChannel(`silhouette-wars:room:${this.roomCode}`);
    this.channel.onmessage = (ev) => this._onMessage(ev.data);
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', this._beforeUnload);
    }

    this.emit('status', {
      type: 'waiting',
      message: `Подключение к комнате ${this.roomCode}…`,
      roomCode: this.roomCode,
    });

    // Probe for an existing host tab
    this._post({ type: 'HELLO', peerId: this.peerId, general: this.config.generalA });

    this._helloTimer = setTimeout(() => {
      if (!this.localPlayer && !this._destroyed) {
        // Become Host (Player A)
        this.localPlayer = 'A';
        this.state = createInitialState(this.config);
        this.emit('status', {
          type: 'waiting',
          message: `Комната ${this.roomCode} создана. Откройте вторую вкладку для соперника.`,
          roomCode: this.roomCode,
          localPlayer: 'A',
        });
      }
    }, 280);
  }

  setPartialCells(cells) {
    this.partialCells = cells;
  }

  _onMessage(msg) {
    if (!msg || msg.peerId === this.peerId || this._destroyed) return;

    if (msg.type === 'HELLO') {
      if (this.localPlayer === 'A' && !this.matched) {
        this.config.generalB = msg.general || 'tomoe';
        // Pair second tab as Player B and start match!
        this.matched = true;
        this.state = createInitialState(this.config);
        this._hostMoveA = null;
        this._hostMoveB = null;
        this._hostPartialB = [];
        this.lockedLocal = false;

        const sec = Math.max(3, Number(this.state.config.turnTimerSec) || 12);
        const deadlineMs = Date.now() + sec * 1000;

        this._post({
          type: 'START_MATCH',
          peerId: this.peerId,
          targetPeerId: msg.peerId,
          state: playerView(this.state,'B'),
          deadlineMs,
        });

        this.emit('ready', {
          mode: 'broadcast',
          localPlayer: 'A',
          roomCode: this.roomCode,
          opponentLabel: 'Tab 2 · Player B',
          state: playerView(this.state,'A'),
        });
        this._hostStartClock(deadlineMs);
      } else if (this.localPlayer === 'A' && this.matched) {
        this._post({ type: 'ROOM_FULL', peerId: this.peerId, targetPeerId: msg.peerId });
      }
      return;
    }

    if (msg.type === 'ROOM_FULL' && msg.targetPeerId === this.peerId) {
      if (this._helloTimer) clearTimeout(this._helloTimer);
      this.emit('status', { type: 'error', message: `В комнате ${this.roomCode} уже два игрока.` });
      return;
    }

    if (msg.type === 'START_MATCH' && (!msg.targetPeerId || msg.targetPeerId === this.peerId)) {
      if (this._helloTimer) clearTimeout(this._helloTimer);
      this.localPlayer = 'B';
      this.matched = true;
      this.state = msg.state;
      this.lockedLocal = false;
      this.partialCells = [];

      this.emit('ready', {
        mode: 'broadcast',
        localPlayer: 'B',
        roomCode: this.roomCode,
        opponentLabel: 'Tab 1 · Player A',
        state: playerView(this.state,this.localPlayer),
      });
      this._guestStartClock(msg.deadlineMs);
      return;
    }

    if (msg.type === 'OPPONENT_LOCKED' && msg.turn === this.state?.turn) {
      this.emit('opponent_locked', { turn: msg.turn });
      return;
    }

    if (msg.type === 'SUBMIT_B' && this.localPlayer === 'A' && msg.turn === this.state?.turn) {
      this._hostMoveB = msg.cells;
      this.orders.B = msg.useSkill === true;
      this.emit('opponent_locked', { turn: msg.turn });
      this._hostTryResolve();
      return;
    }

    if (msg.type === 'TIMEOUT_B' && this.localPlayer === 'A' && msg.turn === this.state?.turn) {
      this._hostPartialB = msg.partialCells || [];
      if (!this._hostMoveB) {
        this._hostMoveB = autoCompleteMove(this.state, 'B', this._hostPartialB);
      }
      this._hostTryResolve();
      return;
    }

    if (msg.type === 'TURN_RESOLVED' && this.localPlayer === 'B') {
      this._clearTimers();
      this.state = msg.nextState;
      this.lockedLocal = false;
      this.partialCells = [];
      this.emit('turn_resolved', { nextState: msg.nextState, events: msg.events });
      if (msg.nextState.phase !== 'FINISHED' && msg.nextDeadlineMs) {
        this._revealTimer = setTimeout(() => {
          if (!this._destroyed) this._guestStartClock(msg.nextDeadlineMs);
        }, REVEAL_DURATION_MS);
      }
      return;
    }

    if (msg.type === 'REMATCH_REQUEST' && this.localPlayer === 'A') {
      this.requestRematch({});
      return;
    }

    if (msg.type === 'PEER_LEAVE') {
      this._clearTimers();
      this.matched = false;
      this.emit('status', {
        type: 'disconnected',
        message: 'Соперник закрыл вкладку. Вернитесь в меню.',
      });
    }
  }

  _hostStartClock(deadlineMs) {
    this.orders = {};
    this._clearTimers();
    if (!this.state || this.state.phase === 'FINISHED') return;
    this.lockedLocal = false;
    this._hostMoveA = null;
    this._hostMoveB = null;
    this._hostPartialB = [];
    this.emit('turn_start', { turn: this.state.turn, deadlineMs });

    const msLeft = Math.max(100, deadlineMs - Date.now());
    this._turnTimer = setTimeout(() => {
      if (this._destroyed || !this.state || this.state.phase === 'FINISHED') return;
      if (!this._hostMoveA) {
        this._hostMoveA = autoCompleteMove(this.state, 'A', this.partialCells);
      }
      if (!this._hostMoveB) {
        this._hostMoveB = autoCompleteMove(this.state, 'B', this._hostPartialB);
      }
      this._hostTryResolve();
    }, msLeft + 250);
  }

  _guestStartClock(deadlineMs) {
    this._clearTimers();
    if (!this.state || this.state.phase === 'FINISHED') return;
    this.lockedLocal = false;
    this.emit('turn_start', { turn: this.state.turn, deadlineMs });

    const msLeft = Math.max(100, deadlineMs - Date.now());
    this._turnTimer = setTimeout(() => {
      if (!this.lockedLocal && !this._destroyed && this.state && this.state.phase !== 'FINISHED') {
        this.lockedLocal = true;
        this._post({
          type: 'TIMEOUT_B',
          peerId: this.peerId,
          turn: this.state.turn,
          partialCells: this.partialCells,
        });
      }
    }, msLeft);
  }

  _hostTryResolve() {
    if (!this._hostMoveA || !this._hostMoveB || !this.state || this.state.phase === 'FINISHED') return;
    this._clearTimers();

    const { nextState, events } = resolveTurn(this.state, this._hostMoveA, this._hostMoveB, this.orders);
    this.state = nextState;
    this.partialCells = [];
    this.lockedLocal = false;
    this._hostMoveA = null;
    this._hostMoveB = null;

    const sec = Math.max(3, Number(nextState.config.turnTimerSec) || 12);
    const nextDeadlineMs = nextState.phase !== 'FINISHED' ? Date.now() + REVEAL_DURATION_MS + sec * 1000 : null;

    this._post({
      type: 'TURN_RESOLVED',
      peerId: this.peerId,
      ...turnView(nextState, events, 'B'),
      nextDeadlineMs,
    });

    this.emit('turn_resolved', turnView(nextState, events, 'A'));

    if (nextState.phase !== 'FINISHED') {
      this._revealTimer = setTimeout(() => {
        if (!this._destroyed) this._hostStartClock(nextDeadlineMs);
      }, REVEAL_DURATION_MS);
    }
  }

  submitMove(cells, isAuto = false, useSkill = false) {
    if (this._destroyed || !this.state || this.state.phase === 'FINISHED' || this.lockedLocal || !this.matched) {
      return;
    }
    const check = validateMove(this.state, this.localPlayer, cells);
    if (!check.valid) return;
    this.lockedLocal = true;
    this.emit('player_locked', { player: this.localPlayer, auto: false });

    if (this.localPlayer === 'A') {
      this.orders.A = useSkill;
      this._hostMoveA = cells.map((c) => ({ q: c.q, r: c.r }));
      this._post({ type: 'OPPONENT_LOCKED', peerId: this.peerId, turn: this.state.turn });
      this._hostTryResolve();
    } else {
      this._post({
        type: 'SUBMIT_B', useSkill,
        peerId: this.peerId,
        turn: this.state.turn,
        cells: cells.map((c) => ({ q: c.q, r: c.r })),
      });
    }
  }

  requestRematch(newConfig = {}) {
    if (!this.matched) return;
    if (this.localPlayer === 'A') {
      this.config = { ...this.config, ...newConfig };
      this._clearTimers();
      this.state = createInitialState(this.config);
      const sec = Math.max(3, Number(this.state.config.turnTimerSec) || 12);
      const deadlineMs = Date.now() + sec * 1000;
      this._post({
        type: 'START_MATCH',
        peerId: this.peerId,
        state: playerView(this.state,'B'),
        deadlineMs,
      });
      this.emit('ready', {
        mode: 'broadcast',
        localPlayer: 'A',
        roomCode: this.roomCode,
        opponentLabel: 'Tab 2 · Player B',
        state: playerView(this.state,this.localPlayer),
      });
      this._hostStartClock(deadlineMs);
    } else {
      this._post({ type: 'REMATCH_REQUEST', peerId: this.peerId, config: newConfig });
    }
  }

  destroy() {
    this._clearTimers();
    try {
      this._post({ type: 'PEER_LEAVE', peerId: this.peerId });
    } catch (_) {
      // ignore
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', this._beforeUnload);
    }
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
    super.destroy();
  }
}

/**
 * 3. Authoritative Node.js WebSocket Server Transport.
 */
export class WebSocketTransport extends BaseTransport {
  constructor({ url, action = 'QUICK_MATCH', roomCode = '', config = {} } = {}) {
    super();
    this.mode = 'ws';
    this.url = url || WebSocketTransport.defaultUrl();
    this.action = action; // 'CREATE_ROOM' | 'JOIN_ROOM' | 'QUICK_MATCH'
    this.roomCode = (roomCode || '').toUpperCase();
    this.config = { ...config };
    this.ws = null;
    this.localPlayer = null;
    this.state = null;
    this.partialCells = [];
    this.lockedLocal = false;
    this._revealTimer = null;
    this._autoSyncTimer = null;
  }

  static defaultUrl() {
    if (typeof location !== 'undefined' && (location.protocol === 'http:' || location.protocol === 'https:')) {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${location.host}/ws`;
    }
    return 'ws://localhost:8080/ws';
  }

  start() {
    this.emit('status', { type: 'waiting', message: `Подключение к серверу…` });
    try {
      this.ws = new WebSocket(this.url);
    } catch (err) {
      this.emit('status', {
        type: 'error',
        message: 'Сервер недоступен. Попробуйте режим двух вкладок.',
      });
      return;
    }

    this.ws.onopen = () => {
      if (this._destroyed) return;
      this._send({
        type: this.action,
        roomCode: this.roomCode || undefined,
        config: this.config,
      });
    };

    this.ws.onerror = () => {
      if (this._destroyed) return;
      this.emit('status', {
        type: 'error',
        message: 'Сервер недоступен. Попробуйте режим двух вкладок.',
      });
    };

    this.ws.onclose = () => {
      if (this._destroyed) return;
      this.emit('status', {
        type: 'disconnected',
        message: 'Связь с сервером потеряна.',
      });
    };

    this.ws.onmessage = (ev) => {
      if (this._destroyed) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_) {
        return;
      }
      this._handle(msg);
    };
  }

  _send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  setPartialCells(cells) {
    this.partialCells = cells;
  }

  _clearTimers() {
    if (this._revealTimer) clearTimeout(this._revealTimer);
    if (this._autoSyncTimer) clearTimeout(this._autoSyncTimer);
    this._revealTimer = null;
    this._autoSyncTimer = null;
  }

  _armPartialBackup(deadlineMs, turn) {
    if (this._autoSyncTimer) clearTimeout(this._autoSyncTimer);
    const msLeft = Math.max(50, deadlineMs - Date.now() - 250);
    this._autoSyncTimer = setTimeout(() => {
      if (!this.lockedLocal && !this._destroyed && this.state?.turn === turn) {
        this._send({ type: 'PARTIAL_MOVE', turn, cells: this.partialCells });
      }
    }, msLeft);
  }

  _handle(msg) {
    if (msg.type === 'ERROR') {
      this.emit('status', { type: 'error', message: msg.message || 'Ошибка сервера.' });
      return;
    }
    if (msg.type === 'WAITING') {
      this.roomCode = msg.roomCode || this.roomCode;
      this.localPlayer = msg.player || this.localPlayer;
      this.emit('status', {
        type: 'waiting',
        roomCode: this.roomCode,
        localPlayer: this.localPlayer,
        message: msg.message || `Ожидание соперника в комнате ${this.roomCode}…`,
      });
      return;
    }
    if (msg.type === 'MATCH_START') {
      this._clearTimers();
      this.roomCode = msg.roomCode;
      this.localPlayer = msg.player;
      this.state = msg.state;
      this.lockedLocal = false;
      this.partialCells = [];
      this.emit('ready', {
        mode: 'ws',
        localPlayer: msg.player,
        roomCode: msg.roomCode,
        opponentLabel: `Online · Player ${msg.player === 'A' ? 'B' : 'A'}`,
        state: msg.state,
      });
      if (msg.deadlineMs) {
        this.emit('turn_start', { turn: msg.state.turn, deadlineMs: msg.deadlineMs });
        this._armPartialBackup(msg.deadlineMs, msg.state.turn);
      }
      return;
    }
    if (msg.type === 'OPPONENT_LOCKED') {
      this.emit('opponent_locked', { turn: msg.turn });
      return;
    }
    if (msg.type === 'TURN_RESOLVED') {
      this._clearTimers();
      this.state = msg.nextState;
      this.lockedLocal = false;
      this.partialCells = [];
      this.emit('turn_resolved', { nextState: msg.nextState, events: msg.events });
      if (msg.nextState.phase !== 'FINISHED' && msg.nextDeadlineMs) {
        this._revealTimer = setTimeout(() => {
          if (!this._destroyed) {
            this.emit('turn_start', { turn: msg.nextState.turn, deadlineMs: msg.nextDeadlineMs });
            this._armPartialBackup(msg.nextDeadlineMs, msg.nextState.turn);
          }
        }, REVEAL_DURATION_MS);
      }
      return;
    }
    if (msg.type === 'OPPONENT_LEFT') {
      this._clearTimers();
      this.emit('status', { type: 'disconnected', message: 'Соперник отключился.' });
    }
  }

  submitMove(cells, isAuto = false, useSkill = false) {
    if (this._destroyed || !this.state || this.state.phase === 'FINISHED' || this.lockedLocal) return;
    const check = validateMove(this.state, this.localPlayer, cells);
    if (!check.valid) return;
    this.lockedLocal = true;
    this.emit('player_locked', { player: this.localPlayer, auto: false });
    this._send({
      type: 'SUBMIT_MOVE', useSkill,
      turn: this.state.turn,
      cells: cells.map((c) => ({ q: c.q, r: c.r })),
    });
  }

  requestRematch(newConfig = {}) {
    this._send({ type: 'REMATCH', config: newConfig });
  }

  destroy() {
    this._clearTimers();
    if (this.ws) {
      try {
        this.ws.close();
      } catch (_) {
        // ignore
      }
      this.ws = null;
    }
    super.destroy();
  }
}
