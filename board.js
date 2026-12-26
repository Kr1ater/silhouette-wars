import { BOARD_HEXES, getHomeBaseOwner, getOpponent, getPassivePreview, hexIndex } from './engine.js';
import { shared, weather, affected } from './arts.js';
import { t } from './sound.js';
const SVG_NS = 'http://www.w3.org/2000/svg',
  HEX_SIZE = 32,
  SQRT3 = Math.sqrt(3);
const el = { hexBoard: document.querySelector('#hex-board') },
  hexNodes = [];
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

    const crack = createSvgEl('path', {
      class: 'crack',
      d: 'M-10 -23L-6 -9L3 -5L-4 4L6 10L0 23M-4 4L-20 8M3 -5L17 -13',
    });
    const slash = createSvgEl('path', { class: 'slash', d: 'M-25 21L3 -7L30 -20L4 0Z' });
    g.append(crack, slash);
    el.hexBoard.append(g);
    hexNodes.push({ g, marker, topTxt, centerTxt, botTxt, titleEl });
  }
}
initHexBoardSVG();
export function mini(m, cls = '') {
  const pts = m.map((c) => hexToPixel(c.q, c.r, 10)),
    xs = pts.map((c) => c.x),
    ys = pts.map((c) => c.y);
  const dim = (a) => Math.max(...a) - Math.min(...a) + 22;
  return (
    '<svg class="mini ' +
    cls +
    '" viewBox="' +
    [Math.min(...xs) - 11, Math.min(...ys) - 11, dim(xs), dim(ys)].join(' ') +
    '">' +
    pts
      .map(
        (c) =>
          '<polygon fill="currentColor" transform="translate(' +
          c.x +
          ',' +
          c.y +
          ')" points="' +
          pointyHexPoints(9) +
          '"/>',
      )
      .join('') +
    '</svg>'
  );
}
export function draw(s, p, move, other, target, phase, cl) {
  el.hexBoard.setAttribute('viewBox', s.config.blitz ? '-199 -180 398 360' : '-312 -280 624 560');
  el.hexBoard.setAttribute('aria-label', s.config.blitz ? 'Blitz · 37' : t('Board · 91', 'Поле · 91'));
  const opp = getOpponent(p),
    upcoming = weather(s, s.turn + 1),
    reveal = ['reveal', 'end', 'replay'].includes(phase);
  const prev = s.lastMove[p]?.cells || [],
    theirs = s.lastMove[opp]?.cells || [];
  const passive = cl ? getPassivePreview(s, p, move, cl).cells : [];
  for (const c of s.cells) {
    const { g, marker, topTxt, centerTxt, botTxt, titleEl } = hexNodes[c.idx],
      home = getHomeBaseOwner(c.q, c.r);
    g.style.display = c.terrain === 'outside' ? 'none' : '';
    if (c.terrain === 'outside') {
      g.setAttribute('class', 'offboard');
      continue;
    }
    const has = (a) => !!shared([c], a || []);
    const selected = has(move),
      enemy = has(other),
      def = passive.find((n) => n.q === c.q && n.r === c.r);
    const classes = [
      'hex-cell',
      c.terrain,
      c.point && 'objective',
      c.owner && 'owner-' + c.owner,
      c.isolatedTurns && 'isolated',
      c.hidden && 'fogged',
      c.crater && 'crater',
      c.fortified && 'fortified',
      c.gold && 'repaired',
      has(target) && 'target',
      !reveal && has(prev) && 'past',
      !reveal && phase !== 'shift' && has(theirs) && 'ghost-opp',
      enemy && 'enemy' + opp,
      selected && 'selected-' + p,
      has(prev) && reveal && 'reveal-' + p,
      has(theirs) && reveal && 'reveal-' + opp,
      reveal && has(prev) && has(theirs) && 'reveal-overlap',
      def && 'preview-' + def.type.toLowerCase(),
      selected && enemy && 'clash',
      !reveal && affected(c, upcoming) && 'danger',
    ];
    g.setAttribute('class', classes.filter(Boolean).join(' '));
    let trace = g.querySelector('.ink-trace');
    if (selected || enemy) {
      const neighbors = (selected ? move : other).filter(
        (x) => Math.max(Math.abs(x.q - c.q), Math.abs(x.r - c.r), Math.abs(x.r + x.q - c.q - c.r)) === 1,
      );
      const path = neighbors
        .map((x) => {
          const { x: u, y: v } = hexToPixel(x.q - c.q, x.r - c.r);
          return 'M' + u * 0.29 + ' ' + v * 0.29 + 'L' + u * 0.43 + ' ' + v * 0.43;
        })
        .join(' ');
      if (!trace) {
        trace = createSvgEl('path');
        g.insertBefore(trace, marker);
      }
      if (trace.getAttribute('d') !== path) {
        trace.setAttribute('d', path);
        trace.setAttribute('class', 'ink-trace ' + (selected ? p : opp) + ' paint');
      }
    } else trace?.remove();
    const icon = c.crater
      ? null
      : home
        ? 'keep'
        : c.point
          ? c.point.type.toLowerCase()
          : c.lantern
            ? 'flag'
            : c.terrain === 'ruin'
              ? null
              : c.terrain || (c.fortified && !c.hidden && 'armor');
    if (icon) marker.setAttribute('href', '#' + icon);
    else marker.removeAttribute('href');
    topTxt.textContent = c.bastion
      ? '◆'
      : c.fortified
        ? '◇'
        : c.isolatedTurns
          ? '!'
          : selected && move.length === 6 && has([move[5]])
            ? 'VI'
            : '';
    centerTxt.textContent = c.crater
      ? '×'
      : c.hidden
        ? '?'
        : selected && !icon
          ? move.findIndex((n) => n.r === c.r && n.q === c.q) + 1
          : '';
    botTxt.textContent = c.point
      ? '+' + c.point.vp
      : c.lantern
        ? '+1'
        : affected(c, upcoming) && !reveal
          ? '!'
          : enemy
            ? '●'
            : '';
    titleEl.textContent = [
      c.q + ', ' + c.r,
      home && t('Keep', 'База'),
      c.crater ? t('Crater', 'Кратер') : c.gold ? t('Kintsugi', 'Кинцуги') : null,
      c.point && '+' + c.point.vp,
      c.owner,
      c.isolatedTurns ? t('Supply cut', 'В окружении') : null,
    ]
      .filter(Boolean)
      .join(' · ');
    g.setAttribute('aria-label', titleEl.textContent);
    g.setAttribute('aria-selected', String(selected));
  }
}
export function input(click) {
  const svg = el.hexBoard;
  const point = (node) => {
    let g = node?.closest('.hex-cell');
    return g ? { q: +g.dataset.q, r: +g.dataset.r } : null;
  };
  let down = false,
    start;
  svg.oncontextmenu = (e) => e.preventDefault();
  svg.onpointerdown = (e) => {
    const c = point(e.target);
    if (!c) return;
    e.preventDefault();
    down = true;
    start = c;
    click(c, e.button === 2 ? 'erase' : 'press');
  };
  window.addEventListener('pointermove', (e) => {
    if (!down) return;
    const c = point(document.elementFromPoint(e.clientX, e.clientY));
    if (!c || shared([c], [start])) return;
    start = c;
    click(c, 'drag');
  });
  for (const k of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(k, () => (down = false));
  let cursor = 45;
  svg.setAttribute('tabindex', '0');
  svg.onkeydown = (e) => {
    const c = BOARD_HEXES[cursor];
    if (e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      click(c, 'press');
      return;
    }
    let v = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
    if (!v) return;
    e.preventDefault();
    let next = hexIndex(c.q + v[0], c.r + v[1]);
    if (next < 0 || hexNodes[next].g.style.display === 'none') return;
    hexNodes[cursor].g.removeAttribute('data-focus');
    cursor = next;
    hexNodes[cursor].g.setAttribute('data-focus', 'true');
  };
  svg.onfocus = () => {
    if (hexNodes[cursor].g.style.display === 'none') cursor = 45;
    hexNodes[cursor].g.setAttribute('data-focus', 'true');
  };
  svg.onblur = () => hexNodes[cursor].g.removeAttribute('data-focus');
}
