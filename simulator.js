/**
 * simulator.js — Fast headless Bot-vs-Bot match simulator & balance telemetry aggregator.
 * Runs 200 matches in-memory (sync for CLI/tests, chunked async for responsive browser UI).
 */

import { createInitialState, resolveTurn, createRng } from './engine.js';
import { chooseBotMove, botOrder } from './bot.js';

/**
 * Run a single complete match between botA and botB.
 */
export function simulateSingleMatch({
  botA = 'tactical',
  botB = 'tactical',
  config = {},
  seed = 1,
} = {}) {
  const rng = createRng(seed);
  let state = createInitialState(config);

  const classTurns = {
    A: { SPEAR: 0, SHIELD: 0, PINCER: 0 },
    B: { SPEAR: 0, SHIELD: 0, PINCER: 0 },
  };
  let passivesCount = { pierce: 0, fortify: 0, envelop: 0, isolated: 0, neutralized: 0, craters: 0 };
  let safety = 0;

  while (state.phase !== 'FINISHED' && safety < 25) {
    safety++;
    // Alternate RNG draw order symmetrically by parity of (seed + turn) so neither A nor B ever gets PRNG bias
    let moveA;
    let moveB;
    if ((seed + state.turn) % 2 === 0) {
      moveA = chooseBotMove(state, 'A', botA, rng);
      moveB = chooseBotMove(state, 'B', botB, rng);
    } else {
      moveB = chooseBotMove(state, 'B', botB, rng);
      moveA = chooseBotMove(state, 'A', botA, rng);
    }

    const { nextState, events } = resolveTurn(state, moveA, moveB, { A: botOrder(state,'A',moveA), B: botOrder(state,'B',moveB) });
    classTurns.A[events.classA]++;
    classTurns.B[events.classB]++;

    passivesCount.pierce += events.passives.pierce.A.length + events.passives.pierce.B.length;
    passivesCount.fortify +=
      (events.passives.fortify.A.length > 0 ? 1 : 0) + (events.passives.fortify.B.length > 0 ? 1 : 0);
    passivesCount.envelop += events.passives.envelop.A.length + events.passives.envelop.B.length;
    passivesCount.isolated += events.supply.isolated.A.length + events.supply.isolated.B.length;
    passivesCount.neutralized += events.supply.neutralized.A.length + events.supply.neutralized.B.length;
    passivesCount.craters += events.cratersCreated.length;

    state = nextState;
  }

  return {
    winner: state.winner || 'DRAW',
    winReason: state.winReason || 'DRAW',
    turns: state.history.length,
    vp: state.vp,
    classTurns,
    passivesCount,
  };
}

/**
 * Aggregate metrics across a batch of simulated matches.
 */
export function createAccumulator(totalMatches) {
  return {
    totalMatches,
    completed: 0,
    winsA: 0,
    winsB: 0,
    draws: 0,
    totalTurns: 0,
    winReasons: {
      VP: 0,
      BASE_BREACH: 0,
      TIEBREAK: 0,
      DRAW: 0,
    },
    classPicks: { SPEAR: 0, SHIELD: 0, PINCER: 0 },
    // Weighted match-win attribution per class pick (measures winrate when playing class X)
    classWinCredits: { SPEAR: 0, SHIELD: 0, PINCER: 0 },
    classTotalCredits: { SPEAR: 0, SHIELD: 0, PINCER: 0 },
    passives: { pierce: 0, fortify: 0, envelop: 0, isolated: 0, neutralized: 0, craters: 0 },
  };
}

