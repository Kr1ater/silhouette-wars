/**
 * ui.js — Thin greybox SVG hexagonal board UI controller for Silhouette Wars.
 * Strictly separated from pure game logic (engine.js / classifier.js / bot.js / simulator.js / transport.js).
 */

import { CLASS_META, hexKey, previewClassification } from './classifier.js';
import {
  BOARD_HEXES,
  DEFAULT_CONFIG,
  inBounds,
  getCell,
  getControlPoint,
  getHomeBaseOwner,
  getOpponent,
  countOwnedTiles,
  validateMove,
  getPassivePreview,
} from './engine.js';
import {
  SoloAITransport,
  BroadcastChannelTransport,
  WebSocketTransport,
  generateRoomCode,
  REVEAL_DURATION_MS,
} from './transport.js';
import { runSimulationsAsync } from './simulator.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const HEX_SIZE = 32; // center-to-vertex spacing for pointy-top hexes
const SQRT3 = Math.sqrt(3);

// --- DOM References ---
const el = {
  startScreen: document.getElementById('start-screen'),
  gameStage: document.getElementById('game-stage'),
  hudCenter: document.getElementById('hud-center'),
  btnMenu: document.getElementById('btn-menu'),
  btnToggleDev: document.getElementById('btn-toggle-dev'),
  btnCloseDev: document.getElementById('btn-close-dev'),
  devPanel: document.getElementById('dev-panel'),

  // Menu
  btnPlayAi: document.getElementById('btn-play-ai'),
  btnOpenSim: document.getElementById('btn-open-sim'),
  inputRoomCode: document.getElementById('input-room-code'),
  btnRoomJoin: document.getElementById('btn-room-join'),
  btnQuickMatch: document.getElementById('btn-quick-match'),
  netModeHint: document.getElementById('net-mode-hint'),

  // HUD
  scoreA: document.getElementById('score-a'),
  scoreB: document.getElementById('score-b'),
  labelA: document.getElementById('label-a'),
  labelB: document.getElementById('label-b'),
  vpA: document.getElementById('vp-a'),
  vpB: document.getElementById('vp-b'),
  tilesA: document.getElementById('tiles-a'),
  tilesB: document.getElementById('tiles-b'),
  turnLabel: document.getElementById('turn-label'),
  phaseBadge: document.getElementById('phase-badge'),
  timerFill: document.getElementById('timer-fill'),
  timerText: document.getElementById('timer-text'),

  // Stage
  statusBanner: document.getElementById('status-banner'),
  statusBannerText: document.getElementById('status-banner-text'),
  statusBannerActions: document.getElementById('status-banner-actions'),
  revealStrip: document.getElementById('reveal-strip'),
  revealText: document.getElementById('reveal-text'),
  hexBoard: document.getElementById('hex-board'),

  // Controls
  cellCountBadge: document.getElementById('cell-count-badge'),
  liveClassBadge: document.getElementById('live-class-badge'),
  triangleHint: document.getElementById('triangle-hint'),
  validityMsg: document.getElementById('validity-msg'),
  passivePreviewMsg: document.getElementById('passive-preview-msg'),
  btnClear: document.getElementById('btn-clear'),
  btnLockIn: document.getElementById('btn-lock-in'),
  btnRematch: document.getElementById('btn-rematch'),

  // Dev Panel
  turnLog: document.getElementById('turn-log'),
  paramTimer: document.getElementById('param-timer'),
  paramVp: document.getElementById('param-vp'),
  paramSupply: document.getElementById('param-supply'),
  paramPassives: document.getElementById('param-passives'),
  paramFortify: document.getElementById('param-fortify'),
  paramBastion: document.getElementById('param-bastion'),
  btnApplyRestart: document.getElementById('btn-apply-restart'),
  simSection: document.getElementById('sim-section'),
  simMatchup: document.getElementById('sim-matchup'),
  btnRunSim: document.getElementById('btn-run-sim'),
  simProgress: document.getElementById('sim-progress'),
  simOutput: document.getElementById('sim-output'),
};

// --- UI State ---
let selectedBotLevel = 'tactical';
let selectedNetMode = 'broadcast';
let transport = null;
let gameState = null;
let localPlayer = 'A';
let opponentLabel = 'AI';
let roomCode = null;
let selectedCells = []; // [{q, r}]
let isLockedIn = false;
let opponentLocked = false;
let isRevealing = false;
let revealEvents = null;
let turnDeadlineMs = 0;
let timerRafId = null;
let revealTimeoutId = null;
let simRunning = false;

let isPointerDown = false;
let pointerPaintMode = 'add';

// SVG Hex Node Cache indexed by hex idx (0..60)
const hexNodes = [];

function readDevConfig() {
  return {
    turnTimerSec: Math.max(3, Math.min(60, Number(el.paramTimer.value) || DEFAULT_CONFIG.turnTimerSec)),
    vpToWin: Math.max(4, Math.min(30, Number(el.paramVp.value) || DEFAULT_CONFIG.vpToWin)),
    enableSupplyCutoff: el.paramSupply.checked,
    enableClassPassives: el.paramPassives.checked,
    fortifyBlocksNonSpear: el.paramFortify.checked,
    homeBaseBastion: el.paramBastion.checked,
  };
}

