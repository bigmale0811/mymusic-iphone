// 跟唱畫面：正在唱的那句在中間，由左到右變色。拖動歌詞選一句，點一下從那句前 1.5 秒開始唱。
import {lineAt, progressAt} from './lrc.js';

const GAP = 58, $ = id => document.getElementById(id);
const canvas = document.createElement('canvas').getContext('2d');
/** 太長的句子縮小字級，讓一句保持在一行。 */
function fit(text, size, weight, room) {
  canvas.font = `${weight} ${size}px system-ui, -apple-system, "PingFang TC", "Noto Sans CJK TC", sans-serif`;
  const width = canvas.measureText(text).width * 1.02;
  return width > room ? Math.max(13, size * room / width) : size;
}

export class LyricsStage {
  #lyrics = null; #index = -2; #frame = 0; #browsing = false; #settle = 0; #rows = []; #auto = 0; #lock = null;
  offset = 0;

  constructor({position, duration, seek}) {
    Object.assign(this, {position, duration, seek});
    this.view = $('lyrics'); this.list = $('lyrics-lines'); this.note = $('lyrics-note'); this.pick = $('lyrics-pick');
    const touch = () => { this.#touched = true; };
    for (const name of ['touchstart', 'pointerdown', 'wheel']) this.view.addEventListener(name, touch, {passive: true});
    this.view.addEventListener('scroll', () => this.#scrolled(), {passive: true});
    this.list.addEventListener('click', event => {
      const row = event.target.closest('[data-line]');
      if (!row || !this.#browsing) return;
      this.#stopBrowsing();
      this.seek(Math.max(0, this.#lyrics.lines[Number(row.dataset.line)].time - this.offset - 1.5));
    });
    addEventListener('resize', () => { if (this.#frame) { this.#layout(); this.#index = -2; } });
  }
  #touched = false;

  show(lyrics) { this.#lyrics = lyrics.lines.length ? lyrics : null; this.message(this.#lyrics ? '' : '沒有歌詞'); if (this.#lyrics) this.#layout(); }
  message(text) {
    if (text) { this.#lyrics = null; this.#rows = []; this.list.replaceChildren(); }
    this.#stopBrowsing(); this.#index = -2;
    $('lyrics-message').textContent = text; $('lyrics-message').hidden = !text;
    this.note.textContent = '';
  }

  open() {
    this.#layout(); this.#index = -2;
    const step = () => { this.#draw(); this.#frame = requestAnimationFrame(step); };
    cancelAnimationFrame(this.#frame); step();
    this.keepAwake();
  }
  close() { cancelAnimationFrame(this.#frame); this.#frame = 0; this.#stopBrowsing(); this.#lock?.release().catch(() => {}); this.#lock = null; }
  /** 跟唱時不要讓手機自動鎖屏；切到別的 App 再回來要重新要求。 */
  async keepAwake() { if (this.#frame && document.visibilityState === 'visible') try { this.#lock = await navigator.wakeLock?.request('screen'); } catch { /* 省電模式會拒絕 */ } }

  #layout() {
    if (!this.#lyrics || !this.view.clientWidth) return;
    const room = this.view.clientWidth - 32;
    this.#rows = this.#lyrics.lines.map(({text}, i) => {
      const row = document.createElement('div'), words = document.createElement('span');
      row.className = 'line'; row.dataset.line = i; words.textContent = text || '♪';
      row.style.setProperty('--small', fit(words.textContent, 19, 400, room) + 'px');
      row.style.setProperty('--large', fit(words.textContent, 28, 700, room) + 'px');
      row.append(words); return row;
    });
    this.list.style.paddingTop = this.view.clientHeight * 0.42 - GAP / 2 + 'px';
    this.list.style.paddingBottom = this.view.clientHeight * 0.58 - GAP / 2 + 'px';
    this.list.replaceChildren(...this.#rows);
  }

  #scrolled() {
    if (!this.#touched || !this.#rows.length) return;
    this.#browsing = true; this.view.classList.add('browsing');
    const at = Math.max(0, Math.min(this.#rows.length - 1, Math.round(this.view.scrollTop / GAP)));
    this.#rows.forEach((row, i) => row.classList.toggle('picked', i === at));
    const time = this.#lyrics.lines[at].time;
    this.pick.textContent = `▶ ${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, '0')}`;
    clearTimeout(this.#settle); this.#settle = setTimeout(() => this.#stopBrowsing(), 5000);
  }
  #stopBrowsing() { clearTimeout(this.#settle); this.#browsing = this.#touched = false; this.view.classList.remove('browsing'); this.#index = -2; }

  #draw() {
    if (!this.#lyrics) return;
    const {lines, synced} = this.#lyrics, now = this.position() + this.offset, index = lineAt(lines, now);
    if (index !== this.#index) {
      const first = this.#index === -2;
      this.#rows.forEach((row, i) => { row.classList.toggle('now', i === index); row.style.opacity = i === index ? 1 : Math.max(0.3, 1 - Math.abs(i - Math.max(0, index)) * 0.18); });
      this.#index = index;
      if (!this.#browsing) { this.#touched = false; this.view.scrollTo({top: Math.max(0, index) * GAP, behavior: first ? 'instant' : 'smooth'}); }
    }
    this.#rows[index]?.style.setProperty('--sung', (synced ? progressAt(lines, index, now, this.duration()) : 1) * 100 + '%');
    const until = lines[0].time - now;
    const note = this.#browsing ? '拖動選一句，點一下從那句開始唱' : index < 0 ? (until > 1 ? `前奏  ${Math.ceil(until)} 秒後開始` : '● ● ●') : synced ? '' : '這份歌詞沒有時間軸，捲動速度是估計的';
    if (this.note.textContent !== note) this.note.textContent = note;
  }
}