export function foldMatchIntoAccumulator(acc, res) {
  acc.completed++;
  acc.totalTurns += res.turns;

  if (res.winner === 'A') acc.winsA++;
  else if (res.winner === 'B') acc.winsB++;
  else acc.draws++;

  if (res.winReason === 'BASE_BREACH') {
    acc.winReasons.BASE_BREACH++;
  } else if (
    res.winReason === 'VP_TARGET' ||
    res.winReason === 'TURN_LIMIT_VP' ||
    res.winReason === 'SUDDEN_DEATH_VP'
  ) {
    acc.winReasons.VP++;
  } else if (res.winReason === 'TURN_LIMIT_TILES' || res.winReason === 'SUDDEN_DEATH_TILES') {
    acc.winReasons.TIEBREAK++;
  } else {
    acc.winReasons.DRAW++;
  }

  for (const side of ['A', 'B']) {
    const winWeight = res.winner === side ? 1 : res.winner === 'DRAW' ? 0.5 : 0;
    for (const cls of ['SPEAR', 'SHIELD', 'PINCER']) {
      const picks = res.classTurns[side][cls];
      acc.classPicks[cls] += picks;
      acc.classTotalCredits[cls] += picks;
      acc.classWinCredits[cls] += picks * winWeight;
    }
  }

  acc.passives.pierce += res.passivesCount.pierce;
  acc.passives.fortify += res.passivesCount.fortify;
  acc.passives.envelop += res.passivesCount.envelop;
  acc.passives.isolated += res.passivesCount.isolated;
  acc.passives.neutralized += res.passivesCount.neutralized;
  acc.passives.craters += res.passivesCount.craters;
}

export function finalizeMetrics(acc, elapsedMs = 0) {
  const n = Math.max(1, acc.completed);
  const totalPicks = Math.max(1, acc.classPicks.SPEAR + acc.classPicks.SHIELD + acc.classPicks.PINCER);
  const winRateA = (acc.winsA / n) * 100;
  const winRateB = (acc.winsB / n) * 100;
  const drawRate = (acc.draws / n) * 100;
  const skew = Math.abs(winRateA - winRateB);

  const classes = {};
  for (const cls of ['SPEAR', 'SHIELD', 'PINCER']) {
    const picks = acc.classPicks[cls];
    const usagePct = (picks / totalPicks) * 100;
    const wrPct = acc.classTotalCredits[cls] > 0 ? (acc.classWinCredits[cls] / acc.classTotalCredits[cls]) * 100 : 0;
    classes[cls] = {
      picks,
      usagePct,
      winRatePct: wrPct,
    };
  }

  return {
    matches: acc.completed,
    elapsedMs,
    winsA: acc.winsA,
    winsB: acc.winsB,
    draws: acc.draws,
    winRateA,
    winRateB,
    drawRate,
    skew,
    avgTurns: acc.totalTurns / n,
    victoryBreakdown: {
      vpPct: (acc.winReasons.VP / n) * 100,
      breachPct: (acc.winReasons.BASE_BREACH / n) * 100,
      tiebreakPct: (acc.winReasons.TIEBREAK / n) * 100,
      drawPct: (acc.winReasons.DRAW / n) * 100,
    },
    classes,
    avgPassivesPerMatch: {
      pierce: acc.passives.pierce / n,
      fortify: acc.passives.fortify / n,
      envelop: acc.passives.envelop / n,
      isolated: acc.passives.isolated / n,
      neutralized: acc.passives.neutralized / n,
      craters: acc.passives.craters / n,
    },
  };
}

/**
 * Synchronous simulation runner (CLI / unit tests).
 */
export function runSimulationsSync({
  count = 200,
  botA = 'tactical',
  botB = 'tactical',
  config = {},
  baseSeed = 4201,
} = {}) {
  const t0 = Date.now();
  const acc = createAccumulator(count);
  for (let i = 0; i < count; i++) {
    const res = simulateSingleMatch({
      botA,
      botB,
      config,
      seed: baseSeed + i * 97,
    });
    foldMatchIntoAccumulator(acc, res);
  }
  return finalizeMetrics(acc, Date.now() - t0);
}

/**
 * Asynchronous chunked simulation runner for browser UI (keeps 60fps responsive).
 */
export async function runSimulationsAsync({
  count = 200,
  botA = 'tactical',
  botB = 'tactical',
  config = {},
  baseSeed = Date.now() & 0xffff,
  chunkSize = 10,
  onProgress = null,
} = {}) {
  const t0 = Date.now();
  const acc = createAccumulator(count);

  for (let i = 0; i < count; i += chunkSize) {
    const end = Math.min(count, i + chunkSize);
    for (let j = i; j < end; j++) {
      const res = simulateSingleMatch({
        botA,
        botB,
        config,
        seed: baseSeed + j * 97,
      });
      foldMatchIntoAccumulator(acc, res);
    }
    if (onProgress) onProgress(acc.completed, count);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return finalizeMetrics(acc, Date.now() - t0);
}
