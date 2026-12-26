export function read(k, d) {
  try {
    return JSON.parse(localStorage.getItem('sw2-' + k)) ?? d;
  } catch {
    return d;
  }
}
export function save(k, v) {
  try {
    localStorage.setItem('sw2-' + k, JSON.stringify(v));
  } catch {}
}
export const ru = read('language', 'en') === 'ru',
  t = (en, ruText) => (ru ? ruText : en);
document.documentElement.lang = ru ? 'ru' : 'en';
let enabled = read('sound', true),
  ctx,
  player,
  track = 'menu',
  unlocked = false;
export function music(name) {
  track = name;
  if (!unlocked || !enabled) return;
  if (player?.dataset.song !== track) {
    player?.pause();
    player = new Audio(globalThis.offlineAssets?.[name + '.mp3'] || './assets/' + name + '.mp3');
    player.dataset.song = name;
    player.loop = ['battle', 'menu'].includes(name);
    player.volume = 0.29;
  }
  player.play().catch(() => {});
}
function label() {
  for (const b of document.querySelectorAll('.audio')) {
    b.textContent = (enabled ? '♫  ' : '×  ') + t('Sound', 'Звук');
    b.setAttribute('aria-pressed', String(enabled));
  }
}
export function toggle() {
  enabled = !enabled;
  save('sound', enabled);
  if (enabled) {
    music(track);
    fx('stamp');
  } else player?.pause();
  label();
}
document.addEventListener('click', (e) => {
  if (e.target.closest('.audio')) toggle();
  else if (e.target.closest('button')) fx('tap');
});
function unlock() {
  if (unlocked) return;
  unlocked = true;
  music(track);
}
window.addEventListener('pointerdown', unlock, { once: true });
window.addEventListener('keydown', unlock, { once: true });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) player?.pause();
  else if (['menu', 'battle'].includes(track)) music(track);
});
label();
export function fx(kind) {
  if (!enabled || !window.AudioContext || !unlocked) return;
  ctx ??= new AudioContext();
  const t0 = ctx.currentTime;
  const gain = (v, d) => {
    let g = ctx.createGain();
    g.gain.setValueAtTime(v, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
    g.connect(ctx.destination);
    return g;
  };
  const tone = (freq, d, v, end = freq) => {
    const o = ctx.createOscillator();
    o.frequency.value = freq;
    o.frequency.exponentialRampToValueAtTime(end, t0 + d);
    o.connect(gain(v, d));
    o.start();
    o.stop(t0 + d);
  };
  if (kind === 'SHIELD') {
    tone(236, 0.42, 0.13, 78);
    tone(460, 0.26, 0.055, 181);
    return;
  }
  if (kind === 'SPEAR') {
    tone(102, 0.42, 0.12, 39);
    tone(280, 0.23, 0.05, 87);
  }
  if (kind === 'PINCER') {
    tone(780, 0.15, 0.035, 211);
    tone(436, 0.32, 0.05, 99);
  }
  if (kind === 'clang') {
    tone(82, 0.48, 0.21, 30);
    tone(340, 0.17, 0.046, 73);
  }
  if (kind === 'tick') return tone(930, 0.12, 0.064, 580);
  if (kind === 'tap') return tone(510, 0.075, 0.05, 160);
  const d = kind === 'brush' ? 0.12 : kind === 'stamp' ? 0.21 : 0.58;
  const sample = ctx.createBuffer(1, Math.floor(ctx.sampleRate * d), ctx.sampleRate);
  const a = sample.getChannelData(0);
  for (let i = 0; i < a.length; i++) a[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource(),
    bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = kind === 'stamp' ? 470 : 2100;
  bp.frequency.exponentialRampToValueAtTime(190, t0 + d);
  src.buffer = sample;
  src.connect(bp);
  bp.connect(gain(kind === 'brush' ? 0.105 : 0.29, d));
  src.start();
  if (kind === 'stamp' || kind === 'clang') tone(155, 0.32, 0.28, 44);
  if (kind === 'clang') for (const f of [1327, 2142, 3851]) tone(f, d, 0.047);
}
