import { BOARD_HEXES, HOME_BASES, hexIndex } from './engine.js';
import { HEX_DIRS, CLASS_META, FREE_PENTAHEXES, ALL_FIXED_PENTAHEXES, classifyPentahex } from './classifier.js';

export const sides = ['A', 'B', 'C'];
const ring = ({ q, r }) => ({ q: -q - r, r: q });
const index = ({ q, r }) => hexIndex(q, r);
const neighbors = BOARD_HEXES.map(({ q, r }) =>
  HEX_DIRS.map(([x, y]) => hexIndex(q + x, r + y)).filter((i) => i >= 0),
);
export const homes = {},
  points = { [hexIndex(0, 0)]: 2 };
let row = HOME_BASES.A,
  beacon = { q: 0, r: 3 };
for (const side of sides) {
  for (const c of row) homes[index(c)] = side;
  points[index(beacon)] = 1;
  row = row.map(ring);
  beacon = ring(beacon);
}
const shapes = Object.fromEntries(FREE_PENTAHEXES.map((f) => [f.code, f]));
export const target = (s) => shapes[s.deck[s.turn - 1]];
export function startTrio() {
  const pool = FREE_PENTAHEXES.slice();
  const deck = Array.from({ length: 10 }, (_, i) => {
    const possible = pool.filter((x) => x.shapeClass === ['SPEAR', 'SHIELD', 'PINCER'][i % 3]);
    const f = possible[Math.floor(Math.random() * possible.length)];
    pool.splice(pool.indexOf(f), 1);
    return f.code;
  });
  return {
    turn: 1,
    deck,
    board: BOARD_HEXES.map((c) => homes[c.idx] || null),
    score: { A: 0, B: 0, C: 0 },
    craters: [],
    winners: [],
    last: null,
  };
}
const anchored = (s, p, i) => s.board[i] === p || neighbors[i].some((j) => s.board[j] === p);
const allowed = (s, p, i) =>
  Number.isInteger(i) && i >= 0 && i < s.board.length && (!homes[i] || homes[i] === p) && !s.craters.includes(i);
export function inspect(s, p, move) {
  if (
    !Array.isArray(move) ||
    move.length !== 5 ||
    new Set(move).size !== 5 ||
    !move.every((i) => allowed(s, p, i))
  )
    return { error: 'Выберите пять доступных клеток' };
  const shape = classifyPentahex(move.map((i) => BOARD_HEXES[i]));
  if (!shape.valid) return { error: 'Соедините клетки сторонами' };
  if (!move.some((i) => anchored(s, p, i))) return { error: 'Коснитесь своей территории' };
  return { ...shape, match: shape.shapeName === target(s).code };
}
let placements;
export function suggest(s, p, hint = false) {
  if (!placements) {
    placements = [];
    for (const f of ALL_FIXED_PENTAHEXES)
      for (const h of BOARD_HEXES) {
        const ids = f.cells.map((c) => hexIndex(h.q + c.q, h.r + c.r));
        if (!ids.includes(-1)) placements.push({ ids, code: f.name });
      }
  }
  let best = null,
    high = -Infinity;
  for (const { ids, code } of placements) {
    if (hint && code !== target(s).code) continue;
    if (!ids.every((i) => allowed(s, p, i)) || !ids.some((i) => anchored(s, p, i))) continue;
    let score = (target(s).code === code ? 6 : 0) + Math.random() * 3;
    for (const i of ids) if (s.board[i] !== p) score += 1 + (points[i] || 0) * 4 + (s.board[i] ? 1 : 0);
    if (score > high) {
      high = score;
      best = ids;
    }
  }
  return best;
}
export function resolveTrio(s, moves) {
  const info = {};
  for (const p of sides) {
    info[p] = inspect(s, p, moves[p]);
    if (info[p].error) throw Error(info[p].error);
  }
  const craters = [],
    board = s.board.slice(),
    score = { ...s.score };
  for (const i of new Set(Object.values(moves).flat())) {
    let players = sides.filter((p) => moves[p].includes(i));
    const types = new Set(players.map((p) => info[p].shapeClass));
    if (types.size === 2) players = players.filter((p) => types.has(CLASS_META[info[p].shapeClass].beats));
    if (types.size === 3) players = [];
    const support = (p) => neighbors[i].filter((j) => s.board[j] === p).length;
    const high = Math.max(...players.map(support));
    const top = players.filter((p) => support(p) === high);
    board[i] = top.length === 1 ? top[0] : null;
    if (!board[i]) craters.push(i);
  }
  const bonus = [],
    gain = { A: 0, B: 0, C: 0 };
  for (const p of sides) {
    if (info[p].match && moves[p].every((i) => board[i] === p)) {
      bonus.push(p);
      gain[p] += 2;
    }
    for (const [i, n] of Object.entries(points)) if (board[i] === p) gain[p] += n;
    score[p] += gain[p];
  }
  const high = Math.max(...Object.values(score));
  let winners = [];
  if (s.turn === 10 || high >= 15) {
    const leaders = sides.filter((p) => score[p] === high);
    const size = (p) => board.filter((v) => v === p).length;
    winners = leaders.filter((p) => size(p) === Math.max(...leaders.map(size)));
  }
  return {
    ...s,
    board,
    score,
    craters,
    winners,
    turn: s.turn + (winners.length ? 0 : 1),
    last: { bonus, gain, moves, turn: s.turn },
  };
}
