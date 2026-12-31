// 播放引擎。整個 App 只用一個 <audio>，因為 iPhone 鎖屏時只讓「正在出聲的那一個」繼續。
//
// 鎖屏接下一首：iOS 的主畫面 App 在背景播完一首（ended）後，會收掉音訊、不讓網頁再開始播（WebKit 261858）。
// 所以還有下一首時不讓歌真的播完：先設 loop，快到結尾時直接換歌；萬一沒趕上、歌繞回開頭，也馬上換過去。
// 下一首的檔案會提早讀好，換歌當下不必等。
//
// 清單裡可以混著 YouTube 影片，由 Tube 播。影片不能在背景播，所以鎖屏時接下一首會跳過影片，接下一首匯入的歌。
import {isVideo} from './youtube.js';

export function shuffled(count, first = -1, avoidFirst = -1, random = Math.random) {
  const rest = Array.from({length: count}, (_, i) => i).filter(i => i !== first);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  if (first < 0 && rest.length > 1 && rest[0] === avoidFirst) [rest[0], rest[1]] = [rest[1], rest[0]];
  return first >= 0 ? [first, ...rest] : rest;
}
const inOrder = count => Array.from({length: count}, (_, i) => i);

export class Player {
  ids = []; order = []; at = -1; source = '';
  repeat = 'off'; shuffle = false;
  wanted = false;      // 使用者想要它在播
  resume = 0;          // 載入後要跳到的秒數
  #urls = new Map(); #token = 0; #next = null; #spare = null; #failures = 0; #last = 0; #timer = 0; #switching = false;

