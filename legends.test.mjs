import assert from 'node:assert/strict';
import { trials, puzzle } from './puzzles.js';
import { Duel, botPlan, botShift } from './match.js';
import { createInitialState, createRng, resolveTurn, validateMove } from './engine.js';
for (const entry of trials)
  for (const mirror of [false, true]) {
    let x = puzzle(entry.id, mirror);
    for (const lesson of x.start.length ? [false, true] : [false]) {
      const d = new Duel({ trial: x.id, mirror, lesson }, () => {}, 'easy');
      d.start();
      const send = (move) => d.receive('A', { turn: 1, phase: d.phase, move, type: 'LOCK' });
      assert(validateMove(d.state, 'A', x.answer).valid);
      assert(validateMove(d.state, 'B', x.rival).valid);
      if (lesson) {
        send(x.start);
        assert.equal(d.phase, 'shift');
      }
      send(x.answer);
      assert.equal(d.state.winner, 'A', x.id);
      assert.equal(d.phase, 'end');
      d.stop();
    }
  }
const rng = createRng(37),
  counts = { A: 0, B: 0, DRAW: 0 };
for (let i = 0; i < 60; i++) {
  let level = ['easy', 'tactical', 'predictor'][i % 3];
  let s = createInitialState({ blitz: true });
  assert.equal(s.cells.filter((c) => !c.blocked).length, 37);
  for (let turn = 1; turn <= 5; turn++) {
    assert(!s.winner);
    let a = botPlan(s, 'A', level, rng),
      b = botPlan(s, 'B', level, rng);
    const x = botShift(s, 'A', a, b, level, rng),
      y = botShift(s, 'B', b, a, level, rng);
    assert(validateMove(s, 'A', x).valid && validateMove(s, 'B', y).valid);
    s = resolveTurn(s, x, y).nextState;
    assert(!s.cells.some((c) => c.blocked && c.owner));
  }
  assert(s.winner);
  counts[s.winner]++;
}
console.log('Trials, mirror, tutorial and 60 blitz matches OK', counts);