function hexToPixel(q, r, size = HEX_SIZE) {
  return {
    x: size * SQRT3 * (q + r * 0.5),
    y: size * 1.5 * r,
  };
}

function pointyHexPoints(radius) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${(radius * Math.cos(angle)).toFixed(2)},${(radius * Math.sin(angle)).toFixed(2)}`);
  }
  return pts.join(' ');
}

function createSvgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

// --- Build 61-Hex SVG Board Once ---
function initHexBoardSVG() {
  el.hexBoard.replaceChildren();
  hexNodes.length = 0;

  const outerPts = pointyHexPoints(HEX_SIZE - 2.2);
  const innerPts = pointyHexPoints(HEX_SIZE - 7.5);

  for (const h of BOARD_HEXES) {
    const { x, y } = hexToPixel(h.q, h.r);
    const g = createSvgEl('g', {
      class: 'hex-cell',
      transform: `translate(${x.toFixed(2)}, ${y.toFixed(2)})`,
      'data-q': h.q,
      'data-r': h.r,
      role: 'gridcell',
      'aria-label': `Hex ${h.q},${h.r}`,
    });

    const poly = createSvgEl('polygon', { class: 'hex-poly', points: outerPts });
    const inner = createSvgEl('polygon', { class: 'hex-inner', points: innerPts });
    const topTxt = createSvgEl('text', { class: 'hex-text hex-top', x: 0, y: -14 });
    const centerTxt = createSvgEl('text', { class: 'hex-text hex-center', x: 0, y: 1 });
    const botTxt = createSvgEl('text', { class: 'hex-text hex-bot', x: 0, y: 16 });
    const titleEl = createSvgEl('title');
    titleEl.textContent = `(${h.q}, ${h.r})`;

    g.append(titleEl, poly, inner, topTxt, centerTxt, botTxt);

    g.addEventListener('pointerdown', (ev) => {
      if (ev.button === 2) {
        ev.preventDefault();
        removeHex(h.q, h.r);
        return;
      }
      ev.preventDefault();
      if (!canEditSelection()) return;
      isPointerDown = true;
      const already = hasSelected(h.q, h.r);
      pointerPaintMode = already ? 'remove' : 'add';
      if (already) removeHex(h.q, h.r);
      else addHex(h.q, h.r);
    });

    g.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      if (canEditSelection()) removeHex(h.q, h.r);
    });

    el.hexBoard.appendChild(g);
    hexNodes.push({ g, topTxt, centerTxt, botTxt, titleEl, q: h.q, r: h.r });
  }

  // Smooth mouse & touch drag painting using exact hex polygon hit-testing
  el.hexBoard.addEventListener('pointermove', (ev) => {
    if (!isPointerDown || !canEditSelection()) return;
    const hit = document.elementFromPoint(ev.clientX, ev.clientY);
    const hexG = hit && hit.closest ? hit.closest('.hex-cell') : null;
    if (!hexG) return;
    const q = Number(hexG.getAttribute('data-q'));
    const r = Number(hexG.getAttribute('data-r'));
    if (Number.isInteger(q) && Number.isInteger(r)) {
      if (pointerPaintMode === 'add') addHex(q, r);
      else removeHex(q, r);
    }
  });

  window.addEventListener('pointerup', () => {
    isPointerDown = false;
  });
  window.addEventListener('pointercancel', () => {
    isPointerDown = false;
  });
}

function canEditSelection() {
  return Boolean(gameState && gameState.phase === 'PLANNING' && !isLockedIn && !isRevealing);
}

function hasSelected(q, r) {
  return selectedCells.some((c) => c.q === q && c.r === r);
}

function addHex(q, r) {
  if (!canEditSelection()) return;
  if (hasSelected(q, r)) return;
  if (selectedCells.length >= 5) return;
  const cell = getCell(gameState.cells, q, r);
  if (!cell) return;
  if (cell.crater) {
    el.validityMsg.textContent = `Hex (${q},${r}) is a CRATER — blocked this turn!`;
    el.validityMsg.className = 'validity-msg err';
    return;
  }
  selectedCells.push({ q, r });
  transport?.setPartialCells(selectedCells);
  renderBoardAndControls();
}

function removeHex(q, r) {
  if (!canEditSelection()) return;
  const idx = selectedCells.findIndex((c) => c.q === q && c.r === r);
  if (idx === -1) return;
  selectedCells.splice(idx, 1);
  transport?.setPartialCells(selectedCells);
  renderBoardAndControls();
}

function clearSelection() {
  if (!canEditSelection()) return;
  selectedCells = [];
  transport?.setPartialCells(selectedCells);
  renderBoardAndControls();
}

function lockInMove() {
  if (!canEditSelection() || !transport) return;
  const check = validateMove(gameState, localPlayer, selectedCells);
  if (!check.valid) return;
  transport.submitMove(selectedCells);
}

// --- Rendering ---
function renderHUD() {
  if (!gameState) return;
  const cfg = gameState.config;
  const tilesA = countOwnedTiles(gameState.cells, 'A');
  const tilesB = countOwnedTiles(gameState.cells, 'B');

  el.labelA.textContent = localPlayer === 'A' ? 'YOU (A)' : opponentLabel;
  el.labelB.textContent = localPlayer === 'B' ? 'YOU (B)' : opponentLabel;
  el.scoreA.classList.toggle('is-you', localPlayer === 'A');
  el.scoreB.classList.toggle('is-you', localPlayer === 'B');

  el.vpA.textContent = `${gameState.vp.A} / ${cfg.vpToWin}`;
  el.vpB.textContent = `${gameState.vp.B} / ${cfg.vpToWin}`;
  el.tilesA.textContent = `${tilesA} hex`;
  el.tilesB.textContent = `${tilesB} hex`;

  el.turnLabel.textContent =
    gameState.turn > cfg.maxTurns
      ? `SUDDEN DEATH · T${gameState.turn}`
      : `Turn ${gameState.turn} / ${cfg.maxTurns}`;

  el.phaseBadge.className = 'phase-badge';
  if (isRevealing) {
    el.phaseBadge.textContent = 'REVEAL';
    el.phaseBadge.classList.add('revealing');
  } else if (gameState.phase === 'FINISHED') {
    el.phaseBadge.textContent = 'FINISHED';
    el.phaseBadge.classList.add('finished');
  } else if (isLockedIn) {
    el.phaseBadge.textContent = opponentLocked ? 'RESOLVING' : 'LOCKED IN';
    el.phaseBadge.classList.add('locked');
  } else {
    el.phaseBadge.textContent = opponentLocked ? 'OPP READY' : 'PLANNING';
  }
}

function renderBoardAndControls() {
  if (!gameState) return;

  const opp = getOpponent(localPlayer);
  const board = gameState.cells;

  const preview = previewClassification(
    selectedCells,
    inBounds,
    (q, r) => Boolean(getCell(board, q, r)?.crater)
  );
  const validation =
    selectedCells.length === 5 ? validateMove(gameState, localPlayer, selectedCells) : null;

  const passivePreview =
    !isRevealing && preview.ready && preview.shapeClass
      ? getPassivePreview(gameState, localPlayer, selectedCells, preview.shapeClass)
      : { cells: [], summary: '' };

  const passiveMap = new Map();
  for (const p of passivePreview.cells) {
    passiveMap.set(hexKey(p.q, p.r), p.type);
  }

  const selSet = new Set(selectedCells.map((c) => hexKey(c.q, c.r)));

  // Opponent ghost from previous turn
  const ghostSet = new Set();
  if (!isRevealing && gameState.lastMove[opp]?.cells) {
    for (const c of gameState.lastMove[opp].cells) {
      ghostSet.add(hexKey(c.q, c.r));
    }
  }

  // Reveal overlays
  const revSetA = new Set();
  const revSetB = new Set();
  const revOverlap = new Set();
  const revPassive = new Map();
  if (isRevealing && revealEvents) {
    for (const c of revealEvents.moveA) revSetA.add(hexKey(c.q, c.r));
    for (const c of revealEvents.moveB) revSetB.add(hexKey(c.q, c.r));
    for (const c of revealEvents.overlap) revOverlap.add(hexKey(c.q, c.r));
    for (const p of [...revealEvents.passives.pierce.A, ...revealEvents.passives.pierce.B]) {
      revPassive.set(hexKey(p.q, p.r), '⚡');
    }
    for (const p of [...revealEvents.passives.envelop.A, ...revealEvents.passives.envelop.B]) {
      revPassive.set(hexKey(p.q, p.r), '◎');
    }
  }

  // Update all 61 SVG hexes
  for (let i = 0; i < board.length; i++) {
    const cell = board[i];
    const node = hexNodes[i];
    const k = hexKey(cell.q, cell.r);
    const cp = getControlPoint(cell.q, cell.r);
    const home = getHomeBaseOwner(cell.q, cell.r);

    const classes = ['hex-cell'];
    if (cell.crater) classes.push('crater');
    else if (cell.owner === 'A') classes.push('owner-A');
    else if (cell.owner === 'B') classes.push('owner-B');

    if (cell.fortified) classes.push('fortified');
    if (cell.isolatedTurns > 0) classes.push('isolated');
    if (ghostSet.has(k)) classes.push('ghost-opp');

    if (!isRevealing && selSet.has(k)) {
      classes.push(localPlayer === 'A' ? 'selected-A' : 'selected-B');
    }

    const pType = passiveMap.get(k);
    if (!isRevealing && pType) {
      if (pType === 'PIERCE') classes.push('preview-pierce');
      else if (pType === 'ENVELOP') classes.push('preview-envelop');
      else if (pType === 'FORTIFY') classes.push('preview-fortify');
    }

    if (isRevealing) {
      if (revOverlap.has(k)) classes.push('reveal-overlap');
      else if (revSetA.has(k)) classes.push('reveal-A');
      else if (revSetB.has(k)) classes.push('reveal-B');
      if (revPassive.has(k)) classes.push('reveal-passive');
    }

    node.g.setAttribute('class', classes.join(' '));

    // Top marker: Home Base Bastion or Fortified
    node.topTxt.textContent = '';
    node.topTxt.setAttribute('class', 'hex-text hex-top');
    if (home) {
      const cracked = gameState.config.homeBaseBastion && cell.owner === home && !cell.bastion;
      node.topTxt.textContent = cracked ? '⌂!' : '⌂';
      node.topTxt.setAttribute(
        'class',
        `hex-text hex-top ${cracked ? 'fill-cracked' : `fill-home-${home}`}`
      );
    } else if (cell.fortified) {
      node.topTxt.textContent = '⛨';
      node.topTxt.setAttribute('class', 'hex-text hex-top fill-fort');
    }

    // Center marker: Crater X, Control Point, or passive icon
    node.centerTxt.textContent = '';
    node.centerTxt.setAttribute('class', 'hex-text hex-center');
    if (cell.crater) {
      node.centerTxt.textContent = '✕';
      node.centerTxt.setAttribute('class', 'hex-text hex-center crater-x');
    } else if (cp) {
      node.centerTxt.textContent = cp.label;
      node.centerTxt.setAttribute('class', 'hex-text hex-center cp');
    } else if (isRevealing && revPassive.has(k)) {
      node.centerTxt.textContent = revPassive.get(k);
    } else if (!isRevealing && pType === 'PIERCE') {
      node.centerTxt.textContent = '⚡';
      node.centerTxt.setAttribute('class', 'hex-text hex-center pierce');
    } else if (!isRevealing && pType === 'ENVELOP') {
      node.centerTxt.textContent = '◎';
      node.centerTxt.setAttribute('class', 'hex-text hex-center envelop');
    }

    // Bottom marker: Isolated, Fortified on Home Base, or Passive badge on CP
    node.botTxt.textContent = '';
    node.botTxt.setAttribute('class', 'hex-text hex-bot');
    if (cell.isolatedTurns > 0) {
      node.botTxt.textContent = 'ISO';
      node.botTxt.setAttribute('class', 'hex-text hex-bot fill-iso');
    } else if (home && cell.fortified) {
      node.botTxt.textContent = '⛨';
      node.botTxt.setAttribute('class', 'hex-text hex-bot fill-fort');
    } else if (!isRevealing && pType && cp) {
      node.botTxt.textContent = pType === 'PIERCE' ? '⚡' : pType === 'ENVELOP' ? '◎' : '⛨';
      node.botTxt.setAttribute(
        'class',
        `hex-text hex-bot ${pType === 'PIERCE' ? 'fill-pierce' : pType === 'ENVELOP' ? 'fill-envelop' : 'fill-shield'}`
      );
    }

    // Tooltip
    const tags = [`(${cell.q}, ${cell.r})`];
    if (home) tags.push(`Base ${home}${cell.bastion ? ' · Bastion' : ''}`);
    if (cp) tags.push(`${cp.type} +${cp.vp} VP`);
    if (cell.fortified) tags.push('FORTIFIED');
    if (cell.isolatedTurns > 0) tags.push('ISOLATED 1/2');
    if (cell.crater) tags.push('CRATER');
    node.titleEl.textContent = tags.join(' · ');
  }

  // Update Classifier HUD & Action Controls
  el.cellCountBadge.textContent = `${selectedCells.length} / 5`;

  if (preview.ready && preview.shapeClass) {
    const meta = CLASS_META[preview.shapeClass];
    el.liveClassBadge.className = `live-class-badge cls-${preview.shapeClass.toLowerCase()}`;
    const letterStr = preview.shapeName ? ` · ${preview.shapeName}` : preview.confirmed ? ' (LOCKED)' : '?';
    el.liveClassBadge.textContent = `${meta.name} (${meta.ru})${letterStr}`;

    let triText = `Beats ${meta.beats} · Loses to ${meta.losesTo}`;
    if (!preview.confirmed && preview.possibleClasses.length > 1) {
      triText += ` | Can form: ${preview.possibleClasses.join('/')}`;
    }
    el.triangleHint.textContent = triText;
  } else {
    el.liveClassBadge.className = 'live-class-badge cls-none';
    el.liveClassBadge.textContent =
      selectedCells.length >= 3 && !preview.connected ? 'DISCONNECTED' : 'NO SHAPE';
    el.triangleHint.textContent = 'SPEAR > SHIELD > PINCER > SPEAR';
  }

  if (gameState.phase === 'FINISHED') {
    el.validityMsg.textContent = 'Match finished. Start a rematch or tweak Dev params.';
    el.validityMsg.className = 'validity-msg ok';
  } else if (isRevealing) {
    el.validityMsg.textContent = 'Resolving simultaneous turn...';
    el.validityMsg.className = 'validity-msg';
  } else if (isLockedIn) {
    el.validityMsg.textContent = 'Move locked in! Waiting for opponent...';
    el.validityMsg.className = 'validity-msg ok';
  } else if (selectedCells.length < 5) {
    if (selectedCells.length > 1 && !preview.connected) {
      el.validityMsg.textContent = 'Hexes must form a single connected silhouette.';
      el.validityMsg.className = 'validity-msg err';
    } else {
      el.validityMsg.textContent = `Paint ${5 - selectedCells.length} more hex${5 - selectedCells.length === 1 ? '' : 'es'} anchored to your territory.`;
      el.validityMsg.className = 'validity-msg';
    }
  } else if (validation && !validation.valid) {
    el.validityMsg.textContent = validation.message;
    el.validityMsg.className = 'validity-msg err';
  } else {
    el.validityMsg.textContent = 'Valid hex silhouette ready — press Lock In (Enter / Space).';
    el.validityMsg.className = 'validity-msg ok';
  }

  el.passivePreviewMsg.textContent = passivePreview.summary || '';

  const canLock = Boolean(canEditSelection() && validation && validation.valid);
  el.btnLockIn.disabled = !canLock;
  el.btnClear.disabled = !canEditSelection() || selectedCells.length === 0;
  el.btnRematch.hidden = gameState.phase !== 'FINISHED';
}

// --- Turn Timer Animation Loop ---
function stopTimerLoop() {
  if (timerRafId) cancelAnimationFrame(timerRafId);
  timerRafId = null;
}

function startTimerLoop(deadlineMs) {
  stopTimerLoop();
  turnDeadlineMs = deadlineMs;
  const totalMs = Math.max(3000, (gameState?.config?.turnTimerSec || 12) * 1000);

  const tick = () => {
    if (!gameState || gameState.phase === 'FINISHED' || isRevealing) {
      el.timerFill.style.width = '0%';
      el.timerText.textContent = isRevealing ? '1.5s' : '--';
      return;
    }
    const leftMs = Math.max(0, turnDeadlineMs - Date.now());
    const pct = Math.min(100, (leftMs / totalMs) * 100);
    el.timerFill.style.width = `${pct}%`;
    el.timerFill.classList.toggle('low', leftMs <= 3500);
    el.timerText.textContent = `${(leftMs / 1000).toFixed(1)}s`;
    if (leftMs > 0) timerRafId = requestAnimationFrame(tick);
  };
  timerRafId = requestAnimationFrame(tick);
}

// --- Turn Log (Dev Panel) ---
function appendTurnLog(events) {
  const empty = el.turnLog.querySelector('.log-empty');
  if (empty) empty.remove();

  const item = document.createElement('div');
  item.className = 'log-entry';

  const head = document.createElement('div');
  head.className = 'log-head';
  const clashStr =
    events.overlap.length === 0
      ? 'No Clash'
      : events.clashWinner === 'MIRROR'
        ? `Mirror (${events.overlap.length} ov, ${events.cratersCreated.length} crater)`
        : `${events.clashWinner} WON clash (${events.overlap.length} ov)`;
  head.textContent = `T${events.turn}: A ${events.classA}(${events.shapeNameA}) vs B ${events.classB}(${events.shapeNameB})`;

  const line2 = document.createElement('div');
  line2.className = 'log-meta';
  line2.textContent = `${clashStr} · VP +${events.vpGained.A}/+${events.vpGained.B} (Total ${events.vpTotal.A}:${events.vpTotal.B})`;

  const line3 = document.createElement('div');
  line3.className = 'log-meta';
  const parts = [];
  const pCount = events.passives.pierce.A.length + events.passives.pierce.B.length;
  const fCount = events.passives.fortify.A.length + events.passives.fortify.B.length;
  const eCount = events.passives.envelop.A.length + events.passives.envelop.B.length;
  const isoCount = events.supply.isolated.A.length + events.supply.isolated.B.length;
  const neuCount = events.supply.neutralized.A.length + events.supply.neutralized.B.length;
  const crkCount = (events.bastionCracked?.A.length || 0) + (events.bastionCracked?.B.length || 0);
  if (pCount) parts.push(`Pierce:${events.passives.pierce.A.length}/${events.passives.pierce.B.length}`);
  if (fCount) parts.push(`Fortify:${events.passives.fortify.A.length}/${events.passives.fortify.B.length}`);
  if (eCount) parts.push(`Envelop:${events.passives.envelop.A.length}/${events.passives.envelop.B.length}`);
  if (crkCount) parts.push(`BastionCrk:${events.bastionCracked.A.length}/${events.bastionCracked.B.length}`);
  if (isoCount || neuCount) parts.push(`CutOff:${isoCount}iso/${neuCount}neu`);
  if (events.autoCompleted.A || events.autoCompleted.B) parts.push('AutoFill');
  line3.textContent = parts.length ? parts.join(' | ') : 'Standard territorial exchange';

  item.append(head, line2, line3);
  if (events.winner) {
    const winLine = document.createElement('div');
    winLine.className = 'metric-good';
    winLine.textContent = `WINNER: ${events.winner} (${events.winReason})`;
    item.appendChild(winLine);
  }

  el.turnLog.prepend(item);
}

function clearTurnLog() {
  el.turnLog.replaceChildren();
  const empty = document.createElement('div');
  empty.className = 'log-empty';
  empty.textContent = 'No turns resolved yet.';
  el.turnLog.appendChild(empty);
}

function formatRevealSummary(events) {
  const clashPart =
    events.overlap.length === 0
      ? 'No overlap'
      : events.clashWinner === 'MIRROR'
        ? `MIRROR CLASH (${events.overlap.length} overlap · ${events.cratersCreated.length} crater${events.cratersCreated.length === 1 ? '' : 's'})`
        : `${events.clashWinner === 'A' ? 'BLUE (A)' : 'RED (B)'} WINS CLASH (${events.classA} vs ${events.classB})`;

  const extra = [];
  if (events.passives.pierce.A.length || events.passives.pierce.B.length) extra.push('⚡Pierce');
  if (events.passives.envelop.A.length || events.passives.envelop.B.length) extra.push('◎Envelop');
  if (events.passives.fortify.A.length || events.passives.fortify.B.length) extra.push('⛨Fortify');
  if ((events.bastionCracked?.A.length || 0) + (events.bastionCracked?.B.length || 0) > 0) extra.push('⌂Bastion Cracked');

  return `T${events.turn} REVEAL: A=${events.classA}(${events.shapeNameA}) vs B=${events.classB}(${events.shapeNameB}) · ${clashPart}${extra.length ? ' · ' + extra.join(' ') : ''} · VP +${events.vpGained.A}/+${events.vpGained.B}`;
}

function formatWinBanner(state) {
  if (state.winner === 'DRAW') return `MATCH DRAW (${state.winReason}) — VP ${state.vp.A}:${state.vp.B}`;
  const isYou = state.winner === localPlayer;
  const sideName = state.winner === 'A' ? 'Player A (Blue)' : 'Player B (Red)';
  return `${isYou ? 'VICTORY!' : 'DEFEAT'} · ${sideName} wins via ${state.winReason} (VP ${state.vp.A}:${state.vp.B})`;
}

// --- Status Banner Helper ---
function showStatusBanner(message, { isError = false, roomLinkCode = null } = {}) {
  el.statusBanner.hidden = false;
  el.statusBanner.classList.toggle('error', isError);
  el.statusBannerText.textContent = message;
  el.statusBannerActions.replaceChildren();

  if (roomLinkCode) {
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomLinkCode);

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'btn btn-xs btn-primary';
    openBtn.textContent = 'Open 2nd Tab';
    openBtn.onclick = () => window.open(url.toString(), '_blank');

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-xs';
    copyBtn.textContent = 'Copy Room URL';
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(url.toString());
        copyBtn.textContent = 'Copied!';
        setTimeout(() => (copyBtn.textContent = 'Copy Room URL'), 1200);
      } catch (_) {
        prompt('Copy room URL:', url.toString());
      }
    };

    el.statusBannerActions.append(openBtn, copyBtn);
  }
}

function hideStatusBanner() {
  el.statusBanner.hidden = true;
}

// --- Transport Lifecycle ---
function destroyCurrentTransport() {
  stopTimerLoop();
  if (revealTimeoutId) clearTimeout(revealTimeoutId);
  revealTimeoutId = null;
  if (transport) {
    transport.destroy();
    transport = null;
  }
}

function showGameView() {
  el.startScreen.hidden = true;
  el.gameStage.hidden = false;
  el.hudCenter.hidden = false;
  el.btnMenu.hidden = false;
}

function showStartScreen() {
  destroyCurrentTransport();
  gameState = null;
  selectedCells = [];
  isLockedIn = false;
  opponentLocked = false;
  isRevealing = false;
  revealEvents = null;
  hideStatusBanner();

  el.startScreen.hidden = false;
  el.gameStage.hidden = true;
  el.hudCenter.hidden = true;
  el.btnMenu.hidden = true;

  const url = new URL(window.location.href);
  if (url.searchParams.has('room')) {
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
  }
}

function attachTransport(newTransport) {
  destroyCurrentTransport();
  transport = newTransport;
  showGameView();
  clearTurnLog();

  transport.on('status', (info) => {
    const showRoomHelper = transport.mode === 'broadcast' && info.type === 'waiting' && info.roomCode;
    showStatusBanner(info.message, {
      isError: info.type === 'error' || info.type === 'disconnected',
      roomLinkCode: showRoomHelper ? info.roomCode : null,
    });
  });

  transport.on('ready', (payload) => {
    hideStatusBanner();
    gameState = payload.state;
    localPlayer = payload.localPlayer;
    opponentLabel = payload.opponentLabel;
    roomCode = payload.roomCode;
    selectedCells = [];
    isLockedIn = false;
    opponentLocked = false;
    isRevealing = false;
    revealEvents = null;
    clearTurnLog();

    el.revealStrip.className = 'reveal-strip';
    el.revealText.textContent = `Match started! You are Player ${localPlayer} (${localPlayer === 'A' ? 'Blue · Bottom' : 'Red · Top'}).`;

    if (roomCode) {
      showStatusBanner(`Room ${roomCode} · You are Player ${localPlayer} (${localPlayer === 'A' ? 'Blue' : 'Red'}) vs ${opponentLabel}`);
    }

    renderHUD();
    renderBoardAndControls();
  });

  transport.on('turn_start', ({ deadlineMs }) => {
    isLockedIn = false;
    opponentLocked = false;
    isRevealing = false;
    revealEvents = null;
    selectedCells = [];
    if (gameState && gameState.phase !== 'FINISHED') {
      el.revealStrip.className = 'reveal-strip';
      el.revealText.textContent = `Turn ${gameState.turn}: Paint 5 connected hexes anchored to your territory.`;
    }
    renderHUD();
    renderBoardAndControls();
    startTimerLoop(deadlineMs);
  });

  transport.on('player_locked', () => {
    isLockedIn = true;
    renderHUD();
    renderBoardAndControls();
  });

  transport.on('opponent_locked', () => {
    opponentLocked = true;
    renderHUD();
  });

  transport.on('turn_resolved', ({ nextState, events }) => {
    stopTimerLoop();
    gameState = nextState;
    selectedCells = [];
    isLockedIn = false;
    opponentLocked = false;
    isRevealing = true;
    revealEvents = events;

    appendTurnLog(events);

    el.revealStrip.className = 'reveal-strip active-reveal';
    el.revealText.textContent = formatRevealSummary(events);
    renderHUD();
    renderBoardAndControls();

    if (revealTimeoutId) clearTimeout(revealTimeoutId);
    revealTimeoutId = setTimeout(() => {
      isRevealing = false;
      revealEvents = null;
      if (gameState && gameState.phase === 'FINISHED') {
        el.revealStrip.className = 'reveal-strip win-banner';
        el.revealText.textContent = formatWinBanner(gameState);
      }
      renderHUD();
      renderBoardAndControls();
    }, REVEAL_DURATION_MS);
  });

  transport.start();
}

// --- Balance Simulator UI ---
function renderSimMetrics(m, matchupLabel) {
  el.simOutput.replaceChildren();

  const skewClass = m.skew <= 5 ? 'metric-good' : m.skew <= 8 ? 'metric-warn' : 'metric-bad';
  const lenClass = m.avgTurns >= 6 && m.avgTurns <= 9 ? 'metric-good' : 'metric-warn';

  const summaryTable = document.createElement('table');
  summaryTable.className = 'metrics-table';

  const addRow = (parent, cells, isHeader = false) => {
    const tr = document.createElement('tr');
    for (const c of cells) {
      const cell = document.createElement(isHeader ? 'th' : 'td');
      if (typeof c === 'object' && c !== null) {
        cell.textContent = c.text;
        if (c.cls) cell.className = c.cls;
      } else {
        cell.textContent = String(c);
      }
      tr.appendChild(cell);
    }
    parent.appendChild(tr);
  };

  addRow(summaryTable, [`${matchupLabel} (${m.matches} sims · ${m.elapsedMs}ms)`, 'Value'], true);
  addRow(summaryTable, ['Winrate A vs B', `A ${m.winRateA.toFixed(1)}% / B ${m.winRateB.toFixed(1)}% (D ${m.drawRate.toFixed(1)}%)`]);
  addRow(summaryTable, ['First/Side Skew (<5%)', { text: `${m.skew.toFixed(1)}%`, cls: skewClass }]);
  addRow(summaryTable, ['Avg Match Length (6-9)', { text: `${m.avgTurns.toFixed(2)} turns`, cls: lenClass }]);
  addRow(summaryTable, ['VP vs Base Breach', `VP ${m.victoryBreakdown.vpPct.toFixed(1)}% / Breach ${m.victoryBreakdown.breachPct.toFixed(1)}%`]);

  const clsTable = document.createElement('table');
  clsTable.className = 'metrics-table';
  addRow(clsTable, ['Class', 'Usage (25-40%)', 'Winrate (45-55%)'], true);
  for (const cls of ['SPEAR', 'SHIELD', 'PINCER']) {
    const c = m.classes[cls];
    const uCls = c.usagePct >= 25 && c.usagePct <= 40 ? 'metric-good' : 'metric-warn';
    const wCls = c.winRatePct >= 45 && c.winRatePct <= 55 ? 'metric-good' : 'metric-warn';
    addRow(clsTable, [
      cls,
      { text: `${c.usagePct.toFixed(1)}%`, cls: uCls },
      { text: `${c.winRatePct.toFixed(1)}%`, cls: wCls },
    ]);
  }

  const passNote = document.createElement('div');
  passNote.className = 'log-meta';
  const p = m.avgPassivesPerMatch;
  passNote.textContent = `Avg/match: Pierce ${p.pierce.toFixed(1)} · FortifyT ${p.fortify.toFixed(1)} · Envelop ${p.envelop.toFixed(1)} · CutOff ${p.neutralized.toFixed(1)} · Craters ${p.craters.toFixed(1)}`;

  el.simOutput.append(summaryTable, clsTable, passNote);
}

async function handleRunSimulator() {
  if (simRunning) return;
  simRunning = true;
  el.btnRunSim.disabled = true;
  el.simProgress.hidden = false;
  el.simProgress.textContent = 'Running 0 / 200 hex matches...';

  const [botA, botB] = el.simMatchup.value.split(':');
  const matchupLabel = el.simMatchup.options[el.simMatchup.selectedIndex].text;
  const cfg = readDevConfig();

  try {
    const metrics = await runSimulationsAsync({
      count: 200,
      botA,
      botB,
      config: cfg,
      chunkSize: 8,
      onProgress: (done, total) => {
        el.simProgress.textContent = `Running ${done} / ${total} hex matches...`;
      },
    });
    renderSimMetrics(metrics, matchupLabel);
  } finally {
    simRunning = false;
    el.btnRunSim.disabled = false;
    el.simProgress.hidden = true;
  }
}

// --- Event Listeners ---
function bindEvents() {
  document.querySelectorAll('[data-bot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedBotLevel = btn.dataset.bot;
      document.querySelectorAll('[data-bot]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  document.querySelectorAll('[data-net]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedNetMode = btn.dataset.net;
      document.querySelectorAll('[data-net]').forEach((b) => b.classList.toggle('active', b === btn));
      el.btnQuickMatch.hidden = selectedNetMode !== 'ws';
      el.netModeHint.textContent =
        selectedNetMode === 'broadcast'
          ? 'Zero-server BroadcastChannel test via ?room=CODE'
          : 'Authoritative Node.js server (run `node server.js`)';
    });
  });

  el.btnPlayAi.addEventListener('click', () => {
    attachTransport(new SoloAITransport({ botLevel: selectedBotLevel, config: readDevConfig() }));
  });

  el.btnRoomJoin.addEventListener('click', () => {
    const entered = el.inputRoomCode.value.trim().toUpperCase();
    const cfg = readDevConfig();
    if (selectedNetMode === 'broadcast') {
      const code = entered || generateRoomCode();
      el.inputRoomCode.value = code;
      const url = new URL(window.location.href);
      url.searchParams.set('room', code);
      window.history.replaceState({}, '', url.toString());
      attachTransport(new BroadcastChannelTransport({ roomCode: code, config: cfg }));
    } else {
      const action = entered ? 'JOIN_ROOM' : 'CREATE_ROOM';
      attachTransport(new WebSocketTransport({ action, roomCode: entered, config: cfg }));
    }
  });

  el.btnQuickMatch.addEventListener('click', () => {
    attachTransport(new WebSocketTransport({ action: 'QUICK_MATCH', config: readDevConfig() }));
  });

  el.btnOpenSim.addEventListener('click', () => {
    el.devPanel.hidden = false;
    el.btnToggleDev.setAttribute('aria-expanded', 'true');
    el.simSection.open = true;
    el.simSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    handleRunSimulator();
  });

  el.btnMenu.addEventListener('click', showStartScreen);
  const toggleDev = () => {
    el.devPanel.hidden = !el.devPanel.hidden;
    el.btnToggleDev.setAttribute('aria-expanded', String(!el.devPanel.hidden));
  };
  el.btnToggleDev.addEventListener('click', toggleDev);
  el.btnCloseDev.addEventListener('click', toggleDev);

  el.btnClear.addEventListener('click', clearSelection);
  el.btnLockIn.addEventListener('click', lockInMove);
  el.btnRematch.addEventListener('click', () => transport?.requestRematch(readDevConfig()));

  el.btnApplyRestart.addEventListener('click', () => {
    if (transport) transport.requestRematch(readDevConfig());
    else attachTransport(new SoloAITransport({ botLevel: selectedBotLevel, config: readDevConfig() }));
  });
  el.btnRunSim.addEventListener('click', handleRunSimulator);

  window.addEventListener('keydown', (ev) => {
    if (ev.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ev.target.tagName)) return;
    if (ev.key === 'Escape') {
      clearSelection();
    } else if (ev.key === 'Enter' || ev.key === ' ') {
      if (canEditSelection() && selectedCells.length === 5) {
        ev.preventDefault();
        lockInMove();
      }
    }
  });
}

// --- Boot ---
initHexBoardSVG();
bindEvents();

const initialParams = new URLSearchParams(window.location.search);
const autoRoom = initialParams.get('room');
if (autoRoom) {
  const code = autoRoom.trim().toUpperCase();
  el.inputRoomCode.value = code;
  attachTransport(new BroadcastChannelTransport({ roomCode: code, config: readDevConfig() }));
}
