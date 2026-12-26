import { initial, puzzle } from './puzzles.js';
import { register, archive, tasks, spirits, clearSpirits, saveBanner } from './legends.js';
import { createInitialState, validateMove, resolveTurn, getOpponent, getCell, countOwnedTiles } from './engine.js';
import { shared, canEvolve, objective, weather } from './arts.js';
import { CLASS_META, classifyPentahex } from './classifier.js';
import { connect, endpoint, inviteURL } from './network.js';
import { Duel, lessonMove, shiftOK, defaults } from './match.js';
import { provinces } from './missions.js';
import { draw, input, mini } from './board.js';
import { t, ru, fx, read, save, music, toggle } from './sound.js';
import {
  titles,
  levels,
  names,
  skills,
  detail,
  maps,
  stages,
  shape,
  legend,
  events,
  guide,
  bonus,
  instructions,
  asText,
} from './words.js';
const $ = (id) => document.getElementById(id),
  one = (s) => document.querySelector(s),
  all = (s) => [...document.querySelectorAll(s)];
const label = (e, v) => {
  if (typeof e === 'string') e = $(e);
  if (e.lastChild?.nodeType === 3) e.lastChild.textContent = v;
  else e.append(v);
};
const txt = (id, v) => ($(id).textContent = v),
  show = (id, yes) => ($(id).hidden = !yes),
  bind = (id, fn) => ($(id).onclick = fn);
const button = (id, name, css = '') => '<button id="' + id + '" class="' + css + '">' + name + '</button>';
const modal = $('modal'),
  code = $('input-room-code'),
  stage = $('game-stage');
let pref = {
  general: 'akira',
  map: 'valley',
  fog: false,
  untimed: false,
  generals: true,
  siege: true,
  combos: true,
  shifting: true,
  ...read('pref', {}),
};
let mode = 'solo',
  bot = 'tactical',
  net =
    location.protocol === 'file:'
      ? 'broadcast'
      : /itch\.zone$/.test(location.host) && endpoint().includes(location.host)
        ? 'broadcast'
        : 'ws',
  cleared = Math.min(5, Number(read('cleared', 0)) || 0),
  province = Math.min(4, cleared);
let phase = '',
  s,
  p,
  side,
  move = [],
  original = [],
  other = [],
  locked = false,
  skill = false,
  lesson = false,
  duel,
  conn,
  record = read('film', null),
  deadline,
  seconds,
  prevTick,
  auto,
  frames,
  index,
  replaying = false;
let blitz = read('blitz', false),
  task = null,
  hint = false,
  searchTimer,
  searching = false,
  won = [],
  botFallback = false;
let paint = 'add',
  lift = -1,
  notice = '';
const press = (attr, v) =>
  all('[data-' + attr + ']').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[attr] === v)));
