// YouTube：用使用者自己的金鑰搜尋，用官方的嵌入播放器播。
//
// 照 YouTube 的規定：播放器至少 200×200、不能被蓋住、不能在背景播、不取出聲音；查到的資料最多留 30 天。
// 金鑰只存在這支手機的 localStorage，只會傳給 Google。不要寫進紀錄或錯誤訊息。
const API = 'https://www.googleapis.com/youtube/v3/', KEY = 'mymusic-youtube-key', CACHE = 'mymusic-youtube-cache', DAY = 86400000;
const PREFIX = 'yt:';
export const isVideo = id => !!id?.startsWith(PREFIX);
export const songIdOf = video => PREFIX + video;
export const thumbOf = song => `https://i.ytimg.com/vi/${song.video}/mqdefault.jpg`;
export const siteRule = () => location.origin + '/*';

export const keyStore = {
  get: () => localStorage.getItem(KEY) || '', set: value => localStorage.setItem(KEY, value), clear: () => { localStorage.removeItem(KEY); localStorage.removeItem(CACHE); },
};

/** 單支影片的網址或分享連結。不是就回空字串。 */
export function videoOf(text) {
  const raw = (text || '').trim(), link = /https?:\/\/[^\s<>]+/i.exec(raw)?.[0] || (/^(?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be)\//i.test(raw) ? 'https://' + raw : '');
  let url; try { url = new URL(link); } catch { return ''; }
  const host = url.hostname.toLowerCase();
  const id = host === 'youtu.be' ? url.pathname.slice(1).replace(/\/$/, '') : host === 'youtube.com' || host.endsWith('.youtube.com') ? url.searchParams.get('v') || /^\/(?:shorts|live|embed)\/([^/]+)/.exec(url.pathname)?.[1] : '';
  return /^[\w-]{11}$/.test(id || '') ? id : '';
}
export function secondsOf(value) {
  const found = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value || ''); if (!found) return 0;
  const [days, hours, minutes, seconds] = found.slice(1).map(part => Number(part) || 0); return ((days * 24 + hours) * 60 + minutes) * 60 + seconds;
}

/** kind：key＝要改金鑰設定，quota＝今天用完了，other＝等一下再試。 */
export class YoutubeProblem extends Error { constructor(message, kind = 'other') { super(message); this.kind = kind; } }
/** 次數在美國太平洋時間的午夜重算，換成手機的時間。 */
export function resetTime(now = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: 'numeric', minute: 'numeric'}).formatToParts(now).map(part => [part.type, Number(part.value)]));
  return new Date((Math.floor(now / 60000) + 1440 - parts.hour * 60 - parts.minute) * 60000);
}
export function explain(status, body, site = '') {
  const error = body?.error || {}, details = error.details || [], reasons = [...(error.errors || []), ...details].map(item => item.reason).filter(Boolean), has = (...names) => names.some(name => reasons.includes(name));
  if (has('API_KEY_INVALID', 'keyInvalid', 'API_KEY_EXPIRED') || status === 400 && /api key/i.test(error.message)) return new YoutubeProblem('YouTube 金鑰不對，請重新複製一次', 'key');
  if (has('API_KEY_HTTP_REFERRER_BLOCKED', 'ipRefererBlocked')) return new YoutubeProblem(`這組金鑰沒有允許這個網站。網站限制要填 ${site}`, 'key');
  if (has('API_KEY_SERVICE_BLOCKED')) return new YoutubeProblem('這組金鑰的 API 限制沒有選 YouTube Data API v3', 'key');
  if (has('SERVICE_DISABLED', 'accessNotConfigured')) return new YoutubeProblem('Google 專案還沒啟用 YouTube Data API v3', 'key');
  const perDay = details.some(item => /\/d\/|per ?day/i.test(JSON.stringify(item.metadata || {})));
  if (has('quotaExceeded', 'dailyLimitExceeded') || perDay) return new YoutubeProblem(`今天的 YouTube 搜尋次數用完了，${resetTime().toLocaleTimeString('zh-TW', {hour: 'numeric', minute: '2-digit'})} 後恢復。貼影片網址還是可以播`, 'quota');
  if (status === 429 || has('rateLimitExceeded', 'userRateLimitExceeded', 'RATE_LIMIT_EXCEEDED')) return new YoutubeProblem('搜尋得太快，等一分鐘再試');
  if (status === 401 || status === 403) return new YoutubeProblem('YouTube 不接受這組金鑰，請檢查金鑰設定', 'key');
  return new YoutubeProblem(`YouTube 暫時沒有回應（${status}），請再試一次`);
}