  /** load(id) 回傳 Blob；changed() 更新畫面；failed(id, error) 提示；log(事件) 寫測試紀錄。 */
  constructor(audio, tube, {load, changed, failed, log = () => {}, hidden = () => document.hidden}) {
    Object.assign(this, {audio, tube, load, changed, failed, log, hidden});
    audio.addEventListener('timeupdate', () => { this.#watch(); });
    audio.addEventListener('loadedmetadata', () => {
      if (this.resume > 0 && Number.isFinite(audio.duration)) audio.currentTime = Math.min(this.resume, Math.max(0, audio.duration - 1));
      this.resume = 0;
    });
    audio.addEventListener('playing', () => { this.#failures = 0; this.#switching = false; this.wanted = true; this.log('playing'); this.changed(); });
    audio.addEventListener('pause', () => {
      if (this.#switching || audio.ended || this.onTube) return;
      this.wanted = false; this.log('pause'); this.changed();   // 來電、拔耳機也會走到這裡
    });
    audio.addEventListener('ended', () => {
      if (this.onTube) return;
      this.log('ended'); this.#finish();
    });
    audio.addEventListener('error', () => {
      if (!audio.getAttribute('src') || this.onTube) return;
      this.#switching = false; this.wanted = false; this.log('error-' + audio.error?.code);
      this.failed(this.current, audio.error); this.changed();
    });
    tube.onplaying = () => { this.#failures = 0; this.resume = 0; this.wanted = true; this.log('yt-playing'); this.changed(); };
    tube.onpaused = () => { this.wanted = false; this.log('yt-pause'); this.changed(); };
    tube.onended = () => { this.log('yt-ended'); if (this.repeat !== 'one') return this.#finish(); tube.seek(0); tube.play(); };
    tube.onblocked = () => { this.wanted = false; this.log('yt-blocked'); this.failed(this.current, {name: 'TubeBlocked'}); this.changed(); };
    tube.onfailed = error => {
      this.log('yt-error-' + (error.code || 'load')); this.failed(this.current, error); this.wanted = false;
      // 播不了的影片跳過；整份清單都播不了就停。沒有網路時不跳。
      const token = this.#token; this.changed();
      if (!error.offline && ++this.#failures < this.ids.length) setTimeout(() => { if (token === this.#token && !this.wanted) this.#advance('skip'); }, 1200);
    };
  }

  get current() { return this.ids[this.order[this.at]]; }
  get onTube() { return isVideo(this.current); }
  get duration() { if (this.onTube) return this.tube.duration; return Number.isFinite(this.audio.duration) ? this.audio.duration : 0; }
  get position() { return this.resume || (this.onTube ? this.tube.position : this.audio.currentTime) || 0; }

  play(ids, index = 0, source = '') {
    if (!ids.length) return;
    this.ids = [...ids]; this.source = source;
    this.order = this.shuffle ? shuffled(ids.length, index) : inOrder(ids.length);
    return this.#go({order: this.order, at: this.shuffle ? 0 : index}, {play: true});
  }

  /** 開 App 時恢復上次的歌，停在原位置。先把檔案讀好，按播放就能立刻出聲。 */
  restore({ids, order, at, source, position}) {
    this.ids = ids; this.source = source || '';
    this.order = order?.length === ids.length && new Set(order).size === ids.length && order.every(i => i >= 0 && i < ids.length) ? order : inOrder(ids.length);
    return this.#go({order: this.order, at: Math.min(Math.max(0, at | 0), ids.length - 1)}, {play: false, position});
  }

  toggle() { if (this.wanted) this.pause(); else return this.resumePlay(); }
  pause() { this.wanted = false; if (this.onTube) this.tube.pause(); else this.audio.pause(); this.changed(); }
  resumePlay() {
    if (!this.current) return;
    if (this.onTube) {
      if (!this.tube.active) return this.#go({order: this.order, at: this.at}, {play: true, position: this.position});
      this.wanted = true; this.tube.play(); return this.changed();
    }
    if (!this.audio.getAttribute('src') || this.audio.error) return this.#go({order: this.order, at: this.at}, {play: true, position: this.position});
    this.#start(); this.changed();
  }
  seek(seconds) {
    if (!this.current) return;
    const target = Math.max(0, this.duration ? Math.min(seconds, this.duration - 0.5) : seconds);
    clearTimeout(this.#timer); this.#timer = 0;
    this.#last = target;                     // 自己往回跳，不要當成繞回開頭
    if (this.onTube) { if (this.tube.active) { this.resume = 0; this.tube.seek(target); } else this.resume = target; }
    else if (this.audio.readyState) this.audio.currentTime = target; else this.resume = target;
    this.changed();
  }

  /** 手動下一首。已經是最後一首時回傳 false。 */
  next() { const plan = this.hidden() ? this.#spare : this.#next || this.#peek(); if (!plan) return false; this.#go(plan, {play: true}); return true; }
  previous() {
    if (this.position > 3 || this.at <= 0) return this.seek(0);
    let at = this.at - 1; while (this.hidden() && at >= 0 && isVideo(this.ids[this.order[at]])) at--;
    return at < 0 ? this.seek(0) : this.#go({order: this.order, at}, {play: true});
  }
  jump(index) { return this.#go({order: this.order, at: index}, {play: true}); }

  setRepeat(value) { this.repeat = value; this.#prepare(); this.changed(); }
  setShuffle(value) {
    this.shuffle = value;
    if (this.ids.length) {
      const now = this.order[this.at];
      this.order = value ? shuffled(this.ids.length, now) : inOrder(this.ids.length);
      this.at = value ? 0 : now;
      this.#prepare();
    }
    this.changed();
  }

  /** 歌單改了：保留正在播的歌和進度；正在播的歌被拿掉就換下一首。 */
  sync(ids) {
    if (ids.length === this.ids.length && ids.every((id, i) => id === this.ids[i])) return;
    const now = this.current, left = this.order.slice(this.at).map(i => this.ids[i]).find(id => ids.includes(id));
    if (!ids.length) return this.stop();
    const target = Math.max(0, ids.indexOf(left ?? ids[0])), old = this.order.map(i => this.ids[i]);
    this.ids = [...ids];
    if (this.shuffle) {
      const kept = old.filter(id => ids.includes(id)).map(id => ids.indexOf(id));
      this.order = [...kept, ...shuffled(ids.length).filter(i => !kept.includes(i))];
      this.at = this.order.indexOf(target);
    } else { this.order = inOrder(ids.length); this.at = target; }
    if (this.current !== now) return this.#go({order: this.order, at: this.at}, {play: this.wanted});
    this.#prepare(); this.changed();
  }
  stop() {
    this.#token++; clearTimeout(this.#timer);
    this.ids = []; this.order = []; this.at = -1; this.source = ''; this.wanted = false; this.#next = this.#spare = null; this.resume = 0; this.tube.stop();
    this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load(); this.#keep([]); this.changed();
  }

  /** 下一首在哪裡。localOnly：跳過 YouTube 影片。 */
  #peek(localOnly = false) {
    const fits = index => !localOnly || !isVideo(this.ids[index]);
    for (let at = this.at + 1; at < this.order.length; at++) if (fits(this.order[at])) return {order: this.order, at};
    if (this.repeat !== 'all' || !this.ids.length) return null;
    const order = this.shuffle ? shuffled(this.ids.length, -1, this.order[this.at]) : this.order, at = order.findIndex(fits);
    return at < 0 ? null : {order, at};
  }

  async #url(id) {
    if (!this.#urls.has(id)) {
      const blob = await this.load(id);
      if (!blob) throw Error('找不到這首歌的檔案，請重新匯入');
      if (!this.#urls.has(id)) this.#urls.set(id, URL.createObjectURL(blob));
    }
    return this.#urls.get(id);
  }
  #keep(ids) { for (const [id, url] of this.#urls) if (!ids.includes(id)) { URL.revokeObjectURL(url); this.#urls.delete(id); } }

  /** 換到某一首。檔案已經讀好時整段同步完成，鎖屏時才接得上。 */
  #go(plan, {play, position = 0}) {
    const token = ++this.#token, id = this.ids[plan.order[plan.at]];
    clearTimeout(this.#timer); this.#timer = 0; this.#next = this.#spare = null; this.#last = 0;
    this.order = plan.order; this.at = plan.at; this.wanted = play; this.resume = position; this.#switching = true;
    if (isVideo(id)) {
      this.audio.loop = false; this.audio.pause(); this.#switching = false;
      if (play) this.tube.load(id.slice(3), position); else this.tube.stop();
      this.changed(); return this.#prepare();
    }
    this.tube.stop();
    const ready = url => {
      if (token !== this.#token) return;
      this.audio.src = url;
      this.audio.loop = this.repeat === 'one' || !!this.#peek(true);
      if (this.wanted) this.#start(); else { this.audio.load(); this.#switching = false; }
      this.changed();
      return this.#prepare();
    };
    if (this.#urls.has(id)) return ready(this.#urls.get(id));
    this.audio.pause(); this.changed();
    return this.#url(id).then(ready, error => {
      if (token !== this.#token) return;
      this.#switching = false; this.wanted = false; this.failed(id, error); this.changed();
    });
  }

  #start() {
    this.wanted = true;
    const token = this.#token;
    this.audio.play()?.catch(error => {
      if (token !== this.#token || error.name === 'AbortError') return;
      this.#switching = false; this.wanted = false; this.log('blocked-' + error.name);
      if (!this.audio.error) this.failed(this.current, error);
      this.changed();
    });
  }

  /** 決定下一首並先讀好。單曲循環交給 loop，不必換。#spare 是鎖屏時要接的那首。 */
  async #prepare() {
    const token = this.#token, one = this.repeat === 'one', idOf = plan => plan && this.ids[plan.order[plan.at]];
    const plan = one ? null : this.#peek(), spare = isVideo(idOf(plan)) ? this.#peek(true) : plan;
    this.#next = plan; this.#spare = spare; this.audio.loop = !this.onTube && (one || !!spare);
    const keep = () => this.#keep([this.current, idOf(this.#spare)].filter(Boolean));
    keep();
    if (spare) try { await this.#url(idOf(spare)); } catch { /* 換到那首時再提示 */ }
    if (token !== this.#token || this.#spare !== spare) keep();
  }

  #watch() {
    const {currentTime: now, duration} = this.audio, last = this.#last;
    this.#last = now;
    if (this.onTube || !this.#next || !this.wanted || !(duration > 1)) return;
    if (last > duration - 2 && now < last - 1) return this.#advance('wrapped');
    const left = duration - now;
    if (this.hidden()) { if (left < 0.3) this.#advance('early'); }
    else if (left < 0.4 && !this.#timer) {
      const token = this.#token;
      this.#timer = setTimeout(() => {
        this.#timer = 0;
        if (token === this.#token && this.wanted && !this.audio.paused) this.#advance('timed');
      }, Math.max(0, left * 1000 - 40));
    }
  }
  #advance(how) { const plan = this.hidden() ? this.#spare : this.#next; if (!plan) return false; this.log('next-' + how); this.#go(plan, {play: true}); return true; }
  #finish() { if (!this.#advance('ended')) { this.wanted = false; this.changed(); } }
}
