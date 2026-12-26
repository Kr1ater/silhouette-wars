import { botPlan, botShift, defaults } from './match.js';
import { createInitialState, resolveTurn, createRng, playerView, validateMove } from './engine.js';
import { botOrder } from './bot.js';
import assert from 'node:assert/strict';
const totals = {},
  wins = {},
  count = Number(process.argv[2] || 60);
let shifted = 0,
  evolved = 0,
  turns = 0,
  skills = 0;
for (let i = 0; i < count; i++) {
  const j = Math.floor(i / 2),
    rev = i % 2;
  let rng = createRng(j + 1738),
    s = createInitialState({
      ...defaults,
      seed: j,
      map: ['valley', 'river', 'pass'][j % 3],
      generalA: ['akira', 'tomoe', 'ren'][j % 3],
      generalB: ['tomoe', 'akira', 'ren'][j % 3],
      vpToWin: Number(process.argv[3] || defaults.vpToWin),
    });
  if (rev) [s.config.generalA, s.config.generalB] = [s.config.generalB, s.config.generalA];
  let level = j % 2 ? 'tactical' : 'predictor';
  while (!s.winner) {
    const plans = {};
    for (const p of rev ? ['B', 'A'] : ['A', 'B']) plans[p] = botPlan(s, p, level, rng);
    let a = plans.A,
      b = plans.B;
    const shift = (p, m, n) => {
      let v = playerView(s, p);
      return botShift(
        v,
        p,
        m,
        n.filter((x) => !v.cells.find((c) => c.q === x.q && c.r === x.r).hidden),
        level,
        rng,
      );
    };
    let x, y;
    if (rev) {
      y = shift('B', b, a);
      x = shift('A', a, b);
    } else {
      x = shift('A', a, b);
      y = shift('B', b, a);
    }
    assert(validateMove(s, 'A', x).valid && validateMove(s, 'B', y).valid);
    turns++;
    shifted += Number(x !== a) + Number(y !== b);
    evolved += x.length + y.length - 10;
    let r = resolveTurn(s, x, y, { A: botOrder(s, 'A', x), B: botOrder(s, 'B', y) });
    s = r.nextState;
    skills += Object.values(r.events.skills).filter(Boolean).length;
    assert(s.turn <= 12);
  }
  totals[s.winReason] = (totals[s.winReason] || 0) + 1;
  wins[s.winner] = (wins[s.winner] || 0) + 1;
}
console.log({ count, totals, wins, turns, shifted, evolved, skills });