async function ask(path, params, {key = keyStore.get(), fetcher = fetch} = {}) {
  if (!key) throw new YoutubeProblem('還沒有設定 YouTube 金鑰', 'key');
  let response;
  try { response = await fetcher(API + path + '?' + new URLSearchParams({...params, key}), {signal: AbortSignal.timeout?.(15000)}); }
  catch { throw new YoutubeProblem('連不上 YouTube，請確認網路'); }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw explain(response.status, body, siteRule());
  return body;
}
/** 影片資料：歌名、頻道、長度。查不到的（已移除、私人、不讓別的 App 播）不會回來。 */
export async function detailsOf(videos, options) {
  const found = new Map();
  for (let i = 0; i < videos.length; i += 50) {
    const body = await ask('videos', {part: 'snippet,contentDetails,status', id: videos.slice(i, i + 50).join(','), maxResults: 50}, options);
    for (const {id, snippet, contentDetails, status} of body.items || []) if (status?.embeddable !== false && snippet?.liveBroadcastContent !== 'upcoming')
      found.set(id, {id: songIdOf(id), video: id, title: snippet.title, artist: snippet.channelTitle || '', channel: snippet.channelTitle || '', album: '', size: 0, duration: secondsOf(contentDetails?.duration), fetched: Date.now()});
  }
  return found;
}
/** 測試金鑰，用的是每天一萬點的那一份，不佔搜尋次數。 */
export const testKey = (key, options) => ask('videos', {part: 'id', id: 'M7lc1UVf-VE'}, {...options, key});

/** 搜尋一次用掉每天 100 次裡的一次，所以同樣的關鍵字一天內直接用上次的結果。 */
export async function searchVideos(text, options) {
  const query = text.trim().replace(/\s+/g, ' ').slice(0, 100), name = query.toLowerCase();
  let saved = []; try { saved = JSON.parse(localStorage.getItem(CACHE)) || []; } catch {}
  saved = saved.filter(entry => Date.now() - entry.at < DAY);
  const old = saved.find(entry => entry.name === name); if (old) return old.songs;
  const body = await ask('search', {part: 'snippet', type: 'video', q: query, maxResults: 50, videoEmbeddable: 'true', videoSyndicated: 'true', regionCode: 'TW', relevanceLanguage: 'zh-Hant'}, options);
  const ids = [...new Set((body.items || []).map(item => item.id?.videoId).filter(Boolean))], details = ids.length ? await detailsOf(ids, options) : new Map();
  const songs = ids.map(id => details.get(id)).filter(Boolean);
  try { localStorage.setItem(CACHE, JSON.stringify([{name, at: Date.now(), songs}, ...saved].slice(0, 20))); } catch { localStorage.removeItem(CACHE); }
  return songs;
}

// ---- 播放器 ----
let api;
/** YouTube 的播放器程式。先載入好，點歌的當下才能馬上播。 */
export function loadApi() {
  api ??= new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    const script = document.createElement('script'), fail = () => { clearTimeout(timer); api = null; script.remove(); reject(Error('連不上 YouTube，請確認網路')); }, timer = setTimeout(fail, 20000);
    window.onYouTubeIframeAPIReady = () => { clearTimeout(timer); resolve(window.YT); };
    script.src = 'https://www.youtube.com/iframe_api'; script.onerror = fail; document.head.append(script);
  });
  return api;
}
const TROUBLE = {2: '影片網址不對', 5: '這支影片在這裡播不出來', 100: '這支影片已移除或設為私人', 101: '不能在 MyMusic 裡播，可以按「⋯」到 YouTube 開啟', 150: '不能在 MyMusic 裡播，可以按「⋯」到 YouTube 開啟', 153: 'YouTube 認不出 MyMusic 的網址，請重新打開 MyMusic'};

