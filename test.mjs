/**
 * test.mjs — Deterministic unit tests & 200-match balance verification for Hexagonal Silhouette Wars.
 * Runs identically under Node.js (`node test.mjs`) or macOS JavaScriptCore (`jsc -m test.mjs`).
 */

import {
  FREE_PENTAHEXES,
  ALL_FIXED_PENTAHEXES,
  FIXED_PENTAHEXES_BY_CLASS,
  classifyPentahex,
  previewClassification,
  compareClasses,
} from './classifier.js';

import {
  MAPS, playerView, turnView,
  BOARD_CELL_COUNT,
  HOME_BASES,
  CONTROL_POINTS,
  inBounds,
  getCell,
  hexDistance,
  createInitialState,
  validateMove,
  autoCompleteMove,
  resolveTurn,
} from './engine.js';

import { chooseBotMove, botOrder } from './bot.js';
import { lessons, provinces, replayFrames } from './modes.js';
import { runSimulationsSync } from './simulator.js';
import { SoloAITransport, BroadcastChannelTransport } from './transport.js';

const log = typeof console !== 'undefined' && console.log ? (...a) => console.log(...a) : (...a) => print(a.join(' '));

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (!cond) {
    failed++;
    log(`  [FAIL] ${msg}`);
  } else {
    passed++;
  }
}

