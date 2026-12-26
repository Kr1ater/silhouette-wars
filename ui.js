/**
 * ui.js — SVG hexagonal board UI controller for Silhouette Wars.
 * Strictly separated from pure game logic (engine.js / classifier.js / bot.js / simulator.js / transport.js).
 */

import { CLASS_META, hexKey, previewClassification } from './classifier.js';
import {
  BOARD_HEXES,
  DEFAULT_CONFIG,
  inBounds,
  getCell,
  GENERALS,
  MAPS,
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

import { bindModes, changeMode, options, lessons, endBattle, specialEvents, provinces } from './modes.js';
const byId = (id) => document.getElementById(id);
let stage = null;
let armed = false;
const SVG_NS = 'http://www.w3.org/2000/svg';
const HEX_SIZE = 32; // center-to-vertex spacing for pointy-top hexes
const SQRT3 = Math.sqrt(3);

// --- DOM References ---
const el = {
  startScreen: document.getElementById('start-screen'),
  gameStage: document.getElementById('game-stage'),
  hudCenter: document.getElementById('hud-center'),
  btnMenu: document.getElementById('btn-menu'),
  devPanel: document.getElementById('dev-panel'),

  rules: document.getElementById('rules'),
  // Menu
  btnPlayAi: document.getElementById('btn-play-ai'),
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
let lastSummary = '';

let isPointerDown = false;
let pointerPaintMode = 'add';

// SVG Hex Node Cache indexed by hex idx (0..60)
const hexNodes = [];

function readDevConfig() {
  return {
    ...options(),
    turnTimerSec: Math.max(
      3,
      Math.min(60, Math.round(Number(el.paramTimer.value)) || DEFAULT_CONFIG.turnTimerSec),
    ),
    vpToWin: Math.max(4, Math.min(30, Math.round(Number(el.paramVp.value)) || DEFAULT_CONFIG.vpToWin)),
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

// --- Build 91-Hex SVG Board Once ---
function initHexBoardSVG() {
  el.hexBoard.replaceChildren();
  hexNodes.length = 0;

  const outerPts = pointyHexPoints(HEX_SIZE - 1.8);
  const innerPts = pointyHexPoints(HEX_SIZE - 6);
  const gradients = createSvgEl('defs');
  for (const [id, top, bottom] of [
    ['neutral', '#fff6db', '#ebd8b7'],
    ['gold', '#ffe8a3', '#dca653'],
    ['blue', '#437591', '#193b58'],
    ['red', '#ce5234', '#892519'],
  ]) {
    const gradient = createSvgEl('linearGradient', { id, x2: '0%', y2: '100%' });
    gradient.append(
      createSvgEl('stop', { offset: 0, 'stop-color': top }),
      createSvgEl('stop', { offset: 1, 'stop-color': bottom }),
    );
    gradients.append(gradient);
  }
  el.hexBoard.append(gradients);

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

    const marker = createSvgEl('use', { x: -12, y: -12, width: 24, height: 24 });
    const depth = createSvgEl('polygon', { class: 'depth', points: outerPts, transform: 'translate(0 2.4)' });
    g.append(titleEl, depth, poly, inner, marker, topTxt, centerTxt, botTxt);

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
    hexNodes.push({ g, marker, topTxt, centerTxt, botTxt, titleEl, q: h.q, r: h.r });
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
  if (transport.lesson && !lessons[gameState.turn - 1].cells.some(([x, y]) => q === x && r === y)) {
    el.validityMsg.textContent = 'Для обучения выберите подсвеченные клетки.';
    return;
  }
  if (cell.blocked) {
    el.validityMsg.textContent =
      cell.terrain === 'mountain' ? 'Горы непроходимы. Обойдите их.' : 'Чтобы перейти реку, найдите мост.';
    el.validityMsg.className = 'validity-msg err';
    return;
  }
  if (cell.crater) {
    el.validityMsg.textContent = 'Кратер закрыт до следующего хода.';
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
  transport.submitMove(selectedCells, false, armed);
}

// --- Rendering ---
function renderHUD() {
  if (!gameState) return;
  const cfg = gameState.config;
  const tilesA = countOwnedTiles(gameState.cells, 'A');
  const tilesB = countOwnedTiles(gameState.cells, 'B');

  const last = gameState.history.at(-1);
  for (const side of ['A', 'B']) {
    const score = el['score' + side];
    const tiles = side === 'A' ? tilesA : tilesB;
    el['label' + side].textContent = localPlayer === side ? 'Вы' : opponentLabel;
    el['vp' + side].textContent = `${gameState.vp[side]} / ${cfg.vpToWin}`;
    el['tiles' + side].textContent =
      cfg.fog && side !== localPlayer && !gameState.winner ? 'Под туманом' : `Клетки · ${tiles}`;
    score.style.setProperty('--points', Math.min(100, (gameState.vp[side] * 100) / cfg.vpToWin) + '%');
    score.title = cfg.generals ? GENERALS[cfg['general' + side]].name : '';
    const gain = document.getElementById('gain-' + side.toLowerCase());
    gain.textContent = last ? `${CLASS_META[last['class' + side]].ru}  +${last.vpGained[side]}` : '';
  }
  const turn = revealEvents?.turn ?? gameState.turn;
  el.turnLabel.textContent = turn > cfg.maxTurns ? 'Доп. ход' : `Ход ${turn} / ${cfg.maxTurns}`;
  if (isRevealing || gameState.phase === 'FINISHED') {
    el.timerFill.style.width = '0%';
    el.timerText.textContent = '—';
  }
  el.phaseBadge.className = 'phase-badge';
  if (isRevealing) {
    el.phaseBadge.textContent = 'Итог хода';
    el.phaseBadge.classList.add('revealing');
  } else if (gameState.phase === 'FINISHED') {
    el.phaseBadge.textContent = 'Бой окончен';
    el.phaseBadge.classList.add('finished');
  } else if (isLockedIn) {
    el.phaseBadge.textContent = opponentLocked ? 'Итог хода' : 'Ожидание';
    el.phaseBadge.classList.add('locked');
  } else {
    el.phaseBadge.textContent = opponentLocked ? 'Враг готов' : 'Выбор фигуры';
  }
}

function renderBoardAndControls() {
  if (!gameState) return;

  const opp = getOpponent(localPlayer);
  const board = gameState.cells;

  const preview = previewClassification(selectedCells, inBounds, (q, r) =>
    Boolean(getCell(board, q, r)?.crater || getCell(board, q, r)?.blocked),
  );
  const validation = selectedCells.length === 5 ? validateMove(gameState, localPlayer, selectedCells) : null;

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

  // Update all 91 SVG hexes
  for (let i = 0; i < board.length; i++) {
    const cell = board[i];
    const node = hexNodes[i];
    const k = hexKey(cell.q, cell.r);
    const cp = cell.point;
    const home = getHomeBaseOwner(cell.q, cell.r);

    const classes = ['hex-cell'];
    if (cell.terrain) classes.push(cell.terrain);
    if (cell.hidden) classes.push('fogged');
    if (cp) classes.push('objective');
    if (
      transport.lesson &&
      canEditSelection() &&
      !selSet.has(k) &&
      lessons[gameState.turn - 1].cells.some(([q, r]) => q === cell.q && r === cell.r)
    )
      classes.push('target');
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

    const cracked = home && gameState.config.homeBaseBastion && cell.owner === home && !cell.bastion;
    const icon = cp ? cp.type.toLowerCase() : home ? 'keep' : cell.terrain || (cell.fortified ? 'armor' : null);
    if (icon && !cell.crater) node.marker.setAttribute('href', '#' + icon);
    else node.marker.removeAttribute('href');
    node.marker.setAttribute('y', cp ? -19 : -12);
    node.topTxt.textContent = cracked ? '!' : '';
    node.centerTxt.textContent = cell.crater ? '×' : !icon && !pType ? '·' : '';
    node.botTxt.textContent = cp && !cell.crater ? '+' + cp.vp : '';
    if (cell.isolatedTurns) node.topTxt.textContent = '!';
    if (cell.hidden && !icon) node.centerTxt.textContent = '?';
    if (!cell.crater && !cp && !home && !cell.fortified) {
      if (pType === 'PIERCE') node.centerTxt.textContent = '↟';
      if (pType === 'ENVELOP') node.centerTxt.textContent = '◎';
    }

    const tags = [`(${cell.q}, ${cell.r})`];
    if (cell.terrain) tags.push({ mountain: 'Горы', river: 'Река', bridge: 'Мост' }[cell.terrain]);
    if (cell.hidden) tags.push('Туман войны');
    if (cell.owner) tags.push(cell.owner === localPlayer ? 'Ваша клетка' : 'Клетка противника');
    if (home) tags.push(`База ${home}${cell.bastion ? ' · Бастион' : cracked ? ' · Защита снята' : ''}`);
    if (cp) tags.push(`${cp.type === 'CROWN' ? 'Корона' : 'Маяк'} +${cp.vp}`);
    if (cell.fortified) tags.push('Укрепление');
    if (cell.isolatedTurns > 0) tags.push('Изоляция 1/2');
    if (cell.crater) tags.push('Кратер');
    node.titleEl.textContent = tags.join(' · ');
    node.g.setAttribute('aria-label', node.titleEl.textContent);
  }

  const count = selectedCells.length;
  const finished = gameState.phase === 'FINISHED';
  const meta = CLASS_META[preview.shapeClass];
  el.cellCountBadge.textContent = `${count} / 5`;
  el.liveClassBadge.textContent = meta
    ? meta.ru + (preview.confirmed ? '' : '?')
    : count > 1 && !preview.connected
      ? 'Разрыв'
      : 'Ваша фигура';
  el.triangleHint.textContent = meta
    ? `Сильнее, чем ${CLASS_META[meta.beats].ru.toLowerCase()} · Угроза — ${CLASS_META[meta.losesTo].ru.toLowerCase()}`
    : 'Копьё → Щит → Клещи → Копьё';
  el.validityMsg.className = 'validity-msg';
  if (finished) {
    el.validityMsg.textContent = 'Бой окончен';
  } else if (isRevealing) {
    el.validityMsg.textContent = 'Фигуры раскрыты';
  } else if (isLockedIn) {
    el.validityMsg.textContent = 'Ход принят. Ждём соперника…';
  } else if (count > 1 && !preview.connected) {
    el.validityMsg.textContent = 'Соедините все клетки в одну фигуру.';
    el.validityMsg.classList.add('err');
  } else if (count < 5) {
    el.validityMsg.textContent = count
      ? `Осталось выбрать клеток — ${5 - count}`
      : 'Выберите 5 связанных клеток рядом со своей территорией.';
  } else if (!validation.valid) {
    el.validityMsg.textContent = 'Коснитесь своей территории хотя бы одной клеткой.';
    el.validityMsg.classList.add('err');
  } else {
    el.validityMsg.textContent = 'Фигура готова. Подтвердите ход.';
    el.validityMsg.classList.add('ok');
  }

  el.passivePreviewMsg.textContent = '';
  if (passivePreview.summary && preview.confirmed && !isLockedIn && !validation?.reason) {
    const targets = passivePreview.cells.length;
    const hits = selectedCells.filter((c) => getCell(board, c.q, c.r).owner === opp).length;
    el.passivePreviewMsg.textContent = {
      SPEAR: targets
        ? hits >= 2
          ? 'Возможен прорыв у острия'
          : 'Прорыв при победе в столкновении'
        : 'У острия нет цели для прорыва',
      PINCER: targets ? `Охват · дополнительных клеток — ${targets}` : 'Для охвата окружите клетку с 4 сторон',
      SHIELD: 'Укрепление на следующий ход',
    }[preview.shapeClass];
  }

  el.btnLockIn.hidden = el.btnClear.hidden = finished;
  el.gameStage.classList.toggle('finished', finished);
  const canLock = Boolean(canEditSelection() && validation && validation.valid);
  el.btnLockIn.disabled = !canLock;
  el.btnClear.disabled = !canEditSelection() || selectedCells.length === 0;
  el.btnRematch.hidden = !finished;
  el.btnRematch.textContent = stage !== null || transport.lesson ? 'Повторить' : 'Ещё бой';
  byId('next-stage').hidden = !(
    finished &&
    stage !== null &&
    gameState.winner === localPlayer &&
    stage < provinces.length - 1
  );
  document.querySelector('.actions [data-review]').hidden = !finished || !!transport.lesson;
  const cfg = gameState.config;
  const chain = gameState.chain[localPlayer];
  const skill = GENERALS[cfg['general' + localPlayer]];
  const spent = gameState.spent[localPlayer];
  byId('tactical-bar').hidden = finished || (!cfg.combos && !cfg.generals);
  byId('chain').hidden = !cfg.combos;
  byId('chain').textContent =
    chain.length === 2
      ? '+2 за ' +
        { SPEAR: 'копьё', SHIELD: 'щит', PINCER: 'клещи' }[Object.keys(CLASS_META).find((k) => !chain.includes(k))]
      : chain.length
        ? 'Серия 1/3 · ' + CLASS_META[chain[0]].ru
        : 'Серия 0/3 · +2 очка';
  byId('skill').hidden = !cfg.generals;
  byId('skill').disabled = spent || !canEditSelection();
  byId('skill').setAttribute('aria-pressed', String(armed && !spent));
  byId('skill').textContent = (spent ? '✓ ' : armed ? 'Отменить · ' : skill.name + ' · ') + skill.skill;
  byId('skill').title = skill.detail;
  if (armed && canEditSelection()) {
    el.passivePreviewMsg.textContent = {
      akira: 'Игнорирует броню и бастионы',
      tomoe: 'Укрепляет фигуру и чинит базу',
      ren: '+1 за каждую занятую точку',
    }[cfg['general' + localPlayer]];
  }
  if (transport.lesson && canEditSelection() && count < 5)
    el.validityMsg.textContent = 'Выберите отмеченные клетки и подтвердите ход.';
}

// --- Turn Timer Animation Loop ---
function stopTimerLoop() {
  if (timerRafId) cancelAnimationFrame(timerRafId);
  timerRafId = null;
}

function startTimerLoop(deadlineMs) {
  stopTimerLoop();
  if (deadlineMs === null) {
    el.timerFill.style.width = '100%';
    el.timerFill.classList.remove('low');
    el.timerText.textContent = '∞';
    return;
  }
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
    el.timerText.textContent = `${(leftMs / 1000).toFixed(1)} с`;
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
  head.textContent = `Ход ${events.turn} · ${formatRevealSummary(events)}`;
  const line = document.createElement('div');
  line.className = 'log-meta';
  const parts = [`Счёт ${events.vpTotal.A} : ${events.vpTotal.B}`];
  for (const [name, data] of [
    ['Прорыв', events.passives.pierce],
    ['Укрепление', events.passives.fortify],
    ['Охват', events.passives.envelop],
    ['Пробой базы', events.bastionCracked],
    ['Изоляция', events.supply.isolated],
    ['Потеря клеток', events.supply.neutralized],
  ]) {
    if (data.A.length || data.B.length) parts.push(`${name} ${data.A.length}/${data.B.length}`);
  }
  if (specialEvents(events)) parts.push(specialEvents(events));
  if (events.autoCompleted.A || events.autoCompleted.B) parts.push('Автоход');
  line.textContent = parts.join(' · ');
  item.append(head, line);
  el.turnLog.prepend(item);
}

function clearTurnLog() {
  el.turnLog.replaceChildren();
  const empty = document.createElement('div');
  empty.className = 'log-empty';
  empty.textContent = 'Пока нет завершённых ходов.';
  el.turnLog.appendChild(empty);
}

function formatRevealSummary(events) {
  const clash = !events.overlap.length
    ? 'Без столкновения'
    : events.clashWinner === 'MIRROR'
      ? `Равные классы · кратеров ${events.cratersCreated.length}`
      : events.clashWinner === localPlayer
        ? 'Вы выиграли столкновение'
        : 'Столкновение за соперником';
  return `${CLASS_META[events.classA].ru} +${events.vpGained.A} · ${clash} · ${CLASS_META[events.classB].ru} +${events.vpGained.B}`;
}

function formatWinBanner(state) {
  const title = state.winner === 'DRAW' ? 'Ничья' : state.winner === localPlayer ? 'Победа!' : 'Поражение';
  const reason = {
    BASE_BREACH: 'Захват базы',
    VP_TARGET: 'Цель по очкам',
    TURN_LIMIT_VP: 'По очкам',
    TURN_LIMIT_TILES: 'По территории',
    SUDDEN_DEATH_VP: 'Доп. ход по очкам',
    SUDDEN_DEATH_TILES: 'Доп. ход по территории',
    DRAW: 'Равные силы',
  }[state.winReason];
  return `${title}  ·  ${state.vp.A} : ${state.vp.B}  ·  ${reason}`;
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
    openBtn.textContent = 'Открыть вторую вкладку';
    openBtn.onclick = () => window.open(url.toString(), '_blank');

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-xs';
    copyBtn.textContent = 'Скопировать ссылку';
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(url.toString());
        copyBtn.textContent = 'Скопировано';
        setTimeout(() => (copyBtn.textContent = 'Скопировать ссылку'), 1200);
      } catch (_) {
        prompt('Ссылка на комнату', url.toString());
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
  el.hudCenter.hidden = true;
  el.gameStage.classList.add('waiting');
  el.btnMenu.hidden = false;
}

function showStartScreen() {
  destroyCurrentTransport();
  stage = null;
  gameState = null;
  selectedCells = [];
  isLockedIn = false;
  opponentLocked = false;
  isRevealing = false;
  revealEvents = null;
  hideStatusBanner();

  el.startScreen.hidden = false;
  el.btnApplyRestart.textContent = 'Готово';
  el.gameStage.hidden = true;
  el.hudCenter.hidden = true;
  el.btnMenu.hidden = true;

  const url = new URL(window.location.href);
  if (url.searchParams.has('room')) {
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
  }
}

function attachTransport(newTransport, province = null) {
  stage = province;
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
    el.gameStage.classList.remove('waiting');
    el.hudCenter.hidden = false;
    el.btnApplyRestart.textContent = 'Применить и начать бой заново';
    clearTimeout(revealTimeoutId);
    gameState = payload.state;
    armed = false;
    lastSummary = '';
    el.gameStage.classList.toggle(
      'practice',
      !!transport.lesson || (transport.mode === 'solo' && !!gameState.config.untimed),
    );
    localPlayer = payload.localPlayer;
    opponentLabel =
      transport.mode === 'solo'
        ? { easy: 'Новичок', tactical: 'Тактик', predictor: 'Стратег' }[transport.botLevel]
        : 'Соперник';
    if (transport.lesson) opponentLabel = 'Наставник';
    if (stage !== null) opponentLabel = GENERALS[gameState.config.generalB].name;
    roomCode = payload.roomCode;
    selectedCells = [];
    isLockedIn = false;
    opponentLocked = false;
    isRevealing = false;
    revealEvents = null;
    clearTurnLog();

    el.revealStrip.className = 'reveal-strip';
    el.revealText.textContent = '';
    if (roomCode) showStatusBanner(`Комната ${roomCode} · ${MAPS[gameState.config.map].name}`);
    if (stage !== null) showStatusBanner(`Провинция ${stage + 1} · ${provinces[stage].name}`);

    renderHUD();
    renderBoardAndControls();
  });

  transport.on('turn_start', ({ deadlineMs }) => {
    armed = false;
    isLockedIn = false;
    opponentLocked = false;
    isRevealing = false;
    revealEvents = null;
    selectedCells = [];
    if (gameState && gameState.phase !== 'FINISHED') {
      el.revealStrip.className = 'reveal-strip';
      el.revealText.textContent = transport.lesson
        ? lessons[gameState.turn - 1].text
        : gameState.turn === 1
          ? `Ваша база ${localPlayer === 'A' ? 'снизу' : 'сверху'} · Маяк +1 · Корона +2`
          : lastSummary;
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
    armed = false;
    if (nextState.winner) endBattle(nextState, localPlayer, stage, transport.lesson);
    lastSummary = [formatRevealSummary(events), specialEvents(events)].filter(Boolean).join(' · ');
    el.revealText.textContent = lastSummary;
    renderHUD();
    renderBoardAndControls();

    if (revealTimeoutId) clearTimeout(revealTimeoutId);
    revealTimeoutId = setTimeout(() => {
      isRevealing = false;
      revealEvents = null;
      if (gameState && gameState.phase === 'FINISHED') {
        el.revealStrip.className = 'reveal-strip win-banner';
        el.revealText.textContent = transport.lesson
          ? 'Обучение пройдено · Три фигуры дали +2 очка!'
          : stage === provinces.length - 1 && gameState.winner === localPlayer
            ? 'Все пять провинций завоёваны!'
            : formatWinBanner(gameState);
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

  addRow(summaryTable, [`${matchupLabel} (${m.matches} боёв · ${m.elapsedMs} мс)`, 'Итог'], true);
  addRow(summaryTable, [
    'Победы A / B',
    `A ${m.winRateA.toFixed(1)}% / B ${m.winRateB.toFixed(1)}% (= ${m.drawRate.toFixed(1)}%)`,
  ]);
  addRow(summaryTable, ['Разница побед (<5%)', { text: `${m.skew.toFixed(1)}%`, cls: skewClass }]);
  addRow(summaryTable, ['Средняя длина', { text: `${m.avgTurns.toFixed(2)} хода`, cls: lenClass }]);
  addRow(summaryTable, [
    'Очки / база',
    `${m.victoryBreakdown.vpPct.toFixed(1)}% / ${m.victoryBreakdown.breachPct.toFixed(1)}%`,
  ]);

  const clsTable = document.createElement('table');
  clsTable.className = 'metrics-table';
  addRow(clsTable, ['Фигура', 'Частота', 'Победы'], true);
  for (const cls of ['SPEAR', 'SHIELD', 'PINCER']) {
    const c = m.classes[cls];
    const uCls = c.usagePct >= 25 && c.usagePct <= 40 ? 'metric-good' : 'metric-warn';
    const wCls = c.winRatePct >= 45 && c.winRatePct <= 55 ? 'metric-good' : 'metric-warn';
    addRow(clsTable, [
      CLASS_META[cls].ru,
      { text: `${c.usagePct.toFixed(1)}%`, cls: uCls },
      { text: `${c.winRatePct.toFixed(1)}%`, cls: wCls },
    ]);
  }

  const passNote = document.createElement('div');
  passNote.className = 'log-meta';
  const p = m.avgPassivesPerMatch;
  passNote.textContent = `За бой · Прорыв ${p.pierce.toFixed(1)} · Укрепление ${p.fortify.toFixed(1)} · Охват ${p.envelop.toFixed(1)} · Изоляция ${p.neutralized.toFixed(1)} · Кратеры ${p.craters.toFixed(1)}`;

  el.simOutput.append(summaryTable, clsTable, passNote);
}

async function handleRunSimulator() {
  if (simRunning) return;
  simRunning = true;
  el.btnRunSim.disabled = true;
  el.simProgress.hidden = false;
  el.simProgress.textContent = 'Сыграно 0 / 200 боёв…';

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
        el.simProgress.textContent = `Сыграно ${done} / ${total} боёв…`;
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
function drawExamples() {
  const layouts = {
    SPEAR: [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
    ],
    SHIELD: [
      [1, 0],
      [2, 0],
      [0, 1],
      [1, 1],
      [2, 1],
    ],
    PINCER: [
      [0, 0],
      [0, 1],
      [1, 1],
      [2, 0],
      [2, -1],
    ],
  };
  for (const row of document.querySelectorAll('[data-shape]')) {
    const svg = createSvgEl('svg', { viewBox: '-48 -30 96 60', 'aria-hidden': true });
    const points = layouts[row.dataset.shape].map(([q, r]) => hexToPixel(q, r, 10));
    const middle = (axis) => {
      const values = points.map((p) => p[axis]);
      return (Math.min(...values) + Math.max(...values)) / 2;
    };
    for (const { x, y } of points) {
      svg.append(
        createSvgEl('polygon', {
          points: pointyHexPoints(9.3),
          transform: `translate(${x - middle('x')},${y - middle('y')})`,
        }),
      );
    }
    row.prepend(svg);
  }
}

function bindChoice(attribute, onChange) {
  const buttons = document.querySelectorAll(`[data-${attribute}]`);
  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      for (const option of buttons) option.setAttribute('aria-pressed', String(option === btn));
      onChange(btn.dataset[attribute]);
    });
  }
}

function bindEvents() {
  drawExamples();
  bindModes((config, province) => attachTransport(new SoloAITransport(config), province));
  byId('skill').onclick = () => {
    if (!canEditSelection()) return;
    armed = !armed;
    renderBoardAndControls();
  };
  bindChoice('mode', (mode) => {
    changeMode(mode);
    document.getElementById('solo-options').hidden = mode !== 'solo';
    document.getElementById('duo-options').hidden = mode !== 'duo';
  });
  bindChoice('bot', (level) => {
    selectedBotLevel = level;
  });
  bindChoice('net', (mode) => {
    selectedNetMode = mode;
    el.btnQuickMatch.hidden = mode !== 'ws';
    el.netModeHint.textContent =
      mode === 'broadcast'
        ? 'Игра в двух вкладках одного браузера.'
        : 'Введите код или создайте комнату на сервере.';
  });
  el.inputRoomCode.addEventListener('input', () => {
    el.btnRoomJoin.textContent = el.inputRoomCode.value.trim() ? 'Войти в комнату' : 'Создать комнату';
  });
  el.inputRoomCode.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') el.btnRoomJoin.click();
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
      el.inputRoomCode.dispatchEvent(new Event('input'));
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

  el.btnMenu.addEventListener('click', showStartScreen);
  for (const button of document.querySelectorAll('[data-help]')) {
    button.addEventListener('click', () => {
      document.getElementById('goal').textContent = gameState?.config.vpToWin ?? readDevConfig().vpToWin;
      byId('lesson').hidden = !!gameState;
      const cfg = gameState?.config || readDevConfig();
      byId('current-general').textContent = cfg.generals
        ? ['A', 'B']
            .map((side) => {
              const g = GENERALS[cfg['general' + side]];
              return (side === 'A' ? 'Синие' : 'Красные') + ' · ' + g.name + '. ' + g.detail;
            })
            .join(' ')
        : 'Генералы отключены.';
      el.rules.showModal();
    });
  }
  for (const button of document.querySelectorAll('[data-settings]')) {
    button.addEventListener('click', () => {
      document.getElementById('log-section').hidden = !gameState;
      el.simSection.hidden = Boolean(gameState && gameState.phase !== 'FINISHED');
      el.devPanel.querySelector('details').hidden =
        !!gameState && (stage !== null || !!transport.lesson || localPlayer === 'B');
      if (el.devPanel.querySelector('details').hidden) byId('log-section').open = true;
      el.devPanel.showModal();
    });
  }
  for (const button of document.querySelectorAll('[data-close]')) {
    button.addEventListener('click', () => button.closest('dialog').close());
  }
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('click', (ev) => {
      if (ev.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (ev.clientX < rect.left || ev.clientX > rect.right || ev.clientY < rect.top || ev.clientY > rect.bottom)
        dialog.close();
    });
  }

  el.btnClear.addEventListener('click', clearSelection);
  el.btnLockIn.addEventListener('click', lockInMove);
  el.btnRematch.addEventListener('click', () => transport?.requestRematch({}));

  el.btnApplyRestart.addEventListener('click', () => {
    const config = readDevConfig();
    el.paramVp.value = config.vpToWin;
    el.paramTimer.value = config.turnTimerSec;
    el.devPanel.close();
    if (gameState) transport.requestRematch({ ...config, generalB: gameState.config.generalB });
  });
  el.btnRunSim.addEventListener('click', handleRunSimulator);

  window.addEventListener('keydown', (ev) => {
    if (document.querySelector('dialog[open]')) return;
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
  el.inputRoomCode.dispatchEvent(new Event('input'));
  attachTransport(new BroadcastChannelTransport({ roomCode: code, config: readDevConfig() }));
}
