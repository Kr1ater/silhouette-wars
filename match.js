import {
  createInitialState,
  validateMove,
  playerView,
  getOpponent,
  getCell,
  getHomeBaseOwner,
  hexDistance,
  resolveTurn,
  autoCompleteMove,
} from './engine.js';
import { CLASS_META, classifyPentahex } from './classifier.js';
import { chooseBotMove, botOrder } from './bot.js';
import { canEvolve, shared } from './arts.js';
import { initial, puzzle, outcome } from './puzzles.js';
import { lessons } from './missions.js';

const sides = ['A', 'B'];
export const defaults = { arts: true, shifting: true, vpToWin: 12, turnTimerSec: 12, seed: 0 };
const coords = ({ q, r }) => ({ q, r });
export const lessonMove = (i) => lessons[i].cells.map(([q, r]) => ({ q, r }));
export function shiftOK(original, m) {
  return (
    m.length === original.length &&
    shared(m, original) >= original.length - 1 &&
    (m.length === 5 || m.reduce((n, c, i) => n + Number(c.r !== original[i].r || c.q !== original[i].q), 0) <= 1)
  );
}
function options(s, p, base) {
  return s.cells
    .filter((c) => !c.blocked && !c.crater && base.some((x) => hexDistance(c, x) === 1) && !shared(base, [c]))
    .map((c) => [...base, coords(c)])
    .filter((m) => validateMove(s, p, m).valid);
}
export function botPlan(s, p, level, rng = Math.random) {
  const m = chooseBotMove(s, p, level, rng);
  if (!canEvolve(s, p, m)) return m;
  const score = (c) =>
    (getHomeBaseOwner(c.q, c.r) === getOpponent(p) ? 20 : 0) + (c.point?.vp || 0) * 6 + (c.owner === p ? 0 : 3);
  const v = playerView(s, p);
  return (
    options(v, p, m).sort(
      (a, b) => score(getCell(v.cells, b[5].q, b[5].r)) - score(getCell(v.cells, a[5].q, a[5].r)),
    )[0] || m
  );
}
export function botShift(s, p, m, other, level, rng = Math.random) {
  if (level === 'easy' || !shared(m, other) || other.length < 5 || rng() < (level === 'tactical' ? 0.45 : 0.16))
    return m;
  const cls = (x) => classifyPentahex(x.slice(0, 5)).shapeClass,
    target = CLASS_META[cls(other)].losesTo;
  if (cls(m) === target) return m;
  const candidates = [];
  for (let i = 0; i < 5; i++) {
    const base = m.slice(0, 5).filter((_, j) => j !== i);
    for (const n of options(s, p, base)) {
      if (cls(n) !== target) continue;
      const final = m.slice();
      final[i] = n.at(-1);
      if (!validateMove(s, p, final).valid || !shared(final, other)) continue;
      const score =
        shared(final, other) * 3 +
        final.reduce(
          (a, c) =>
            a +
            (getCell(s.cells, c.q, c.r).point?.vp || 0) * 5 +
            (getHomeBaseOwner(c.q, c.r) === getOpponent(p) ? 6 : 0),
          0,
        );
      candidates.push({ move: final, score });
    }
  }
  return candidates.sort((a, b) => b.score - a.score)[0]?.move || m;
}

