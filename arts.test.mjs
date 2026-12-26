import assert from 'node:assert/strict';
import { createInitialState, validateMove, playerView, getCell, hexDistance, resolveTurn } from './engine.js';
import { finishArts, objective, repair, reshape, canEvolve, shared } from './arts.js';
import { Duel, defaults, lessonMove, shiftOK } from './match.js';
const fresh = () => createInitialState(defaults),
  cell = (s, q, r) => getCell(s.cells, q, r);
const idle = [
  { q: 1, r: -5 },
  { q: 2, r: -5 },
  { q: 3, r: -5 },
  { q: 2, r: -4 },
  { q: 1, r: -4 },
];
const step = (s, m, b = idle, o = {}) => resolveTurn(s, m, b, o).nextState;
let s = fresh();
assert.equal(s.cells.length, 91);
assert.equal(s.cells.filter((c) => c.r === 0).length, 11);
assert.equal(s.cells.filter((c) => c.owner === 'A').length, 4);
const spear = lessonMove(0),
  shield = lessonMove(1),
  pincer = lessonMove(2);
assert.equal(shared(shield, pincer), 4);
assert(shiftOK(shield, pincer));
assert(!shiftOK(spear, shield));
s = step(s, spear);
s = step(s, shield);
s = step(s, pincer);
assert(s.history[2].art.A.includes('living'));
assert.equal(s.history[2].combo.A, 1);
assert(s.history[2].art.A.includes('combo'));
s = step(s, pincer);
assert(canEvolve(s, 'A', pincer));
const sixth = pincer.concat({ q: 0, r: 0 });
assert(validateMove(s, 'A', sixth).valid);
assert(!shiftOK(sixth, sixth.slice().reverse()));
s = step(s, sixth);
assert(!canEvolve(s, 'A', pincer));
assert(s.art.A.used.PINCER);
s = fresh();
s.art.A.seals = 2;
assert(!step(s, spear, idle, { A: true }).spent.A);
s.art.A.seals = 3;
const ordered = step(s, spear, idle, { A: true });
assert(ordered.spent.A);
assert.equal(ordered.art.A.seals, 0);
assert(!step(ordered, spear, idle, { A: true }).history.at(-1).skills.A);
for (const [i, cl] of ['SPEAR', 'SHIELD', 'PINCER'].entries()) {
  s = fresh();
  s.turn = i + 1;
  assert.equal(objective(s).shapeClass, cl);
}
s = fresh();
s.turn = 4;
reshape(s);
assert(cell(s, 1, -2).blocked);
s = createInitialState({ ...defaults, map: 'river' });
assert(cell(s, 1, 0).blocked);
s.turn = 4;
reshape(s);
assert(!cell(s, 1, 0).blocked);
s.turn = 7;
reshape(s);
assert(cell(s, 1, 0).blocked);
s.turn = 9;
reshape(s);
assert(s.eclipse);
assert(playerView(s, 'A').cells.some((c) => c.hidden));
s.turn = 10;
reshape(s);
assert(!s.eclipse);
assert.equal(cell(s, 5, 0).terrain, 'ruin');
assert.equal(cell(s, -2, 5).owner, 'A');
const ev = () => ({
  moveA: [],
  moveB: [],
  classA: 'SHIELD',
  classB: 'SHIELD',
  enemyHits: {},
  art: { A: [], B: [] },
  combo: {},
  passives: { envelop: { A: [], B: [] } },
  skills: {},
  vpGained: { A: 0, B: 0 },
});
for (const [space, kind] of [
  [[[0, 0]], 'ma'],
  [
    [
      [0, 0],
      [1, 0],
    ],
    'lane',
  ],
  [
    [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
    'triangle',
  ],
  [
    [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ],
    'lantern',
  ],
]) {
  const before = fresh(),
    after = fresh(),
    holes = space.map(([q, r]) => cell(after, q, r));
  for (const c of after.cells) if (!holes.includes(c) && holes.some((n) => hexDistance(c, n) === 1)) c.owner = 'A';
  const e = ev();
  finishArts(before, after, e);
  assert(e.art.A.includes(kind));
  if (kind === 'ma') {
    assert.equal(e.vpGained.A, 1);
    const again = ev();
    finishArts(before, after, again);
    assert.equal(again.vpGained.A, 0);
  }
  if (kind === 'lane') assert(holes.every((c) => c.owner === 'A'));
  if (kind === 'triangle') assert(after.cells.some((c) => c.fortified));
  if (kind === 'lantern') assert.equal(e.vpGained.A, 1);
}
const before = fresh(),
  cool = fresh();
cell(before, 0, 1).crater = true;
repair(before, cool, ev());
assert(cell(cool, 0, 1).gold);
const fixed = fresh();
cell(fixed, 0, 1).owner = 'A';
const effect = ev();
effect.moveA = shield;
repair(cool, fixed, effect);
assert(effect.art.A.includes('gold'));
assert(cell(fixed, 0, 1).fortified);
assert(!cell(fixed, 0, 1).gold);
const packets = [];
const d = new Duel({ untimed: true, fog: true }, (p, m) => packets.push(m));
d.start();
assert(packets.every((x) => x.other.length === 0));
d.receive('A', { type: 'DRAFT', phase: 'plan', turn: 1, move: spear.slice(0, 3) });
d.finishPhase();
assert.equal(d.phase, 'shift');
assert.equal(d.plans.A.length, 5);
const orig = d.plans.A;
assert(packets.at(-1).other.length < 5);
d.finishPhase();
assert.equal(d.phase, 'reveal');
assert.deepEqual(d.state.history.at(-1).moveA, orig);
d.stop();
console.log('Shape Shift, living armor, combos, seals, evolution, events, fog, kintsugi, enclosures, timeout OK');