export class Tube {
  video = ''; duration = 0;
  #player = null; #ready = false; #made = ''; #start = 0; #playing = false; #loading = false; #sample = 0; #at = 0; #poll = 0; #hint = 0;
  // Player 會接上這些
  onplaying = () => {}; onpaused = () => {}; onended = () => {}; onfailed = () => {}; onblocked = () => {}; ontime = () => {}; onslow = () => {};

  constructor(host) { this.host = host; }
  get active() { return !!this.video; }
  get position() { return this.#loading ? this.#start : this.#sample + (this.#playing ? Math.min(1, (performance.now() - this.#at) / 1000) : 0); }

  load(video, seconds = 0) {
    this.video = video; this.duration = 0; this.#start = this.#sample = seconds; this.#playing = false; this.#loading = true; this.#show(true);
    clearTimeout(this.#hint); this.#hint = setTimeout(() => { if (this.video === video && this.#loading) this.onslow(); }, 6000);
    if (this.#ready) return this.#open();
    if (this.#player) return;                 // 播放器還在準備，好了會播最後選的那支
    loadApi().then(YT => {
      if (this.#player || !this.video) return;
      this.#made = this.video; this.host.replaceChildren(document.createElement('div'));
      this.#player = new YT.Player(this.host.firstChild, {width: '100%', height: '100%', videoId: this.video,
        playerVars: {autoplay: 1, playsinline: 1, rel: 0, start: Math.floor(this.#start), origin: location.origin, hl: 'zh-TW'},
        events: {
          onReady: () => { this.#ready = true; if (!this.video) this.#player.stopVideo(); else if (this.video !== this.#made) this.#open(); else this.#player.playVideo(); },
          onStateChange: event => this.#changed(event.data),
          onAutoplayBlocked: () => { if (this.video) { clearTimeout(this.#hint); this.onblocked(); } },
          onError: event => { if (this.video) { this.#playing = this.#loading = false; clearTimeout(this.#hint); this.onfailed({code: event.data, message: TROUBLE[event.data] || '這支影片播不出來'}); } },
        }});
    }).catch(error => { if (this.video) { this.#loading = false; this.onfailed({message: error.message, offline: true}); } });
  }
  #open() { this.#player.loadVideoById({videoId: this.video, startSeconds: this.#start}); }
  play() { if (this.#ready) this.#player.playVideo(); }
  pause() { if (this.#ready) this.#player.pauseVideo(); }
  seek(seconds) { this.#sample = seconds; this.#at = performance.now(); if (this.#loading) this.#start = seconds; if (this.#ready) this.#player.seekTo(seconds, true); }
  /** 換成匯入的歌或停止時收起來，播放器留著下次用。 */
  stop() { if (!this.video) return; this.video = ''; this.#playing = this.#loading = false; clearTimeout(this.#hint); clearInterval(this.#poll); if (this.#ready) this.#player.stopVideo(); this.#show(false); }
  /** 影片名稱，貼網址而沒有金鑰時用。這不是文件裡保證的功能，拿不到就算了。 */
  info() { try { const data = this.#player.getVideoData(); return data.video_id === this.video && data.title ? {title: data.title, artist: data.author || ''} : null; } catch { return null; } }

  #show(on) { this.host.hidden = !on; document.body.classList.toggle('tube', on); }
  #read() { try { const now = this.#player.getCurrentTime(); if (Number.isFinite(now) && now !== this.#sample) { this.#sample = now; this.#at = performance.now(); } this.duration = this.#player.getDuration() || this.duration; } catch {} }
  #changed(state) {
    if (!this.video) return;
    if (state === 1) {
      this.#loading = false; this.#playing = true; this.#at = performance.now(); clearTimeout(this.#hint); this.#read(); clearInterval(this.#poll); this.#poll = setInterval(() => { this.#read(); this.ontime(); }, 250); this.onplaying();
    } else if (state === 2 || state === 0) {
      if (this.#loading) return;              // 上一支影片留下來的
      this.#read(); this.#playing = false; clearInterval(this.#poll); this.ontime(); state ? this.onpaused() : this.onended();
    } else if (state === 3) { this.#read(); this.#playing = false; }
  }
}
