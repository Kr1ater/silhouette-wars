import assert from 'node:assert/strict';
import { hexIndex } from './engine.js';
import { sides, homes, startTrio, inspect, resolveTrio, suggest } from './trio.js';

function rotatedOrders(cells) {
  const moves = {};
  for (const p of sides) {
    moves[p] = cells.map(([q, r]) => hexIndex(q, r));
    cells = cells.map(([q, r]) => [-q - r, q]);
  }
  return moves;
}
const state = startTrio();
for (const side of sides) assert.equal(state.board.filter((v) => v === side).length, 4);
const moves = rotatedOrders([
  [-4, 5],
  [-3, 5],
  [-2, 5],
  [-1, 5],
  [-2, 4],
]);
state.deck[0] = inspect(state, 'A', moves.A).shapeName;
for (const p of sides) assert.equal(inspect(state, p, moves[p]).match, true);
assert(inspect(state, 'A', moves.B).error);
assert(inspect(state, 'A', Array(5).fill(0)).error);
const won = resolveTrio(state, moves);
assert.deepEqual(won.score, { A: 2, B: 2, C: 2 });
assert.equal(state.score.A, 0);
const tied = resolveTrio({ ...state, score: { A: 14, B: 14, C: 14 } }, moves);
assert.deepEqual(tied.winners, sides);
const contested = rotatedOrders([
  [-1, 4],
  [0, 3],
  [0, 2],
  [0, 1],
  [0, 0],
]);
state.deck[0] = inspect(state, 'A', contested.A).shapeName;
const clash = resolveTrio(state, contested);
assert.deepEqual(clash.craters, [hexIndex(0, 0)]);
assert.deepEqual(clash.last.bonus, []);
assert(inspect(clash, 'C', contested.C).error);
assert.deepEqual(resolveTrio(clash, moves).craters, []);
for (let i = 0; i < 20; i++) {
  let s = startTrio();
  for (let turn = 1; turn <= 10 && !s.winners.length; turn++) {
    const choices = Object.fromEntries(sides.map((p) => [p, suggest(s, p)]));
    s = resolveTrio(s, choices);
    for (const [id, p] of Object.entries(homes)) assert.equal(s.board[id], p);
  }
  assert(s.winners.length);
}
console.log('Trio tests passed');