const localize = () => {
  if (ru) {
    txt('lang', 'EN');
    txt('credits', 'Авторы');
    return;
  }
  for (const [id, v] of Object.entries({
    'btn-play-ai': 'Start battle',
    'btn-menu': 'Menu',
    learn: 'Tutorial',
    'btn-quick-match': 'Quick match',
    march: 'March',
    'btn-rematch': 'Rematch',
    'next-stage': 'Continue',
    'btn-clear': 'Clear',
    'btn-lock-in': 'Lock in',
  }))
    label(id, v);
  for (const b of all('[data-mode]'))
    label(b, { solo: 'Solo', duo: 'Duel', campaign: 'Campaign' }[b.dataset.mode]);
  for (const b of all('[data-bot]')) label(b, levels[b.dataset.bot]);
  for (const b of all('[data-net]')) label(b, b.dataset.net === 'ws' ? 'Online' : 'Two tabs');
  for (const b of all('[data-review]')) label(b, b.closest('footer') ? 'Replay' : 'Last battle');
  label(one('.trio-link'), 'Trio');
  label(one('.menu-links [data-help]'), 'How to play');
  const aria = [
    'Main menu',
    'Game mode',
    'Difficulty',
    'Connection',
    'Room code',
    'How to play',
    'Settings and log',
    'Board of 91 hexes, 11 across',
  ];
  all('[aria-label]')
    .filter((b) => /[А-Яа-я]/.test(b.ariaLabel))
    .forEach((b, i) => (b.ariaLabel = aria[i] || ''));
  code.placeholder = 'Code';
  $('btn-clear').title = 'Clear (Esc)';
  $('btn-lock-in').title = 'Confirm (Enter)';
};
localize();
function popup(title, body) {
  txt('heading', title);
  $('content').innerHTML = body;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
bind('close', () => modal.close());
bind('lang', () => {
  save('language', ru ? 'en' : 'ru');
  location.reload();
});
bind('credits', () =>
  popup(
    t('Credits', 'Авторы'),
    '<h2>Silhouette Wars</h2><p>AI Browser Game Jam 6 · SHAPE UP</p><p>' +
      t(
        'Design and programming with OpenAI ChatGPT and Codex. Artwork with OpenAI ImageGen. Original score with OpenAI Sound. Effects synthesized with Web Audio.',
        'Дизайн и код с OpenAI ChatGPT и Codex. Графика с OpenAI ImageGen. Оригинальная музыка с OpenAI Sound. Эффекты на Web Audio.',
      ) +
      '</p><p><a target="_blank" rel="noopener" href="./assets/golos-OFL.txt">Golos Text</a> · <a target="_blank" rel="noopener" href="./assets/protest-OFL.txt">Protest Revolution</a> · SIL OFL 1.1</p>',
  ),
);
function blitzHelp() {
  return t(
    'Five turns. Draw five connected cells in 8 seconds, then move one in 3. The crown pays 2 and each beacon 1. Most points wins, then most land. No siege, orders or evolution.',
    'Пять ходов. Собери пять связанных клеток за 8 секунд и сдвинь одну за 3. Корона даёт 2 очка, маяки по 1. Побеждает лидер по очкам, затем по территории. Без осады, приказов и эволюции.',
  );
}
function help() {
  const examples = Object.keys(CLASS_META)
    .map(
      (cl, i) =>
        '<div>' + mini(lessonMove(i)) + '<b>' + shape(cl) + '</b><br> ↘ ' + shape(CLASS_META[cl].beats) + '</div>',
    )
    .join('');
  popup(
    t('Field manual', 'Правила боя'),
    '<p>' +
      ((s?.config.blitz ?? (blitz && mode !== 'campaign')) ? blitzHelp() : guide[0]) +
      '</p><div class="examples">' +
      examples +
      '</div><p>' +
      guide[2] +
      '</p><p>' +
      ((s?.config.blitz ?? (blitz && mode !== 'campaign'))
        ? t('Classic rules', 'Правила классики') + ' · ' + guide[1]
        : guide[1]) +
      '</p><p>' +
      guide[3] +
      '</p><h3>Shape up</h3>' +
      guide
        .slice(4)
        .map((x) => '<p>' + x + '</p>')
        .join('') +
      '<p>' +
      t(
        'Storm a bastion by including it, two neighboring non-home cells and a supplied tile in one shape.',
        'Для штурма бастиона включи в фигуру сам бастион, две соседние клетки вне баз и свою клетку со снабжением.',
      ) +
      '</p>',
  );
}
all('[data-help]').forEach((b) => (b.onclick = help));
function refresh() {
  show('ruleset', mode !== 'campaign');
  press('rule', blitz ? 'blitz' : 'classic');
  one('[data-rule=classic]').textContent = t('Classic', 'Классика');
  one('[data-rule=blitz]').textContent = t('Blitz', 'Блиц') + ' · 60 ' + t('s', 'с');
  for (const m of ['solo', 'campaign', 'duo']) show(m + '-options', mode === m);
  press('mode', mode);
  press('bot', bot);
  press('net', net);
  const a = provinces[province];
  txt(
    'setup-text',
    [
      names[pref.general],
      maps[mode === 'campaign' ? a.map : pref.map],
      mode === 'solo' && pref.untimed ? '∞' : (mode === 'campaign' ? a.turnTimerSec : 12) + ' + 4 ' + t('s', 'с'),
    ].join(' · '),
  );
  if (blitz && mode !== 'campaign')
    txt(
      'setup-text',
      t('5 rounds · 7 wide · ', '5 ходов · 7 в ширину · ') +
        (pref.untimed && mode === 'solo' ? '∞' : '8 + 3 ' + t('s', 'с')),
    );
  txt('province-open', province + 1 + ' / 5   ' + titles[province] + '  ›');
  txt(
    'province-info',
    levels[a.level] + ' · ' + a.vpToWin + t(' points', ' очк.') + (a.fog ? t(' · Fog', ' · Туман') : ''),
  );
  show('btn-quick-match', net === 'ws');
  one('.replay-link').hidden = !record;
  txt(
    'net-mode-hint',
    net === 'ws'
      ? t('Share the room code with a friend.', 'Сообщи другу код комнаты.')
      : t('Open this game twice in one browser.', 'Открой игру в двух вкладках одного браузера.'),
  );
  txt('btn-room-join', code.value.trim() ? t('Join room', 'Войти') : t('Create room', 'Создать комнату'));
}
for (const b of all('[data-mode],[data-net],[data-bot]'))
  b.onclick = () => {
    mode = b.dataset.mode || mode;
    bot = b.dataset.bot || bot;
    net = b.dataset.net || net;
    refresh();
  };
code.oninput = refresh;
code.onkeydown = (e) => {
  if (e.key === 'Enter') $('btn-room-join').click();
};
bind('province-open', () => {
  popup(
    t('Campaign', 'Кампания'),
    titles
      .map(
        (v, i) =>
          '<button class="chapter" data-id="' +
          i +
          '" ' +
          (i > cleared ? 'disabled' : '') +
          '>' +
          (i < cleared ? '✓  ' : '') +
          (i + 1) +
          ' · ' +
          v +
          '</button>',
      )
      .join(''),
  );
  for (const b of all('.chapter'))
    b.onclick = () => {
      province = +b.dataset.id;
      modal.close();
      refresh();
    };
});
for (const b of all('[data-rule]'))
  b.onclick = () => {
    blitz = b.dataset.rule === 'blitz';
    save('blitz', blitz);
    refresh();
  };
function setup() {
  const fast = blitz && mode !== 'campaign';
  const opts =
    mode === 'solo'
      ? {
          untimed: t('No timer', 'Без таймера'),
          generals: t('Commanders', 'Полководцы'),
          combos: t('Combos', 'Серии'),
          siege: t('Siege', 'Осада'),
          shifting: t('Changing terrain', 'События поля'),
        }
      : {};
  if (fast) for (const k of Object.keys(opts)) if (k !== 'untimed') delete opts[k];
  if (!fast && mode !== 'campaign') opts.fog = t('Fog', 'Туман');
  popup(
    t('Battle settings', 'Настройки боя'),
    '<div class="generals">' +
      Object.entries(names)
        .map(([k, v]) => '<button data-general="' + k + '"><i class="face ' + k + '"></i>' + v + '</button>')
        .join('') +
      '</div><p id="ability"></p>' +
      (mode === 'campaign'
        ? ''
        : '<div class="choices">' +
          Object.entries(maps)
            .map(([k, v]) => '<button data-map="' + k + '">' + v + '</button>')
            .join('') +
          '</div>') +
      '<div class="checks">' +
      Object.entries(opts)
        .map(
          ([k, v]) =>
            '<label><input id="' + k + '" type="checkbox" ' + (pref[k] ? 'checked' : '') + '> ' + v + '</label>',
        )
        .join('') +
      '</div>' +
      (mode === 'duo'
        ? '<label>' + t('Online server', 'Сетевой сервер') + '<input id="host" placeholder="wss://…/ws"></label>'
        : '') +
      button('done', t('Done', 'Готово'), 'brush'),
  );
  const update = () => {
    press('general', pref.general);
    press('map', pref.map);
    txt('ability', fast ? blitzHelp() : skills[pref.general] + ' · ' + detail(pref.general));
    if (fast) {
      one('#content .generals').hidden = true;
      one('#content .choices').hidden = true;
    }
    save('pref', pref);
    refresh();
  };
  for (const b of all('[data-general],[data-map]'))
    b.onclick = () => {
      Object.assign(pref, b.dataset);
      update();
    };
  for (const k of Object.keys(opts))
    $(k).onchange = () => {
      pref[k] = $(k).checked;
      update();
    };
  if ($('host')) $('host').value = endpoint();
  update();
  bind('done', () => {
    if ($('host')) {
      const v = $('host').value.trim();
      if (v && !/^wss?:\/\/[^\s]+\/ws$/.test(v)) {
        txt('ability', t('Enter ws:// or wss:// ending in /ws', 'Укажи ws:// или wss:// с путём /ws'));
        return;
      }
      try {
        localStorage.setItem('sw-server', v);
      } catch {}
    }
    modal.close();
  });
}
bind('setup-open', setup);
one('[data-settings]').onclick = () => {
  popup(
    t('Battle log', 'Журнал боя'),
    button('mute', one('.audio').textContent) +
      '<p>' +
      names[s.config['general' + p]] +
      ' · ' +
      detail(s.config['general' + p]) +
      '</p>' +
      s.history.map((h) => '<p>' + h.turn + ' · ' + asText(h) + '<br>' + summarize(h, p) + '</p>').join(''),
  );
  bind('mute', () => {
    toggle();
    txt('mute', one('.audio').textContent);
  });
};
function stopSearch() {
  clearTimeout(searchTimer);
  searching = false;
}
function disconnect() {
  stopSearch();
  clearSpirits();
  task = null;
  hint = false;
  botFallback = false;
  won = [];
  clearInterval(auto);
  duel?.stop();
  conn?.close();
  duel = null;
  conn = null;
}
window.addEventListener('pagehide', disconnect);
function menu() {
  disconnect();
  phase = '';
  s = null;
  replaying = false;
  show('game-stage', false);
  show('start-screen', true);
  refresh();
  music('menu');
}
bind('btn-menu', menu);
function enter() {
  show('start-screen', false);
  show('game-stage', true);
  show('status-banner', false);
  stage.className = 'game-stage';
  show('victory', false);
  replaying = false;
  music('battle');
}
function solo(tutorial = false, fallback = false) {
  disconnect();
  enter();
  lesson = tutorial;
  botFallback = fallback;
  const mission = mode === 'campaign' ? provinces[province] : {};
  const config = tutorial
    ? { lesson: true, trial: 'counter' }
    : {
        ...pref,
        blitz: mode !== 'campaign' && blitz,
        seed: Math.floor(Math.random() * 250),
        generalA: pref.general,
        generalB: pref.general === 'tomoe' ? 'ren' : 'tomoe',
        ...mission,
      };
  if (mode === 'campaign' && !tutorial)
    Object.assign(config, {
      fog: !!mission.fog,
      generals: true,
      combos: true,
      shifting: true,
      siege: true,
      untimed: false,
    });
  if (fallback)
    Object.assign(config, { untimed: false, generals: true, siege: true, shifting: true, combos: true });
  if (tutorial) task = puzzle('counter');
  duel = new Duel(config, (_, m) => receive(m), mission.level || bot);
  duel.start();
}
txt('tasks', t('Trials', 'Задачи'));
txt('archive', t('Clan scroll', 'Свиток клана'));
txt('hint', t('Hint', 'Подсказка'));
txt('more-tasks', t('More trials', 'Все задачи'));
txt('banner', t('Save scroll', 'Свиток'));
function startTask(id, d = {}) {
  modal.close();
  disconnect();
  enter();
  lesson = false;
  task = puzzle(id, d.mirror);
  duel = new Duel({ trial: id, mirror: !!d.mirror, daily: d.n }, (_, m) => receive(m), 'easy');
  duel.start();
}
bind('tasks', () => tasks(popup, startTask));
bind('archive', () => archive(popup));
bind('hint', () => {
  hint = !hint;
  render();
});
bind('more-tasks', () => tasks(popup, startTask));
bind('banner', () => saveBanner(s, p, popup));
bind('learn', () => solo(true));
bind('btn-play-ai', () => solo());
bind('march', () => solo());
function wait(message) {
  stage.className = 'game-stage waiting';
  phase = 'wait';
  show('status-banner', true);
  txt('status-banner-text', message);
  txt('status-banner-actions', '');
  txt('timer-text', '');
  txt('turn-label', '');
  txt('phase-badge', '');
}
function fallbackNotice() {
  if (!searching) return;
  txt(
    'status-banner-text',
    t(
      'Searching for a rival. A bot will join after 12 seconds.',
      'Ищем соперника. Через 12 секунд начнётся матч с ботом.',
    ),
  );
  $('status-banner-actions').innerHTML = button('vsai', t('Play bot now', 'Играть с ботом'));
  bind('vsai', () => solo(false, true));
}
function online(quick = false) {
  disconnect();
  enter();
  lesson = false;
  s = null;
  const id = code.value.trim().toUpperCase();
  wait(t('Connecting…', 'Подключение…'));
  if (quick) {
    searching = true;
    searchTimer = setTimeout(() => {
      if (searching) solo(false, true);
    }, 12000);
    fallbackNotice();
  }
  try {
    conn = connect(
      net === 'broadcast',
      {
        type: quick ? 'QUICK_MATCH' : id ? 'JOIN_ROOM' : 'CREATE_ROOM',
        code: quick ? '' : id,
        blitz,
        general: pref.general,
        map: pref.map,
        fog: pref.fog,
      },
      receive,
    );
  } catch {
    if (searching) return fallbackNotice();
    wait(t('Server unavailable. Check your room settings.', 'Сервер недоступен. Проверь настройки комнаты.'));
  }
}
bind('btn-room-join', () => online());
bind('btn-quick-match', () => online(true));
function receive(m) {
  if (m.type === 'WAIT') {
    if (searching) return fallbackNotice();
    wait(t('Room ', 'Комната ') + m.code + t(' · Waiting for a rival', ' · Ждём соперника'));
    const url = new URL(location.href);
    url.searchParams.set('room', m.code);
    url.searchParams.set('net', net);
    $('status-banner-actions').innerHTML =
      button('copy', t('Copy code', 'Скопировать код')) +
      (net === 'broadcast'
        ? '<a href="' +
          url.href +
          '" rel="noopener" target="_blank">' +
          t('Open second tab', 'Открыть вторую вкладку') +
          '</a>'
        : '');
    if (net === 'ws') {
      const link = inviteURL(m.code);
      if (link) {
        const share = document.createElement('button');
        share.textContent = t('Copy link', 'Ссылка другу');
        share.onclick = async () => {
          try {
            await navigator.clipboard.writeText(link);
            share.textContent = '✓';
          } catch {
            share.textContent = link;
          }
        };
        $('status-banner-actions').append(share);
      }
    }
    bind('copy', async () => {
      try {
        await navigator.clipboard.writeText(m.code);
        txt('copy', '✓');
      } catch {
        txt('copy', m.code);
      }
    });
    return;
  }
  if (m.type === 'INVITE') {
    txt('btn-rematch', t('Accept rematch', 'Принять реванш'));
    return;
  }
  if (m.type === 'OPPONENT_LEFT' || m.type === 'MISSING') {
    if (searching) return fallbackNotice();
    if (phase === 'end' || phase === 'replay') {
      conn?.close();
      conn = null;
      show('btn-rematch', false);
      return;
    }
    disconnect();
    wait(
      m.type === 'MISSING'
        ? t('Room not found or full.', 'Комната занята или не найдена.')
        : s
          ? t('Connection lost or opponent left.', 'Связь потеряна или соперник вышел.')
          : t(
              'Server unavailable. Choose Two tabs or configure a WebSocket server in battle settings.',
              'Сервер недоступен. Выбери «Две вкладки» или укажи WebSocket-сервер в настройках боя.',
            ),
    );
    return;
  }
  if (m.type !== 'PHASE') return;
  stopSearch();
  if (m.phase === 'plan' && m.state.turn === 1) {
    won = [];
    if (modal.open) modal.close();
  }
  if (replaying || phase === 'wait' || phase === 'end') enter();
  clearInterval(auto);
  stage.className = 'game-stage';
  show('status-banner', false);
  phase = m.phase;
  s = m.state;
  p = m.side;
  side = getOpponent(p);
  locked = false;
  lift = -1;
  paint = null;
  notice = '';
  original = m.own || [];
  move = original.slice();
  other = m.other || [];
  if (phase === 'plan' || task) {
    skill = false;
    if (s.turn === 1) music('battle');
  }
  seconds = m.time;
  deadline = Date.now() + seconds * 1000;
  prevTick = null;
  if (phase === 'shift') fx('stamp');
  if (phase === 'reveal' || phase === 'end') fx('stamp');
  if (phase === 'end') {
    won = register(s, p);
    music(s.winner === side ? 'loss' : 'win');
    if (!task) {
      record = { config: s.config, history: s.history, p };
      save('film', record);
    }
    if (mode === 'campaign' && !task && !lesson && p === s.winner) {
      cleared = Math.max(province + 1, cleared);
      save('cleared', cleared);
    }
  }
  render();
  tick();
}
function tick() {
  if (!s || !['plan', 'shift', 'reveal', 'end', 'replay'].includes(phase)) return;
  const left = Math.max(0, deadline - Date.now()),
    n = Math.ceil(left / 1000);
  const running = seconds > 0 && ['plan', 'shift'].includes(phase);
  txt('timer-text', running ? n + ' ' + t('s', 'с') : ['plan', 'shift'].includes(phase) ? '∞' : '');
  $('timer-fill').style.width = (running ? left / (seconds * 10) : 100) + '%';
  $('timer-fill').classList.toggle('low', running && n <= 3);
  if (running && n > 0 && n <= 3 && n !== prevTick && !locked) fx('tick');
  prevTick = n;
}
setInterval(tick, 90);
const canEdit = () => !!s && !locked && ['plan', 'shift'].includes(phase) && !modal.open;
const target = () => (task ? (lesson && phase === 'plan' ? task.start : task.answer) : []);
const ready = () =>
  validateMove(s, p, move).valid &&
  (!lesson || shared(move, target()) === 5) &&
  (phase !== 'shift' || shiftOK(original, move));
function send(type) {
  const m = { type, turn: s.turn, phase, move, skill };
  if (duel) duel.receive('A', m);
  else conn?.send(m);
}
function change() {
  notice = '';
  send('DRAFT');
  render();
}
input((c, kind) => {
  if (!canEdit()) return;
  const cell = getCell(s.cells, c.q, c.r);
  if (cell.blocked || cell.crater) return;
  if (lesson && phase === 'shift' && lift < 0 && shared(target(), [c])) return;
  if (lesson && !shared(target(), [c]) && !(phase === 'shift' && lift < 0)) return;
  const i = move.findIndex((n) => n.q === c.q && n.r === c.r);
  if (kind !== 'drag') paint = kind === 'erase' || i >= 0 ? 'erase' : 'add';
  if (phase === 'shift') {
    if (kind === 'drag' && lift < 0) return;
    if (lift < 0) {
      if (i < 0) return;
      const changed = move.findIndex((n) => !shared(original, [n]));
      if (changed >= 0 && i !== changed) {
        move = original.slice();
        lift = -1;
        change();
        return;
      }
      lift = i;
      move.splice(i, 1);
    } else {
      if (i >= 0 || kind === 'erase') return;
      const candidate = move.slice();
      candidate.splice(lift, 0, c);
      if (!shiftOK(original, candidate) || !validateMove(s, p, candidate).valid) {
        notice = t('Choose a connected hex', 'Нужна соседняя клетка');
        render();
        return;
      }
      move = candidate;
      lift = -1;
    }
  } else {
    if (paint === 'erase' && i >= 0) move.splice(i, 1);
    else if (paint === 'add' && i < 0 && (move.length < 5 || (move.length === 5 && canEvolve(s, p, move))))
      move.push(c);
    else return;
  }
  fx('brush');
  change();
});
function reset() {
  if (!canEdit()) return;
  move = original.slice();
  lift = -1;
  change();
}
function submit() {
  if (!canEdit() || !ready()) return;
  locked = true;
  fx('stamp');
  render();
  send('LOCK');
}
bind('btn-clear', reset);
bind('btn-lock-in', submit);
window.addEventListener('keydown', (e) => {
  if (e.repeat || !canEdit() || e.target.closest('input,select')) return;
  if (e.target.closest('button') && e.target.matches(':focus-visible') && e.code !== 'Escape') return;
  if (e.code === 'Escape') reset();
  if (e.code === 'Enter' || e.code === 'Space') {
    e.preventDefault();
    submit();
  }
});
bind('skill', () => {
  if (canEdit()) {
    skill = !skill;
    change();
  }
});
function summarize(h, p) {
  if (!h) return '';
  return [
    ...(h.art?.[p] || []).map((k) => bonus[k]),
    skills[h.skills?.[p]],
    h['move' + p]?.length === 6 ? legend[h['class' + p]] : '',
    h.siege?.[p]?.length ? t('Siege', 'Осада') : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
const more = (cl) => shape(cl) + '  ›  ' + shape(CLASS_META[cl].beats);
function HUD(k) {
  const tag = k.toLowerCase(),
    panel = $('score-' + tag),
    goal = s.config.vpToWin,
    g = s.config['general' + k],
    art = s.art[k],
    last = s.history.at(-1);
  panel.querySelector('.crest').className = 'crest face ' + g;
  txt('label-' + tag, names[g] + (p === k ? t(' · You', ' · Вы') : botFallback ? t(' · Bot', ' · Бот') : ''));
  txt('vp-' + tag, s.vp[k] + (task || s.config.blitz ? '' : ' / ' + goal));
  panel.querySelector('.progress').style.setProperty('--points', Math.min(100, (s.vp[k] / goal) * 100) + '%');
  txt(
    'tiles-' + tag,
    countOwnedTiles(s.cells, k) +
      t(' land', ' клеток') +
      (s.config.generals ? '  ·  ' + '◆'.repeat(art.seals) + '◇'.repeat(3 - art.seals) : ''),
  );
  txt('gain-' + tag, last ? shape(last['class' + k]) + '   +' + last.vpGained[k] : '');
  let box = panel.querySelector('.mastery');
  if (!box) {
    box = document.createElement('div');
    box.className = 'mastery';
    panel.append(box);
  }
  box.replaceChildren();
  box.hidden = !s.config.arts || !!task;
  for (const cl of Object.keys(art.xp)) {
    const row = document.createElement('div'),
      rank = art.xp[cl];
    row.textContent =
      (rank === 2 ? legend[cl] : shape(cl)) +
      '  ' +
      (art.used[cl] ? '✓' : rank === 2 ? 'VI' : rank === 1 ? 'II' : 'I');
    if (rank === 2 && !art.used[cl]) row.className = 'evolved';
    box.append(row);
  }
}
function render() {
  const edit = ['plan', 'shift'].includes(phase),
    shift = phase === 'shift',
    end = phase === 'end',
    film = phase === 'replay',
    h = s.history.at(-1);
  const info = validateMove(s, p, move),
    valid = edit && ready(),
    cl = info.classification?.shapeClass;
  const enemy = other.length >= 5 ? classifyPentahex(other.slice(0, 5)).shapeClass : null;
  const advanced = cl && canEvolve(s, p, move),
    g = s.config['general' + p],
    a = s.art[p],
    pat = objective(s);
  const last = s.lastMove[p],
    live =
      s.config.arts &&
      last &&
      cl &&
      last.shapeClass !== cl &&
      shared(last.cells.slice(0, 5), move.slice(0, 5)) === 4;
  if ($('playbar')) show('playbar', film);
  stage.classList.toggle('finished', end || film);
  stage.classList.toggle('shifting', shift);
  stage.classList.toggle('tutorial', !!lesson);
  stage.dataset.side = p;
  txt('turn-label', t('Turn ', 'Ход ') + (edit ? s.turn : h?.turn || 0) + ' / ' + s.config.maxTurns);
  txt('phase-badge', stages[phase]);
  HUD('A');
  HUD('B');
  const targets = (lesson || hint) && edit ? target().filter((c) => !shared(move, [c])) : [];
  draw(s, p, move, other, targets, phase, cl);
  spirits(s, p, phase, cl, enemy);
  stage.classList.toggle('compact', !!s.config.blitz);
  show('hint', edit && !!task && !lesson);
  txt('hint', hint ? t('Hide hint', 'Скрыть') : t('Hint', 'Подсказка'));
  if (task && (lesson || hint) && shift && edit && lift < 0)
    for (const c of move)
      if (!shared([c], target())) one('[data-q="' + c.q + '"][data-r="' + c.r + '"]').classList.add('liftme');
  show('pattern', edit && !lesson && s.config.generals && !s.spent[p]);
  show('skill', edit && s.config.generals && !lesson);
  $('pattern').innerHTML = mini(pat.sample) + t('Seal', 'Печать');
  $('pattern').classList.toggle('matched', info.classification?.shapeName === pat.code);
  $('skill').disabled = locked || a.seals < 3 || s.spent[p];
  $('skill').setAttribute('aria-pressed', String(skill));
  txt('skill', skills[g] + '  ' + (s.spent[p] ? '✓' : a.seals + '/3'));
  $('skill').title = detail(g);
  const next = weather(s, s.turn + 1),
    current = weather(s),
    chain = s.chain[p].map(shape).join(' + ');
  const tie = shared(original, other) > 0;
  txt(
    'chain',
    !edit
      ? h
        ? asText(h)
        : ''
      : lesson
        ? t('Spear › Shield › Pincer › Spear', 'Копьё › Щит › Клещи › Копьё')
        : shift
          ? enemy
            ? t('Rival · ', 'Враг · ') + shape(enemy)
            : t('Fog', 'Туман')
          : next
            ? t('Next · ', 'Далее · ') + events[next]
            : current
              ? events[current]
              : chain && s.config.combos
                ? chain
                : t('Keep 2 forts or score ', 'Два дома или ') + s.config.vpToWin + t(' points', ' очк.'),
  );
  let tip = t('Draw 5 touching your territory', 'Соедини 5 клеток у своей земли');
  if (shift)
    tip =
      lift >= 0
        ? t('Place the lifted hex', 'Поставь снятую клетку')
        : t('Move one hex or hold', 'Перенеси клетку или оставь строй');
  if (lesson && edit)
    tip = !shift
      ? t('Follow the five dots from blue to the crown.', 'Пройди по пяти меткам от синих домов до короны.')
      : lift < 0
        ? t('Pincers beat your spear. Lift the flashing hex.', 'Клещи бьют копьё. Сними мигающую клетку.')
        : t('Place the hex on the dotted mark to form a shield.', 'Поставь клетку на метку, чтобы собрать щит.');
  const readyText = shift
    ? tie && enemy
      ? t('Counter with ', 'Ответь фигурой ') + shape(CLASS_META[enemy].losesTo)
      : t('Shapes revealed', 'Фигуры открыты')
    : t('Ready to lock in', 'Можно подтверждать');
  let feedback = valid ? readyText : tip;
  if (lesson && edit && !valid)
    feedback = shift
      ? lift < 0
        ? t('Remove the bottom hex', 'Сними нижнюю клетку')
        : t('Close the triangle', 'Замкни треугольник')
      : t('Start at your blue line', 'Начни от синей линии');
  if (!info.valid && move.length >= 5)
    feedback =
      info.reason === 'NOT_ANCHORED'
        ? t('Touch your own land', 'Коснись своей земли')
        : t('Join all hexes', 'Соедини все клетки');
  if (lesson && valid)
    tip = shift
      ? t(
          'Shield beats pincers. Confirm to claim the crown!',
          'Щит побеждает клещи. Подтверди ход и забери корону!',
        )
      : t('Lock in your spear to reveal the rival.', 'Подтверди копьё, чтобы открыть ход соперника.');
  if (lesson && valid) feedback = t('Good. Confirm your choice.', 'Готово. Подтверди ход.');
  if (task && !lesson && edit && valid) feedback = t('Resolve this move', 'Проверить ход');
  if (locked) feedback = t('Waiting for rival…', 'Ждём соперника…');
  txt('cell-count-badge', edit ? move.length + '/' + (advanced || move.length === 6 ? 6 : 5) : '✓');
  txt(
    'live-class-badge',
    edit
      ? cl
        ? move.length === 6
          ? legend[cl]
          : shape(cl)
        : shift
          ? stages.shift
          : t('Formation', 'Строй')
      : shape(h?.['class' + p]),
  );
  txt(
    'triangle-hint',
    cl
      ? t('Beats ', 'Побеждает ') + shape(CLASS_META[cl].beats)
      : edit
        ? t('Five linked hexes', 'Пять клеток')
        : stages[phase],
  );
  txt('validity-msg', edit ? notice || feedback : stages[phase]);
  const matches = info.classification?.shapeName === pat.code && s.config.arts;
  txt(
    'passive-preview-msg',
    !edit
      ? summarize(h, p)
      : advanced && move.length === 5
        ? t('Add a sixth hex · ', 'Добавь шестую · ') + legend[cl]
        : live
          ? bonus.living
          : matches && s.config.generals
            ? bonus.pattern + '  ◆'
            : shift && enemy && cl && shared(move, other)
              ? CLASS_META[cl].beats === enemy
                ? t('Favorable clash', 'Преимущество')
                : cl === enemy
                  ? t('Support decides', 'Решает поддержка')
                  : t('At risk', 'Угроза')
              : locked
                ? ''
                : t('Tap again to erase', 'Повторный клик стирает'),
  );
  let line = edit ? tip : summarize(h, p) || t('Territory secured', 'Земля захвачена');
  if (!lesson && edit && !shift)
    line = next
      ? t('Next turn · ', 'Следующий ход · ') +
        events[next] +
        (next !== 'eclipse' ? t(' · Watch the ! marks', ' · Следи за метками !') : '')
      : t('Spear › Shield › Pincer › Spear', 'Копьё › Щит › Клещи › Копьё');
  if (!lesson && edit && !shift && !next && s.turn === 1)
    line = t(
      'Link five hexes to your land. Capture the crown for +2.',
      'Соедини пять клеток у своей земли. Корона даёт +2.',
    );
  if (!lesson && edit && !shift && !next && Object.keys(a.xp).some((c) => a.xp[c] === 2 && !a.used[c]))
    line =
      t('Sixth hex ready · ', 'Шестая клетка · ') +
      Object.keys(a.xp)
        .filter((c) => a.xp[c] === 2 && !a.used[c])
        .map(shape)
        .join(' / ');
  if (end)
    line = lesson
      ? t('Training complete · Three classes, one living shape', 'Урок пройден · Три класса, один живой строй')
      : s.winReason === 'BASE_BREACH'
        ? t('Two keeps breached', 'Прорыв двух домов')
        : s.winReason?.endsWith('TILES')
          ? t('Decided by territory', 'Победа по территории')
          : t('Final score', 'Итог') + '  ' + s.vp.A + '  /  ' + s.vp.B;
  if (s.config.blitz && edit && !shift) txt('chain', t('Blitz · Most points wins', 'Блиц · Победа по очкам'));
  if (task) {
    if (edit) {
      txt(
        'chain',
        lesson
          ? t('Spear › Shield › Pincer › Spear', 'Копьё › Щит › Клещи › Копьё')
          : t(...task.name) + ' · ' + shape(enemy),
      );
      line = lesson ? tip : t(...task.goal);
    }
    if (end) {
      line = lesson
        ? t(
            'One hex changed the clash. Your shield holds the crown.',
            'Одна клетка изменила исход боя. Щит удержал корону.',
          )
        : s.winner === p
          ? t('Solved · ', 'Решено · ') + t(...task.name)
          : t(...task.goal);
    }
  }
  if (end && won.length) line += ' · ' + t('Unlocked', 'Получено') + ' · ' + won.join(' / ');
  txt('reveal-text', line);
  $('reveal-text').classList.toggle('stamp', !edit && !!h?.art[p]?.length);
  show('btn-clear', edit);
  show('btn-lock-in', edit);
  $('btn-clear').disabled = locked;
  $('btn-lock-in').disabled = locked || !valid;
  txt('btn-clear', shift ? t('Reset', 'Вернуть') : t('Clear', 'Сбросить'));
  txt(
    'btn-lock-in',
    locked
      ? '✓'
      : shift
        ? shared(move, original) === original.length
          ? t('Hold', 'Оставить')
          : t('Shift', 'Сдвиг')
        : t('Lock in', 'Подтвердить'),
  );
  show('banner', end && !task);
  show('more-tasks', end && !!task && !lesson);
  show('btn-rematch', end);
  $('btn-rematch').disabled = false;
  txt(
    'btn-rematch',
    lesson ? t('Play solo', 'Начать бой') : task ? t('Retry', 'Повторить') : t('Rematch', 'Ещё бой'),
  );
  show('next-stage', end && !task && !lesson && mode === 'campaign' && s.winner === p && province < 4);
  one('footer [data-review]').hidden = !end || !!task;
  show('victory', end);
  if (end)
    $('victory').innerHTML =
      '<svg><use href="#flag"/></svg><b>' +
      (lesson
        ? t('Trained', 'Успех')
        : task
          ? s.winner === p
            ? t('Solved', 'Решено')
            : t('Retry', 'Ещё раз')
          : s.winner === 'DRAW'
            ? t('Draw', 'Ничья')
            : s.winner === p
              ? t('Victory', 'Победа')
              : t('Defeat', 'Поражение')) +
      '</b>';
  if (film) playback();
}
bind('pattern', () =>
  popup(
    t('Seal of the turn', 'Печать хода'),
    '<div class="large">' +
      mini(objective(s).sample) +
      '</div><p>' +
      more(objective(s).shapeClass) +
      '</p><p>' +
      guide[5] +
      '</p><p>' +
      guide[4] +
      '</p>',
  ),
);
bind('next-stage', () => {
  province++;
  solo();
});
bind('btn-rematch', () => {
  if (conn) {
    conn.send({ type: 'REMATCH' });
    $('btn-rematch').disabled = true;
    txt('btn-rematch', t('Waiting…', 'Ждём…'));
    return;
  }
  if (task && !lesson) return startTask(task.id, { mirror: task.mirror, n: s.config.daily });
  if (lesson) mode = 'solo';
  solo(false, botFallback);
});
function playback() {
  let controls = $('playbar');
  if (!controls) {
    controls = document.createElement('div');
    controls.id = 'playbar';
    one('footer .actions').append(controls);
    controls.innerHTML =
      button('backframe', '◀') +
      button('runfilm', '▷') +
      '<input id="frame" type="range" min="0" value="0">' +
      button('forwardframe', '▶') +
      button('exitfilm', t('Close', 'Закрыть'));
    bind('backframe', () => seek(index - 1));
    bind('forwardframe', () => seek(index + 1));
    $('frame').oninput = (e) => seek(+e.target.value);
    bind('runfilm', () => {
      if (auto) {
        clearInterval(auto);
        auto = null;
        txt('runfilm', '▷');
        return;
      }
      if (index === frames.length - 1) seek(0);
      txt('runfilm', 'Ⅱ');
      auto = setInterval(() => {
        if (index === frames.length - 1) {
          clearInterval(auto);
          auto = null;
          txt('runfilm', '▷');
        } else seek(index + 1);
      }, 1200);
    });
    bind('exitfilm', () => {
      if (conn || duel) {
        clearInterval(auto);
        replaying = false;
        controls.hidden = true;
        s = frames.at(-1);
        phase = 'end';
        render();
      } else menu();
    });
  }
  controls.hidden = false;
  $('frame').max = frames.length - 1;
  $('frame').value = index;
}
function seek(i) {
  index = Math.min(frames.length - 1, Math.max(0, i));
  s = frames[index];
  render();
  tick();
}
for (const b of all('[data-review]'))
  b.onclick = () => {
    if (!record) return;
    clearSpirits();
    enter();
    replaying = true;
    phase = 'replay';
    p = record.p;
    side = getOpponent(p);
    lesson = record.config.lesson;
    move = [];
    original = [];
    other = [];
    auto = null;
    frames = [initial(record.config)];
    for (const h of record.history) {
      const frame = resolveTurn(frames.at(-1), h.moveA, h.moveB, { A: !!h.skills.A, B: !!h.skills.B }).nextState;
      frame.history.at(-1).shifted = h.shifted;
      frames.push(frame);
    }
    seek(0);
    txt('runfilm', '▷');
  };
const params = new URLSearchParams(location.search);
if (params.has('room')) {
  mode = 'duo';
  net = params.get('net') === 'broadcast' ? 'broadcast' : 'ws';
  code.value = params.get('room').slice(0, 4);
  refresh();
  online();
} else refresh();