export class Duel {
  constructor(config, send, ai = null) {
    this.task = puzzle(config.trial, config.mirror);
    this.state = initial({
      ...defaults,
      ...config,
      ...(this.task
        ? {
            maxTurns: 1,
            suddenDeathTurn: 1,
            untimed: true,
            shifting: false,
            generals: false,
            combos: false,
            enableSupplyCutoff: false,
            lesson: !!config.lesson,
          }
        : {}),
    });
    this.send = send;
    this.ai = ai;
    this.lesson = config.lesson;
  }
  start() {
    if (this.task?.start.length && !this.lesson) {
      this.orders = {};
      this.plans = { A: this.task.start, B: this.task.rival };
      this.begin('shift');
    } else this.begin('plan');
  }
  stop() {
    clearTimeout(this.timer);
    this.phase = 'closed';
  }
  visible(p, m) {
    const cells = playerView(this.state, p).cells;
    return m.filter((c) => !getCell(cells, c.q, c.r).hidden);
  }
  begin(phase) {
    const s = this.state;
    this.phase = phase;
    this.locks = {};
    this.partial = {};
    if (phase === 'plan') {
      this.orders = {};
      this.plans = {};
    }
    if (this.ai) {
      if (this.task) this.locks.B = this.task.rival;
      else if (this.lesson)
        this.locks.B = [
          { q: 1, r: -5 },
          { q: 2, r: -5 },
          { q: 3, r: -5 },
          { q: 2, r: -4 },
          { q: 1, r: -4 },
        ];
      else if (phase === 'plan') {
        this.locks.B = botPlan(s, 'B', this.ai);
        this.orders.B = botOrder(s, 'B', this.locks.B);
      } else
        this.locks.B = botShift(playerView(s, 'B'), 'B', this.plans.B, this.visible('B', this.plans.A), this.ai);
    }
    const time = s.config.untimed ? 0 : phase === 'plan' ? s.config.turnTimerSec : s.config.blitz ? 3 : 4;
    if (time) this.timer = setTimeout(() => this.finishPhase(), time * 1000);
    for (const p of sides) {
      if (this.ai && p === 'B') continue;
      const m = this.plans[getOpponent(p)];
      this.send(p, {
        type: 'PHASE',
        phase,
        side: p,
        state: playerView(s, p),
        time,
        own: this.plans[p] || [],
        other: this.task && (!this.lesson || phase === 'shift') ? this.task.rival : m ? this.visible(p, m) : [],
      });
    }
  }
  receive(p, msg) {
    const { move, phase, turn, type, skill } = msg || {};
    const s = this.state;
    if (
      !['plan', 'shift'].includes(this.phase) ||
      phase !== this.phase ||
      s.turn !== turn ||
      this.locks[p] ||
      !Array.isArray(move) ||
      move.length > 6 ||
      !move.every(
        (c) => c && Number.isInteger(c.q) && Number.isInteger(c.r) && Math.abs(c.q) <= 5 && Math.abs(c.r) <= 5,
      )
    )
      return;
    const m = move.map(coords);
    if (phase === 'shift' && !shiftOK(this.plans[p], m)) return;
    const valid = validateMove(s, p, m).valid;
    if (phase === 'shift' && !valid) return;
    if (type === 'DRAFT') {
      this.partial[p] = m;
      this.orders[p] = skill === true;
      return;
    }
    if (type !== 'LOCK' || !valid) return;
    this.locks[p] = m;
    this.orders[p] = skill === true;
    if (this.locks.A && this.locks.B) this.finishPhase();
  }
  finishPhase() {
    clearTimeout(this.timer);
    const s = this.state;
    for (const p of sides) {
      const m = this.partial[p] || [];
      this.locks[p] ??=
        this.phase === 'shift' ? this.plans[p] : validateMove(s, p, m).valid ? m : autoCompleteMove(s, p, m);
    }
    if (this.phase === 'plan' && (!this.task || this.task.start.length)) {
      this.plans = this.locks;
      return this.begin('shift');
    }
    this.state = resolveTurn(s, this.locks.A, this.locks.B, this.orders).nextState;
    const h = this.state.history.at(-1);
    h.shifted = Object.fromEntries(
      sides.map((p) => [p, !!this.plans[p] && shared(this.plans[p], this.locks[p]) < this.plans[p].length]),
    );
    if (this.task) this.state.winner = outcome(this.state) ? 'A' : 'B';
    this.phase = this.state.winner ? 'end' : 'reveal';
    for (const p of sides)
      if (p === 'A' || !this.ai)
        this.send(p, { type: 'PHASE', phase: this.phase, side: p, state: playerView(this.state, p), time: 0 });
    if (this.phase === 'reveal') this.timer = setTimeout(() => this.start(), 2050);
  }
}