function assertEq(actual, expected, msg) {
  if (actual !== expected) {
    failed++;
    log(`  [FAIL] ${msg} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
  } else {
    passed++;
  }
}

log('=== 1. HEX CLASSIFIER TESTS (22 free / 186 fixed pentahexes) ===');
{
  assertEq(FREE_PENTAHEXES.length, 22, 'Exactly 22 canonical free pentahexes');
  assertEq(ALL_FIXED_PENTAHEXES.length, 186, 'Exactly 186 distinct fixed pentahexes');

  const freeCounts = { SPEAR: 0, SHIELD: 0, PINCER: 0 };
  for (const free of FREE_PENTAHEXES) {
    freeCounts[free.shapeClass]++;
    const res = classifyPentahex(free.sample);
    assert(res.valid, `Free pentahex ${free.code} is valid`);
    assertEq(res.shapeClass, free.shapeClass, `Free pentahex ${free.code} -> ${free.shapeClass}`);
    assertEq(res.shapeName, free.code, `Free pentahex ${free.code} keeps code`);
  }
  assertEq(freeCounts.SPEAR, 6, 'SPEAR has 6 free pentahexes');
  assertEq(freeCounts.SHIELD, 10, 'SHIELD has 10 free pentahexes');
  assertEq(freeCounts.PINCER, 6, 'PINCER has 6 free pentahexes');

  assertEq(FIXED_PENTAHEXES_BY_CLASS.SPEAR.length, 45, 'SPEAR has 45 fixed orientations');
  assertEq(FIXED_PENTAHEXES_BY_CLASS.SHIELD.length, 87, 'SHIELD has 87 fixed orientations');
  assertEq(FIXED_PENTAHEXES_BY_CLASS.PINCER.length, 54, 'PINCER has 54 fixed orientations');

  // Verify ALL 186 dihedral orientations preserve class & code
  for (const fixed of ALL_FIXED_PENTAHEXES) {
    const res = classifyPentahex(fixed.cells);
    assert(res.valid, `Fixed ${fixed.name} (${fixed.signature}) valid`);
    assertEq(res.shapeClass, fixed.shapeClass, `Fixed ${fixed.name} preserves class ${fixed.shapeClass}`);
    assertEq(res.shapeName, fixed.name, `Fixed ${fixed.name} preserves name`);
  }

  // Live partial preview: 3-hex triangle locks in SHIELD immediately
  const tri = [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 0, r: 1 }];
  const prevTri = previewClassification(tri, inBounds);
  assertEq(prevTri.shapeClass, 'SHIELD', '3-hex triangle locks in SHIELD');
  assertEq(prevTri.confirmed, true, '3-hex triangle confirmed=true');

  // 4-hex straight line leans SPEAR
  const line4 = [{ q: -1, r: 0 }, { q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }];
  const prevLine = previewClassification(line4, inBounds);
  assertEq(prevLine.shapeClass, 'SPEAR', '4-hex straight line leans SPEAR');

  // RPS triangle
  assertEq(compareClasses('SPEAR', 'SHIELD'), 'A', 'SPEAR > SHIELD');
  assertEq(compareClasses('SHIELD', 'PINCER'), 'A', 'SHIELD > PINCER');
  assertEq(compareClasses('PINCER', 'SPEAR'), 'A', 'PINCER > SPEAR');
  assertEq(compareClasses('SPEAR', 'SPEAR'), null, 'Mirror match returns null');
}

log('=== 2. HEX ENGINE RULE TESTS (R=5, 91 hexes) ===');
{
  const s0 = createInitialState();
  for (const side of ['A','B']) {
    const homes = s0.cells.filter(c => c.owner === side);
    assertEq(homes.length, 4, 'Four home cells per side');
    assert(homes.every(c => c.bastion && HOME_BASES[side].some(h => h.q === c.q && h.r === c.r)), 'Home definitions agree');
    assertEq(homes.reduce((sum,c) => sum + c.q + c.r/2, 0), 0, 'Centered home row');
  }
  assertEq(BOARD_CELL_COUNT, 91, 'Regular hex radius 5 has exactly 91 hexes');
  assertEq(getCell(s0.cells, -2, 5).owner, 'A', 'Player A center Home Base owned by A');
  assertEq(getCell(s0.cells, 2, -5).owner, 'B', 'Player B center Home Base owned by B');
  assertEq(getCell(s0.cells, 0, 0).owner, null, 'Center Crown (0,0) starts neutral');

  // Every Control Point is at exact hex distance 5 from both Home Bases!
  for (const cp of CONTROL_POINTS) {
    const distA = Math.min(...HOME_BASES.A.map((b) => hexDistance(cp, b)));
    const distB = Math.min(...HOME_BASES.B.map((b) => hexDistance(cp, b)));
    assertEq(distA, 5, `CP (${cp.q},${cp.r}) is distance 5 from Base A`);
    assertEq(distB, 5, `CP (${cp.q},${cp.r}) is distance 5 from Base B`);
  }

  // Disconnected rejected
  const disc = [{ q: -2, r: 3 }, { q: -2, r: 2 }, { q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }];
  assertEq(validateMove(s0, 'A', disc).reason, 'NOT_CONNECTED', 'Disconnected hex move rejected');

  // Unanchored rejected
  const unanc = [{ q: 0, r: -1 }, { q: 0, r: 0 }, { q: 1, r: 0 }, { q: 0, r: 1 }, { q: -1, r: 1 }];
  assertEq(validateMove(s0, 'A', unanc).reason, 'NOT_ANCHORED', 'Unanchored hex move rejected');

  // Auto-complete always valid
  const autoEmpty = autoCompleteMove(s0, 'A', []);
  assert(validateMove(s0, 'A', autoEmpty).valid, 'Auto-complete from empty is valid');
  const autoPart = autoCompleteMove(s0, 'A', [{ q: -2, r: 3 }, { q: -1, r: 2 }]);
  assert(validateMove(s0, 'A', autoPart).valid, 'Auto-complete from partial is valid');

  // Mirror clash & CRATER lifecycle on Crown (0,0)
  // Establish one forward outpost each for a three-cell collision.
  getCell(s0.cells,-2,4).owner = 'A';
  getCell(s0.cells,2,-4).owner = 'B';
  const spearA = [{ q: -2, r: 3 }, { q: -1, r: 2 }, { q: 0, r: 1 }, { q: 0, r: 0 }, { q: 0, r: -1 }];
  const spearB = [{ q: 2, r: -3 }, { q: 1, r: -2 }, { q: 0, r: -1 }, { q: 0, r: 0 }, { q: 0, r: 1 }];
  const r1 = resolveTurn(s0, spearA, spearB);
  assertEq(r1.events.classA, 'SPEAR', 'spearA classified as SPEAR');
  assertEq(r1.events.clashWinner, 'MIRROR', 'SPEAR vs SPEAR is MIRROR');
  assertEq(getCell(r1.nextState.cells, 0, 0).crater, true, 'Tied mirror clash creates CRATER on Crown (0,0)');
  assertEq(r1.events.cratersCreated.length, 3, '3 tied hexes become craters');
  assertEq(validateMove(r1.nextState, 'A', spearA).reason, 'ON_CRATER', 'Cannot place on CRATER');

  // Next turn craters expire after turn resolves
  const shieldA = [{ q: -3, r: 3 }, { q: -2, r: 3 }, { q: -3, r: 2 }, { q: -2, r: 2 }, { q: -3, r: 1 }];
  const shieldB = [{ q: 3, r: -3 }, { q: 2, r: -3 }, { q: 3, r: -2 }, { q: 2, r: -2 }, { q: 3, r: -1 }];
  const r2 = resolveTurn(r1.nextState, shieldA, shieldB);
  assertEq(r2.events.classA, 'SHIELD', 'Clustered 5-hex shape classified as SHIELD');
  assertEq(getCell(r2.nextState.cells, 0, 0).crater, false, 'Old CRATER clears after 1 turn');
  assertEq(getCell(r2.nextState.cells, -3, 1).fortified, true, 'SHIELD fortifies captured hex');

  // FORTIFIED blocks PINCER while SPEAR pierces + triggers Pierce!
  const sFort = createInitialState();
  getCell(sFort.cells, 0, 0).owner = 'B';
  getCell(sFort.cells, 0, 0).fortified = true;
  getCell(sFort.cells, 0, -1).owner = 'B';
  getCell(sFort.cells, 0, -2).owner = 'B';
  getCell(sFort.cells, 0, 1).owner = 'A';
  // PINCER C-claw hitting (0,0): (0,0), (1,0), (1,1), (0,2), (-1,2) -> wait check diam & tris!
  // Simple C-claw around (0,1): (0,0), (1,0), (1,1), (0,2), (-1,2) -> dist((1,0),(-1,2))=2, tris=0 -> PINCER!
  const pincerAtk = [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 1, r: 1 }, { q: 0, r: 2 }, { q: -1, r: 2 }];
  const awayB = [{ q: 3, r: -3 }, { q: 4, r: -3 }, { q: 3, r: -2 }, { q: 4, r: -2 }, { q: 3, r: -4 }];
  const rBlock = resolveTurn(sFort, pincerAtk, awayB);
  assertEq(rBlock.events.classA, 'PINCER', 'C-claw classified as PINCER');
  assertEq(getCell(rBlock.nextState.cells, 0, 0).owner, 'B', 'FORTIFIED blocks PINCER capture');
  assertEq(getCell(rBlock.nextState.cells, 0, 0).fortified, false, 'PINCER strips FORTIFIED');

  // SPEAR pierces fortified (0,0) + hits (0,-1) (>=2 enemy hits) -> Pierce captures (0,-2)!
  const spearAtk = [{ q: 0, r: 3 }, { q: 0, r: 2 }, { q: 0, r: 1 }, { q: 0, r: 0 }, { q: 0, r: -1 }];
  const rPierce = resolveTurn(sFort, spearAtk, awayB);
  assertEq(getCell(rPierce.nextState.cells, 0, 0).owner, 'A', 'SPEAR pierces FORTIFIED Crown');
  assertEq(rPierce.events.passives.pierce.A.length, 1, 'SPEAR Pierce triggers after >=2 enemy hits');
  assertEq(getCell(rPierce.nextState.cells, 0, -2).owner, 'A', 'SPEAR Pierce captures front-adjacent enemy hex (0,-2)');

  // PINCER Envelop test: C-claw wraps around Crown (0,0) on 5 of 6 sides!
  // Neighbors of (0,0): (1,0), (1,-1), (0,-1), (-1,0), (-1,1), (0,1).
  // Take 5 consecutive neighbors: (-1,0), (-1,1), (0,1), (1,0), (1,-1) -> connected C-ring around (0,0)!
  const sEnv = createInitialState();
  getCell(sEnv.cells, 0, 2).owner = 'A';
  const cClaw = [{ q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 }, { q: 1, r: 0 }, { q: 1, r: -1 }];
  const rEnv = resolveTurn(sEnv, cClaw, awayB);
  assertEq(rEnv.events.classA, 'PINCER', '5-hex C-ring classified as PINCER');
  assertEq(rEnv.events.passives.envelop.A.length, 1, 'C-ring envelops surrounded Crown (0,0)');
  assertEq(getCell(rEnv.nextState.cells, 0, 0).owner, 'A', 'Enveloped Crown (0,0) captured by A');
  assertEq(rEnv.events.vpGained.A, 2, 'Enveloped Crown immediately awards +2 VP');

  // Supply Cut-off 2-turn neutralization
  const sSup = createInitialState();
  getCell(sSup.cells, -3, -1).owner = 'A';
  getCell(sSup.cells, -3, -1).fortified = true;
  const holdA = [{ q: -3, r: 4 }, { q: -2, r: 4 }, { q: -1, r: 4 }, { q: -2, r: 3 }, { q: -1, r: 3 }];
  const sup1 = resolveTurn(sSup, holdA, awayB);
  assertEq(getCell(sup1.nextState.cells, -3, -1).isolatedTurns, 1, 'Isolated hex marked isolatedTurns=1');
  assertEq(getCell(sup1.nextState.cells, -3, -1).fortified, false, 'Isolated hex loses FORTIFIED');
  const sup2 = resolveTurn(sup1.nextState, holdA, awayB);
  assertEq(getCell(sup2.nextState.cells, -3, -1).owner, null, 'Isolated hex turns neutral after 2 turns');

  // Base Breach with Bastion (1st hit cracks, 2nd supplied hit wins!)
  const sBreach = createInitialState();
  // Supplied corridor for A from (-2,5) up to (2,-3): (-1,3),(0,2),(0,1),(1,0),(1,-1),(1,-2),(2,-3)
  for (const [q, r] of [[-2,4], [-1, 3], [0, 2], [0, 1], [1, 0], [1, -1], [1, -2], [2, -3]]) {
    getCell(sBreach.cells, q, r).owner = 'A';
  }
  const breachMove = [{ q: 1, r: -5 }, { q: 2, r: -5 }, { q: 2, r: -4 }, { q: 1, r: -4 }, { q: 2, r: -3 }];
  const bCorner = [{ q: 3, r: -4 }, { q: 4, r: -3 }, { q: 3, r: -3 }, { q: 4, r: -2 }, { q: 3, r: -2 }];
  const rCrack = resolveTurn(sBreach, breachMove, bCorner);
  assertEq(rCrack.nextState.winner, null, '1st hit cracks Home Base Bastion');
  assertEq(getCell(rCrack.nextState.cells, 1, -5).bastion, false, 'Bastion cracked on (1,-5)');
  assertEq(getCell(rCrack.nextState.cells, 2, -5).bastion, false, 'Bastion cracked on (2,-5)');
  const rBreach = resolveTurn(rCrack.nextState, breachMove, bCorner);
  assertEq(rBreach.nextState.winner, 'A', '2nd supplied hit triggers Base Breach victory');
  assertEq(rBreach.nextState.winReason, 'BASE_BREACH', 'Win reason is BASE_BREACH');

  // 180° rotational symmetry: (q,r) <-> (-q,-r)
  const rot180 = (cells) => cells.map((c) => ({ q: -c.q, r: -c.r }));
  const mA = [{q:-2,r:4},{q:-2,r:3},{q:-1,r:2},{q:0,r:1},{q:0,r:0}];
  const mB = [{q:2,r:-4},{q:1,r:-3},{q:0,r:-2},{q:0,r:-1},{q:1,r:-1}];
  const sym1 = resolveTurn(createInitialState(), mA, mB);
  const sym2 = resolveTurn(createInitialState(), rot180(mB), rot180(mA));
  assertEq(sym1.events.vpGained.A, sym2.events.vpGained.B, '180° symmetry: VP A == mirrored VP B');
  assertEq(sym1.events.vpGained.B, sym2.events.vpGained.A, '180° symmetry: VP B == mirrored VP A');
  assertEq(sym1.events.tilesTotal.A, sym2.events.tilesTotal.B, '180° symmetry: tiles A == mirrored tiles B');
  assertEq(sym1.events.tilesTotal.B, sym2.events.tilesTotal.A, '180° symmetry: tiles B == mirrored tiles A');
}

log('=== MAPS, ORDERS, TUTORIAL, FOG & REPLAYS ===');
{
  const move = list => list.map(([q,r])=>({q,r}));
  const hold = move([[1,-5],[2,-5],[3,-5],[2,-4],[1,-4]]);
  const opening = move(lessons[0].cells);
  const base = createInitialState({fog:true, generalA:'ren'});
  assertEq(base.cells.filter(c=>c.r===0).length,11,'Eleven hexes across');
  assertEq(getCell(playerView(base,'A').cells,2,-3).hidden,true,'Distant cell concealed');
  const first = resolveTurn(base,opening,hold,{A:true,B:true});
  assertEq(first.events.tribute.A,1,'Ren scores a point for the crown');
  assertEq(first.nextState.vp.A,3,'Ren bonus added once');
  assertEq(first.nextState.spent.B,true,'Opponent also uses an order');
  assertEq(base.spent.A,false,'Resolving does not mutate prior state');
  const masked = turnView(first.nextState,first.events,'A');
  assert(!('moveB' in masked.nextState.history[0]),'No full move in fogged history');
  assert(masked.events.moveB.length<5,'Enemy orders filtered under fog');
  assertEq(first.events.moveB.length,5,'Fog view does not change original events');
  const second=resolveTurn(first.nextState,move(lessons[1].cells),hold,{A:true});
  assertEq(second.events.skills.A,null,'Cannot repeat general order');
  const third=resolveTurn(second.nextState,move(lessons[2].cells),hold);
  assertEq(third.events.combo.A,2,'Three classes grant +2');
  assertEq(third.nextState.chain.A.length,0,'Combo resets after payment');
  assertEq(third.events.combo.B,0,'Identical classes do not chain');
  const training = new SoloAITransport({lesson:true,config:{vpToWin:8,maxTurns:3,generals:false}});
  let deadline = 0;
  training.on('turn_start',p=>deadline=p.deadlineMs);
  training.start();
  assertEq(deadline,null,'Training has no timer');
  for(const step of lessons) {
    const cells = move(step.cells);
    assert(validateMove(training.state,'A',cells).valid,'Valid lesson move');
    training.submitMove(cells);
    if (!training.state.winner) training._startTurnClock();
  }
  assertEq(training.state.winner,'A','Tutorial winnable in three steps');
  training.destroy();

  const siege = createInitialState({generalA:'akira'});
  const advance=move([[0,0],[1,-1],[1,-2],[2,-3],[2,-4]]);
  for (const [q,r] of [[-2,4],[-1,3],[0,2],[0,1],[1,-4]]) getCell(siege.cells,q,r).owner='A';
  const defend=move([[3,-5],[4,-5],[4,-4],[5,-5],[5,-4]]);
  const surrounded=resolveTurn(siege,advance,defend);
  assertEq(getCell(surrounded.nextState.cells,2,-5).bastion,false,'Supplied siege strips protection');
  assertEq(getCell(surrounded.nextState.cells,2,-5).owner,'B','Siege does not capture');
  const rush=move([[1,-5],[2,-5],[2,-4],[1,-4],[1,-3]]);
  const assault=resolveTurn(siege,rush,defend,{A:true});
  assertEq(getCell(assault.nextState.cells,1,-5).owner,'A','Akira bypasses bastion');
  const fort=createInitialState({generalA:'tomoe'});
  getCell(fort.cells,-1,5).bastion=false;
  const fortified=resolveTurn(fort,opening,hold,{A:true});
  assertEq(getCell(fortified.nextState.cells,-1,5).bastion,true,'Tomoe repairs home');
  assert(getCell(fortified.nextState.cells,0,0).fortified,'Tomoe fortifies a spear');
  for (const map of Object.keys(MAPS)) {
    const state=createInitialState({map});
    for(const c of state.cells.filter(c=>c.blocked)) {
      assert(!getCell(state.cells,-c.q,-c.r).point,'No blocked objective');
      assert(getCell(state.cells,-c.q,-c.r).blocked,'Terrain is rotationally symmetric');
      assertEq(validateMove(state,'A',[c,...opening.slice(0,4)]).reason,'BLOCKED','Blocked terrain rejected');
    }
    for(const cp of MAPS[map].points) assert(getCell(state.cells,cp.q,cp.r).point,'Objective placed');
    for(const p of ['A','B']) assert(validateMove(state,p,autoCompleteMove(state,p)).valid,'Auto move valid on '+map);
  }
  for(const [index,province] of provinces.entries()) {
    let state=createInitialState(province);
    let seed=index+1;
    const rng=()=>((seed=seed*16807%2147483647)/2147483647);
    while(!state.winner && state.turn<=11) {
      const a=chooseBotMove(state,'A','tactical',rng);
      const b=chooseBotMove(state,'B',province.level,rng);
      assert(validateMove(state,'A',a).valid && validateMove(state,'B',b).valid,'Legal campaign orders');
      state=resolveTurn(state,a,b,{A:botOrder(state,'A',a),B:botOrder(state,'B',b)}).nextState;
      assert(!state.cells.some(c=>c.blocked && c.owner),'Terrain stays neutral');
    }
    assert(!!state.winner,'Province can finish');
    const replay=replayFrames(JSON.parse(JSON.stringify(state)));
    assertEq(JSON.stringify(replay.at(-1).nextState),JSON.stringify(state),'Replay exactly reproduces province '+index);
  }
}

log('=== 2B. TRANSPORT TESTS (SoloAI + 2-Tab BroadcastChannel hidden WEGO) ===');
{
  let soloReady = null;
  let soloResolved = null;
  const solo = new SoloAITransport({ botLevel: 'tactical', config: { turnTimerSec: 12 } });
  solo.on('ready', (p) => (soloReady = p));
  solo.on('turn_resolved', (r) => (soloResolved = r));
  solo.start();
  assert(soloReady !== null && soloReady.localPlayer === 'A', 'SoloAITransport emits ready as Player A');
  const moveA1 = [{q:-2,r:4},{q:-2,r:3},{q:-1,r:2},{q:0,r:1},{q:0,r:0}];
  solo.submitMove(moveA1);
  assert(soloResolved !== null && soloResolved.events.turn === 1, 'SoloAITransport resolves Turn 1 on Lock In');
  solo.destroy();

  const bus = new Map();
  globalThis.BroadcastChannel = class MockBC {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      if (!bus.has(name)) bus.set(name, new Set());
      bus.get(name).add(this);
    }
    postMessage(data) {
      const peers = bus.get(this.name);
      if (!peers) return;
      const cloned = JSON.parse(JSON.stringify(data));
      for (const peer of peers) {
        if (peer !== this && peer.onmessage) peer.onmessage({ data: cloned });
      }
    }
    close() {
      bus.get(this.name)?.delete(this);
    }
  };

  let readyA = null;
  let readyB = null;
  let oppLockedA = false;
  let oppLockedB = false;
  let resA = null;
  let resB = null;

  const tabA = new BroadcastChannelTransport({ roomCode: 'HEX1' });
  tabA.on('ready', (p) => (readyA = p));
  tabA.on('opponent_locked', () => (oppLockedA = true));
  tabA.on('turn_resolved', (r) => (resA = r));
  tabA.start();

  if (typeof setTimeout === 'function') {
    await new Promise((resolve) => setTimeout(resolve, 330));
  } else {
    tabA.localPlayer = 'A';
  }

  const tabB = new BroadcastChannelTransport({ roomCode: 'HEX1' });
  tabB.on('ready', (p) => (readyB = p));
  tabB.on('opponent_locked', () => (oppLockedB = true));
  tabB.on('turn_resolved', (r) => (resB = r));
  tabB.start();

  assertEq(readyA?.localPlayer, 'A', '2-Tab Host assigned Player A');
  assertEq(readyB?.localPlayer, 'B', '2-Tab Guest assigned Player B');

  const moveB1 = [{q:2,r:-4},{q:1,r:-3},{q:0,r:-2},{q:0,r:-1},{q:1,r:-1}];
  tabB.submitMove(moveB1);
  assertEq(oppLockedA, true, 'Tab A notified that Tab B locked in');
  assertEq(resA, null, 'Hidden WEGO: Tab A does not resolve until A locks in');

  tabA.submitMove(moveA1);
  assertEq(oppLockedB, true, 'Tab B notified that Tab A locked in');
  assert(resA !== null && resB !== null, 'Both tabs receive TURN_RESOLVED simultaneously');
  assertEq(resA?.events?.classA, resB?.events?.classA, 'Both tabs see identical Turn 1 resolution');

  tabA.destroy();
  tabB.destroy();
}

log(`\nUnit tests summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) {
  throw new Error(`${failed} unit test(s) failed!`);
}

log('\n=== 3. HEX BALANCE SIMULATIONS (200 matches each) ===');

function printReport(title, m) {
  log(`\n--- ${title} (${m.matches} matches in ${m.elapsedMs}ms) ---`);
  log(
    `Winrate:  A=${m.winRateA.toFixed(1)}% (${m.winsA}) | B=${m.winRateB.toFixed(1)}% (${m.winsB}) | Draw=${m.drawRate.toFixed(1)}% (${m.draws}) | Skew=${m.skew.toFixed(1)}%`
  );
  log(`Avg Len:  ${m.avgTurns.toFixed(2)} turns`);
  log(
    `Victory:  VP=${m.victoryBreakdown.vpPct.toFixed(1)}% | BaseBreach=${m.victoryBreakdown.breachPct.toFixed(1)}% | Tiebreak=${m.victoryBreakdown.tiebreakPct.toFixed(1)}% | Draw=${m.victoryBreakdown.drawPct.toFixed(1)}%`
  );
  for (const cls of ['SPEAR', 'SHIELD', 'PINCER']) {
    const c = m.classes[cls];
    log(`  ${cls.padEnd(6)}: usage=${c.usagePct.toFixed(1)}% (${c.picks} picks) | winrate=${c.winRatePct.toFixed(1)}%`);
  }
  const p = m.avgPassivesPerMatch;
  log(
    `Passives/match: Pierce=${p.pierce.toFixed(2)}, FortifyTurns=${p.fortify.toFixed(2)}, Envelop=${p.envelop.toFixed(2)}, Isolated=${p.isolated.toFixed(2)}, Neutralized=${p.neutralized.toFixed(2)}, Craters=${p.craters.toFixed(2)}`
  );
}

const simTac = runSimulationsSync({ count: 200, botA: 'tactical', botB: 'tactical', baseSeed: 1101 });
printReport('L2 Tactical vs L2 Tactical (HEX)', simTac);

const simPred = runSimulationsSync({ count: 200, botA: 'predictor', botB: 'predictor', baseSeed: 2101 });
printReport('L3 Predictor vs L3 Predictor (HEX)', simPred);

const simSkill = runSimulationsSync({ count: 100, botA: 'predictor', botB: 'easy', baseSeed: 3101 });
printReport('Skill Check: L3 Predictor (A) vs L1 Easy (B) (HEX)', simSkill);
