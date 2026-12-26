import { MAPS, GENERALS, DEFAULT_CONFIG, createInitialState, resolveTurn, getHomeBaseOwner } from './engine.js';
import { CLASS_META, hexKey } from './classifier.js';

const byId = (id) => document.getElementById(id);
const levels = { easy: 'Новичок', tactical: 'Тактик', predictor: 'Стратег' };

export const lessons = [
  {
    text: '1 / 3 · Проложите копьё от базы к короне по пяти меткам.',
    cells: [
      [-2, 4],
      [-1, 3],
      [0, 2],
      [0, 1],
      [0, 0],
    ],
  },
  {
    text: '2 / 3 · Укрепите корону щитом. Соберите плотную группу.',
    cells: [
      [0, 0],
      [-1, 0],
      [-1, 1],
      [0, 1],
      [1, 0],
    ],
  },
  {
    text: '3 / 3 · Соберите клещи вокруг короны. Третий класс даст +2 очка.',
    cells: [
      [-1, 0],
      [-1, 1],
      [0, 1],
      [1, 0],
      [1, -1],
    ],
  },
];
export const provinces = [
  { name: 'Рисовые поля', map: 'valley', level: 'easy', vpToWin: 8, turnTimerSec: 30, generalB: 'akira' },
  { name: 'Каменные врата', map: 'pass', level: 'easy', vpToWin: 10, turnTimerSec: 20, generalB: 'tomoe' },
  { name: 'Речной рубеж', map: 'river', level: 'tactical', vpToWin: 12, turnTimerSec: 18, generalB: 'ren' },
  {
    name: 'Облачный пик',
    map: 'pass',
    level: 'tactical',
    vpToWin: 14,
    turnTimerSec: 15,
    fog: true,
    generalB: 'akira',
  },
  {
    name: 'Осада столицы',
    map: 'river',
    level: 'predictor',
    vpToWin: 16,
    turnTimerSec: 12,
    fog: true,
    generalB: 'tomoe',
  },
];
function read(key, fallback) {
  if (typeof window === 'undefined') return fallback;
  try {
    return JSON.parse(localStorage.getItem('sw2-' + key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key, value) {
  try {
    localStorage.setItem('sw2-' + key, JSON.stringify(value));
  } catch {
    /* Private browsing can limit storage. Keep the current session playable. */
  }
}

let cleared = Math.min(provinces.length, Math.max(0, Number(read('cleared', 0)) || 0));
let province = Math.min(cleared, provinces.length - 1);
let currentMap = 'valley';
let general = 'akira';
let menuMode = 'solo';
// Old three-bastion matches cannot be reconstructed on the four-bastion board.
let record = read('replay-4', null);
export function options() {
  return {
    map: currentMap,
    generalA: general,
    generalB: general === 'tomoe' ? 'ren' : 'tomoe',
    fog: byId('fog').checked,
    untimed: menuMode === 'solo' && byId('untimed').checked,
    combos: byId('param-combos').checked,
    siege: byId('param-siege').checked,
    generals: byId('param-generals').checked,
  };
}

function mission(index) {
  const p = provinces[index];
  return { botLevel: p.level, config: { ...DEFAULT_CONFIG, ...p, generalA: general } };
}

function refresh() {
  const p = provinces[province];
  const campaign = menuMode === 'campaign';
  const map = campaign ? p.map : currentMap;
  const fog = campaign ? p.fog : options().fog;
  const enabled = campaign || options().generals;
  byId('setup-text').textContent = [
    MAPS[map].name,
    enabled && GENERALS[general].name,
    fog && 'Туман',
    options().untimed && 'Без времени',
  ]
    .filter(Boolean)
    .join('  ·  ');
  byId('map-panel').hidden = campaign;
  byId('untimed-row').hidden = menuMode !== 'solo';
  byId('general-panel').hidden = !enabled;
  byId('map-info').textContent = MAPS[map].detail;
  byId('skill-info').textContent = GENERALS[general].skill + '. ' + GENERALS[general].detail;
  byId('setup-note').textContent = campaign
    ? 'Карта и правила определяются провинцией.'
    : menuMode === 'duo'
      ? 'Карту и правила выбирает создатель комнаты. У каждого игрока свой генерал.'
      : enabled
        ? 'Приказ генерала действует один ход. Его можно отдать один раз за бой.'
        : 'Генералы отключены в настройках.';
  byId('province-open').textContent = province + 1 + ' / 5   ·   ' + p.name + '   ›';
  byId('province-info').textContent = [levels[p.level], p.vpToWin + ' очк.', p.turnTimerSec + ' с на ход'].join(
    '   ·   ',
  );
  byId('march').lastChild.textContent = province < cleared ? 'Повторить бой' : 'В поход';
  byId('province-list').replaceChildren(
    ...provinces.map((entry, i) => {
      const button = document.createElement('button');
      button.disabled = i > cleared;
      button.textContent = (i < cleared ? '✓  ' : '') + (i + 1) + '. ' + entry.name;
      const sub = document.createElement('small');
      sub.textContent = i > cleared ? 'Закрыто' : MAPS[entry.map].name + ' · ' + levels[entry.level];
      button.append(sub);
      button.onclick = () => {
        province = i;
        refresh();
        byId('provinces').close();
      };
      return button;
    }),
  );
  document.querySelector('.replay-link').hidden = !record;
  for (const [id, key] of [
    ['maps', currentMap],
    ['generals', general],
  ]) {
    for (const button of byId(id).children) button.setAttribute('aria-pressed', String(button.value === key));
  }
}

export function changeMode(mode) {
  menuMode = mode;
  byId('campaign-options').hidden = mode !== 'campaign';
  refresh();
}

export function endBattle(state, side, stage, lesson) {
  if (!lesson) {
    record = { history: state.history, config: state.config, side };
    save('replay-4', record);
  }
  if (stage !== null && state.winner === side && stage >= cleared) {
    cleared = stage + 1;
    save('cleared', cleared);
    province = Math.min(cleared, provinces.length - 1);
  }
  refresh();
}

// Rebuild every frame from the actual submitted moves, never by asking the AI again.
export function replayFrames({ history, config }) {
  let state = createInitialState(config);
  const frames = [{ nextState: state, events: null }];
  for (const h of history) {
    const frame = resolveTurn(state, h.moveA, h.moveB, { A: !!h.skills.A, B: !!h.skills.B });
    frames.push(frame);
    state = frame.nextState;
  }
  return frames;
}

export function specialEvents(e) {
  const parts = [];
  for (const s of ['A', 'B']) {
    const prefix = s === 'A' ? 'Синие' : 'Красные';
    const list = [];
    if (e.skills[s]) list.push(GENERALS[e.skills[s]].skill + (e.tribute[s] ? ' +' + e.tribute[s] : ''));
    if (e.combo[s]) list.push('серия +2');
    if (e.siege[s].length) list.push('осада ×' + e.siege[s].length);
    if (list.length) parts.push(prefix + ' · ' + list.join(', '));
  }
  return parts.join(' / ');
}

function bindReview() {
  const range = byId('timeline'),
    modal = byId('review');
  let timer, frames, board;
  const stop = () => {
    clearInterval(timer);
    timer = null;
    byId('playback').textContent = 'Смотреть';
  };
  const draw = (index) => {
    range.value = index;
    const { nextState: state, events: e } = frames[index];
    const a = new Set(e?.moveA.map((c) => hexKey(c.q, c.r)));
    const b = new Set(e?.moveB.map((c) => hexKey(c.q, c.r)));
    for (const cell of state.cells) {
      const node = board.querySelector(`[data-q="${cell.q}"][data-r="${cell.r}"]`);
      const k = hexKey(cell.q, cell.r);
      const classes = [
        'hex-cell',
        cell.terrain,
        cell.owner && 'owner-' + cell.owner,
        cell.point && 'objective',
        cell.fortified && 'fortified',
        cell.crater && 'crater',
        cell.isolatedTurns && 'isolated',
        a.has(k) && 'played-a',
        b.has(k) && 'played-b',
      ].filter(Boolean);
      node.setAttribute('class', classes.join(' '));
      node.removeAttribute('aria-label');
      node.querySelector('title').textContent = [
        a.has(k) && 'Ход синих',
        b.has(k) && 'Ход красных',
        cell.fortified && 'Укрепление',
        cell.bastion && 'Бастион',
      ]
        .filter(Boolean)
        .join(' · ');
      const icon =
        cell.point?.type.toLowerCase() ||
        (getHomeBaseOwner(cell.q, cell.r) ? 'keep' : cell.terrain || (cell.fortified ? 'armor' : null));
      const marker = node.querySelector('use');
      marker.removeAttribute('href');
      marker.setAttribute('y', -12);
      if (icon && !cell.crater) marker.setAttribute('href', '#' + icon);
      for (const text of node.querySelectorAll('text')) text.textContent = '';
      if (cell.crater) node.querySelector('.hex-center').textContent = '×';
      if (cell.isolatedTurns || (icon === 'keep' && !cell.bastion && state.config.homeBaseBastion))
        node.querySelector('.hex-top').textContent = '!';
    }
    byId('review-title').textContent = 'Повтор · ' + MAPS[state.config.map].name;
    byId('review-score').textContent =
      (index ? 'Ход ' + index : 'Старт') + '   ·   ' + state.vp.A + ' : ' + state.vp.B;
    byId('review-caption').textContent = e
      ? [
          CLASS_META[e.classA].ru + ' +' + e.vpGained.A + ' / ' + CLASS_META[e.classB].ru + ' +' + e.vpGained.B,
          e.overlap.length &&
            (e.clashWinner === 'MIRROR'
              ? 'Равные классы · кратеров ' + e.cratersCreated.length
              : (e.clashWinner === 'A' ? 'Синие' : 'Красные') + ' выиграли столкновение'),
          e.bastionCracked.A.length + e.bastionCracked.B.length > 0 && 'Пробой бастиона',
          e.supply.neutralized.A.length + e.supply.neutralized.B.length > 0 &&
            'Потери от изоляции ' + e.supply.neutralized.A.length + ' / ' + e.supply.neutralized.B.length,
          specialEvents(e),
          state.winner &&
            (state.winner === 'DRAW' ? 'Ничья' : state.winner === record.side ? 'Победа' : 'Поражение'),
        ]
          .filter(Boolean)
          .join(' · ')
      : 'Цветные контуры показывают ходы сторон, золотые — пересечения.';
    byId('prev').disabled = !index;
    byId('next').disabled = index === frames.length - 1;
    if (byId('next').disabled) stop();
  };
  for (const button of document.querySelectorAll('[data-review]'))
    button.onclick = () => {
      if (!record) return;
      frames = replayFrames(record);
      board = byId('hex-board').cloneNode(true);
      board.id = 'film';
      for (const gradient of board.querySelectorAll('linearGradient')) gradient.id = 'film-' + gradient.id;
      byId('review-board').replaceChildren(board);
      range.max = frames.length - 1;
      draw(0);
      modal.showModal();
    };
  modal.onclose = stop;
  range.oninput = () => {
    stop();
    draw(+range.value);
  };
  byId('prev').onclick = () => {
    stop();
    draw(+range.value - 1);
  };
  byId('next').onclick = () => {
    stop();
    draw(+range.value + 1);
  };
  byId('playback').onclick = () => {
    if (timer) return stop();
    if (byId('next').disabled) draw(0);
    byId('playback').textContent = 'Пауза';
    timer = setInterval(() => draw(+range.value + 1), 1600);
  };
}

export function bindModes(start) {
  for (const [id, entries] of [
    ['maps', MAPS],
    ['generals', GENERALS],
  ]) {
    for (const [key, item] of Object.entries(entries)) {
      const btn = document.createElement('button');
      btn.value = key;
      btn.textContent = item.name;
      btn.onclick = () => {
        if (id === 'maps') currentMap = key;
        else general = key;
        refresh();
      };
      byId(id).append(btn);
    }
  }
  byId('setup-open').onclick = () => {
    refresh();
    byId('setup').showModal();
  };
  byId('setup').onclose = refresh;
  byId('dev-panel').addEventListener('close', refresh);
  byId('province-open').onclick = () => byId('provinces').showModal();
  byId('march').onclick = () => start(mission(province), province);
  byId('next-stage').onclick = () => start(mission(province), province);
  byId('lesson').onclick = () => {
    byId('rules').close();
    start(
      {
        lesson: true,
        botLevel: 'easy',
        config: { ...DEFAULT_CONFIG, untimed: true, generals: false, vpToWin: 8, maxTurns: 3 },
      },
      null,
    );
  };
  bindReview();
  refresh();
}
