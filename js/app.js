import {VERSION} from './version.js';
import {Player} from './player.js';
import {LyricsStage} from './karaoke.js';
import {allSongs, audioOf, addSong, saveSong, removeSong, lyricsOf, saveLyrics} from './library.js';
import {readTags} from './tags.js';
import {baseName, decodeText, looseName, parseLyrics} from './lrc.js';
import {guess, key} from './match.js';
import {accepted, findLyrics, SiteBusy} from './online.js';
import {Tube, YoutubeProblem, detailsOf, isVideo, keyStore, loadApi, searchVideos, siteRule, songIdOf, testKey, thumbOf, videoOf} from './youtube.js';
import {loadDictionary, looksSimplified, toTraditional} from './chinese.js';

const $ = id => document.getElementById(id), audio = $('audio'), content = $('content');
const PALETTES = [
  ['classic', '經典紅黑', '#0f0f0f', '#ff0033'], ['ocean', '海洋藍', '#0b1420', '#4da3ff'], ['forest', '森林綠', '#0c1510', '#4cc97a'], ['lavender', '薰衣草紫', '#13101c', '#b388ff'],
  ['sunset', '暖陽橘', '#17100b', '#ff9142'], ['gold', '黑金', '#080808', '#d9b44a'], ['light', '明亮白', '#ffffff', '#cc0029'], ['sakura', '櫻花粉', '#fff7f9', '#b81e56']];
const ICONS = {search: 'M10 2a8 8 0 1 0 4.9 14.3L21 22l1-1-5.7-6.1A8 8 0 0 0 10 2m0 2a6 6 0 1 1 0 12 6 6 0 0 1 0-12', heart: 'M12 21 3 12C-3 5 6-2 12 5c6-7 15 0 9 7z', playlist: 'M3 4h15v2H3zM3 10h15v2H3zM3 16h9v2H3zM16 14l7 5-7 5z', note: 'M9 3v11.6A3.8 3.8 0 1 0 11 18V8h8v6.6A3.8 3.8 0 1 0 21 18V3z', person: 'M12 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10M3 22v-3c0-7 18-7 18 0v3z', play: 'M8 4v16l12-8z', pause: 'M6 4h4v16H6zM14 4h4v16h-4z', more: 'M5 10a2 2 0 1 0 0 4 2 2 0 1 0 0-4M12 10a2 2 0 1 0 0 4 2 2 0 1 0 0-4M19 10a2 2 0 1 0 0 4 2 2 0 1 0 0-4', next: 'M5 4v16l11-8zM17 4h3v16h-3z', previous: 'M19 4v16L8 12zM4 4h3v16H4z', close: 'm6 4 6 6 6-6 2 2-6 6 6 6-2 2-6-6-6 6-2-2 6-6-6-6z'};
const TABS = [['songs', '歌曲', 'note'], ['favorites', '最愛', 'heart'], ['playlists', '播放清單', 'playlist'], ['profile', '個人', 'person']];
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
// 試看頁：放在 claude.ai 給人先看介面，不能上網找歌詞、不能裝到主畫面，開啟時放兩首示範歌。
const preview = document.documentElement.hasAttribute('data-preview');
const NO_COVER = './icons/icon-192.png';

// ---- 資料 ----
const read = (name, fallback) => { try { return JSON.parse(localStorage.getItem(name)) ?? fallback; } catch { return fallback; } };
const write = (name, value) => { try { localStorage.setItem(name, JSON.stringify(value)); } catch { notice('手機空間不夠，這次的變更沒有存下來'); } };
const state = {favorites: [], playlists: [], repeat: 'off', shuffle: false, palette: 'classic', sort: 'added', ...read('mymusic-state', {})};
// songs 有匯入的歌，也有 YouTube 影片（id 是 yt: 開頭）。影片只有收藏或放進歌單的才會存起來。
let songs = new Map(), tab = 'songs', openList = null, query = null, importing = null, waitingUpdate = null;
const covers = new Map();
const save = () => { write('mymusic-state', state); run(settleVideos); };
const mine = () => [...songs.values()].filter(song => !isVideo(song.id));
const known = ids => ids.filter(id => songs.has(id));
const playlist = id => state.playlists.find(p => p.id === id);
const sorted = () => {
  const list = mine(), by = {title: s => s.title, artist: s => s.artist + '\u0001' + s.title}[state.sort];
  return by ? list.sort((a, b) => by(a).localeCompare(by(b), 'zh-Hant-TW', {numeric: true})) : list.sort((a, b) => b.added - a.added || a.title.localeCompare(b.title, 'zh-Hant-TW', {numeric: true}));
};

// ---- 小工具 ----
function el(tag, text, css) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (css) node.className = css; return node; }
function icon(name) { const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS(svg.namespaceURI, 'path'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', ICONS[name]); svg.append(path); return svg; }
function setIcon(node, name, label) { if (node.dataset.icon !== name) { node.replaceChildren(icon(name)); node.dataset.icon = name; } if (label) node.setAttribute('aria-label', label); }
async function run(action) { try { await action(); } catch (error) { console.error(error); notice(error.message || '沒有完成，請再試一次'); } }
function button(label, action, css = 'secondary') { const node = el('button', label, css); node.type = 'button'; node.addEventListener('click', () => run(action)); return node; }
function iconButton(name, label, action) { const node = button('', action, 'icon'); setIcon(node, name, label); return node; }
const clock = seconds => `${Math.floor(Math.max(0, seconds || 0) / 60)}:${String(Math.floor(Math.max(0, seconds || 0) % 60)).padStart(2, '0')}`;
const megabytes = bytes => bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + ' GB' : Math.max(0.1, bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0) + ' MB';
let noticeTimer;
function notice(message) { const node = $('notice'); ($('sheet').open ? $('sheet') : $('karaoke').open ? $('karaoke') : $('player-sheet').open ? $('player-sheet') : document.body).append(node); node.textContent = message; clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { node.textContent = ''; }, 6000); }
function heading(title, ...actions) { const row = el('div', undefined, 'heading'); row.append(el('h1', title), ...actions); content.append(row); }
function empty(text) { const box = el('div', undefined, 'empty'); box.append(el('span', '♫', 'empty-symbol'), el('span', text)); return box; }

// ---- 播放測試紀錄：鎖屏問題只有真的 iPhone 看得到，靠這份紀錄找原因 ----
function log(event) { const list = read('mymusic-log', []); list.push([new Date().toLocaleTimeString('zh-TW', {hour12: false}), event, Math.round(player.position), document.hidden ? '背景' : '畫面']); write('mymusic-log', list.slice(-120)); }

// ---- 播放 ----
const tube = new Tube($('tube'));
const player = new Player(audio, tube, {
  load: async id => { const found = await audioOf(id); return found && new Blob([found.bytes], {type: found.type}); },
  changed: refreshPlayer, log,
  failed: (id, error) => notice(error?.name === 'TubeBlocked' ? '按一下影片上的播放鍵開始' : isVideo(id) ? `「${songs.get(id)?.title || 'YouTube 影片'}」：${error?.message || '播不出來'}` : error?.name === 'NotAllowedError' ? '再按一次播放，讓 iPhone 開始出聲' : error?.code ? `「${songs.get(id)?.title || '這首歌'}」播不出來，檔案格式可能不支援` : error?.message || '這首歌播不出來'),
});
tube.ontime = () => { refreshTime(); if (player.wanted) savePlayback(false); };
tube.onslow = () => notice('影片沒有開始的話，按一下影片上的播放鍵');
player.repeat = state.repeat; player.shuffle = state.shuffle;
if (navigator.audioSession) try { navigator.audioSession.type = 'playback'; } catch {}

function playSongs(ids, index, source) { if (!ids.length) return notice('這裡還沒有歌'); return player.play(ids, index, source); }
/** 正在播的清單改了，播放順序跟著改。 */
function syncQueue() {
  const list = player.source === 'favorites' ? state.favorites : player.source.startsWith('list:') ? playlist(player.source.slice(5))?.songs || [] : player.ids;
  if (player.ids.length) player.sync(known(list));
}
let lastSaved = 0, restored = false;
function savePlayback(force) {
  if (!restored) return;                   // 還沒讀回上次的歌，不要先把紀錄清掉
  if (!force && Date.now() - lastSaved < 5000) return;
  lastSaved = Date.now();
  if (player.current) write('mymusic-playing', {ids: player.ids, order: player.order, at: player.at, source: player.source, position: Math.floor(player.position)}); else write('mymusic-playing', null);
}
let shownSong = null;
function refreshPlayer() {
  const song = songs.get(player.current), playing = player.wanted;
  $('mini').hidden = !song; document.body.classList.toggle('has-mini', !!song);
  if (song) {
    const cover = coverOf(song);
    for (const name of ['mini', 'player']) { $(name + '-title').textContent = song.title; $(name + '-artist').textContent = song.artist || (isVideo(song.id) ? 'YouTube' : '未知歌手'); if ($(name + '-cover').getAttribute('src') !== cover) $(name + '-cover').src = cover; }
    $('queue-position').textContent = `${player.at + 1} / ${player.ids.length}`;
    const loved = state.favorites.includes(song.id); $('player-favorite').textContent = loved ? '♥ 已收藏' : '♡ 收藏';
  } else if ($('player-sheet').open) $('player-sheet').close();
  for (const name of ['mini-toggle', 'full-toggle']) setIcon($(name), playing ? 'pause' : 'play', playing ? '暫停' : '播放');
  $('karaoke-toggle').textContent = playing ? '暫停' : '播放';
  $('repeat').textContent = {off: '不循環', all: '全部循環', one: '單曲循環'}[player.repeat];
  $('shuffle').textContent = '隨機：' + (player.shuffle ? '開' : '關');
  $('repeat').classList.toggle('on', player.repeat !== 'off'); $('shuffle').classList.toggle('on', player.shuffle);
  for (const node of document.querySelectorAll('[data-song]')) node.classList.toggle('selected', node.dataset.song === song?.id);
  for (const node of document.querySelectorAll('[data-list]')) { const on = playing && player.source === 'list:' + node.dataset.list; setIcon(node, on ? 'pause' : 'play', (on ? '暫停：' : '播放：') + node.dataset.name); }
  if (navigator.mediaSession && song && isVideo(song.id)) { shownSong = null; navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; }   // 影片的鎖屏資訊由 YouTube 自己顯示
  else if (navigator.mediaSession) {
    navigator.mediaSession.playbackState = song ? playing ? 'playing' : 'paused' : 'none';
    const id = song ? song.id + song.title + song.artist : '';
    if (id !== shownSong) {
      shownSong = id;
      navigator.mediaSession.metadata = song ? new MediaMetadata({title: song.title, artist: song.artist, album: song.album || 'MyMusic', artwork: [{src: new URL(coverOf(song), location.href).href, sizes: '512x512', type: song.cover ? 'image/jpeg' : 'image/png'}]}) : null;
    }
  }
  if (song?.bare && playing) nameVideo(song);
  if ($('player-sheet').open) renderQueue();
  if (stageOpen() && song && song.id !== stageSong) loadStage(song);
  savePlayback(true);
}
function refreshTime() {
  const duration = player.duration || songs.get(player.current)?.duration || 0, position = Math.min(player.position, duration || Infinity);
  if (!seeking) $('seek').value = duration ? Math.round(position * 1000 / duration) : 0;
  $('time-display').textContent = clock(seeking ? $('seek').value * duration / 1000 : position) + ' / ' + clock(duration);
}
let seeking = false;
$('seek').addEventListener('input', () => { seeking = true; refreshTime(); });
$('seek').addEventListener('change', () => { seeking = false; player.seek($('seek').value * (player.duration || songs.get(player.current)?.duration || 0) / 1000); });
audio.addEventListener('timeupdate', () => { refreshTime(); if (player.wanted) savePlayback(false); });
audio.addEventListener('loadedmetadata', refreshTime);
for (const name of ['playing', 'seeked', 'loadedmetadata']) audio.addEventListener(name, () => {
  registerControls();
  if (player.duration) try { navigator.mediaSession?.setPositionState({duration: player.duration, position: Math.min(audio.currentTime, player.duration), playbackRate: 1}); } catch {}
});
/** iOS 只認開始播放之後才登記的上一首／下一首，否則鎖屏會變成快轉 10 秒，所以每次播放都重新登記。 */
function registerControls() {
  const controls = {play: () => player.resumePlay(), pause: () => player.pause(), nexttrack: () => player.next(), previoustrack: () => player.previous(), seekto: event => player.seek(event.seekTime), seekbackward: null, seekforward: null};
  for (const [name, action] of Object.entries(controls)) try { navigator.mediaSession?.setActionHandler(name, action && (event => { log('鎖屏-' + name); action(event); })); } catch {}
}
function skipNext() { if (!player.next()) notice('已經是最後一首'); }
function renderQueue() {
  $('queue-list').replaceChildren(...player.order.map((index, i) => { const song = songs.get(player.ids[index]); return button(`${i === player.at ? '▶ ' : ''}${i + 1}. ${song?.title || ''}`, () => player.jump(i), 'queue-item' + (i === player.at ? ' current' : '')); }));
}
// 第一次點畫面時讓 iPhone 解除「要有人按才能出聲」的限制，之後換歌才不會被擋。
addEventListener('click', () => { if (!player.wanted) { if (audio.getAttribute('src')) player.resume = player.position; audio.load(); } }, {capture: true, once: true});

$('mini-toggle').onclick = $('full-toggle').onclick = $('karaoke-toggle').onclick = () => run(() => player.toggle());
$('mini-next').onclick = $('next').onclick = skipNext;
$('previous').onclick = () => player.previous();
$('back-15').onclick = () => player.seek(player.position - 15); $('ahead-15').onclick = () => player.seek(player.position + 15);
// 播放器和跟唱是整頁畫面，但不用 showModal：那會讓上方的 YouTube 影片按不到。改成自己把底下的畫面停用。
const FULL = ['player-sheet', 'karaoke'];
function settleFull() {
  const open = FULL.filter(id => $(id).open); document.documentElement.classList.toggle('full-open', !!open.length);
  for (const id of ['topbar', 'content', 'mini', 'tabs']) $(id).inert = !!open.length;
  $('player-sheet').inert = open.includes('karaoke');
}
function openFull(id) { if (!$(id).open) $(id).show(); settleFull(); }
for (const id of FULL) $(id).addEventListener('close', settleFull);
addEventListener('keydown', event => { if (event.key === 'Escape' && !$('sheet').open) FULL.map($).findLast(node => node.open)?.close(); });
$('mini-open').onclick = () => { openFull('player-sheet'); refreshPlayer(); refreshTime(); $('player-sheet').scrollTop = 0; };
$('player-close').onclick = () => $('player-sheet').close();
$('repeat').onclick = () => { state.repeat = {off: 'all', all: 'one', one: 'off'}[state.repeat]; save(); player.setRepeat(state.repeat); };
$('shuffle').onclick = () => { state.shuffle = !state.shuffle; save(); player.setShuffle(state.shuffle); };
$('player-favorite').onclick = () => { toggleFavorite(player.current); refreshPlayer(); };
$('player-list').onclick = () => chooseList(player.current);

// ---- 封面 ----
function coverOf(song) {
  if (isVideo(song.id)) return thumbOf(song);
  if (!song.cover) return NO_COVER;
  if (!covers.has(song.id)) covers.set(song.id, URL.createObjectURL(new Blob([song.cover], {type: 'image/jpeg'})));
  return covers.get(song.id);
}
/** 封面縮成 512 px 正方形，幾百首歌也不會吃掉太多記憶體。 */
async function shrinkCover(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image(); image.src = url; await image.decode();
    const side = Math.min(image.naturalWidth, image.naturalHeight), size = Math.min(512, side), canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    canvas.getContext('2d').drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    const small = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    return small && await small.arrayBuffer();
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}

// ---- 匯入 ----
const TYPES = {mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', aif: 'audio/aiff', aiff: 'audio/aiff', ogg: 'audio/ogg', opus: 'audio/ogg'};
const extension = name => /\.([^.]+)$/.exec(name)?.[1].toLowerCase() || '';
let picked = null;
/** 一定要在按下按鈕的當下打開，iPhone 才會跳出選檔畫面。 */
function pickFiles(action, multiple = true) { picked = action; $('files').value = ''; $('files').multiple = multiple; $('files').click(); }
$('files').addEventListener('change', () => { const files = [...$('files').files], action = picked; picked = null; if (files.length && action) run(() => action(files)); });

/** 讀得到長度才收。有些環境不會回報，等 6 秒就先收下。 */
function measure(blob) {
  return new Promise((resolve, reject) => {
    const probe = new Audio(), url = URL.createObjectURL(blob);
    const end = (action, value) => { clearTimeout(timer); probe.removeAttribute('src'); URL.revokeObjectURL(url); action(value); };
    const timer = setTimeout(() => end(resolve, 0), 6000);
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => end(resolve, Number.isFinite(probe.duration) ? probe.duration : 0);
    probe.onerror = () => end(reject, Error('iPhone 不支援這種音訊'));
    probe.src = url;
  });
}
async function importFiles(files, listId) {
  if (importing) return notice('上一批還在匯入，請等它完成');
  const lyrics = files.filter(file => ['lrc', 'txt'].includes(extension(file.name))), music = files.filter(file => TYPES[extension(file.name)] || file.type.startsWith('audio/'));
  const skipped = files.filter(file => !lyrics.includes(file) && !music.includes(file)).map(file => [file.name, '不是音樂或歌詞檔']);
  const texts = [], added = [], same = [], attached = new Set();
  importing = {done: 0, total: music.length}; render();
  try {
    navigator.storage?.persist?.().catch(() => {});
    for (const file of lyrics) try { texts.push({name: file.name, text: decodeText(await file.arrayBuffer())}); } catch { skipped.push([file.name, '讀不到檔案']); }
    const wordsFor = name => texts.find(t => baseName(t.name) === baseName(name)) || texts.find(t => looseName(t.name) === looseName(name));
    for (const file of music) {
      try {
        const old = mine().find(song => song.fileName === file.name && song.size === file.size);
        if (old) { same.push(old.id); continue; }
        const bytes = await file.arrayBuffer(), type = TYPES[extension(file.name)] || file.type;
        const duration = await measure(new Blob([bytes], {type})), tags = readTags(bytes);
        const name = baseName(file.name).replace(/_/g, ' '), named = tags.title && tags.artist ? null : guess(tags.title || name, '');
        const song = {id: crypto.randomUUID(), title: tags.title || named.shortTitle || name, artist: tags.artist || named.artist, album: tags.album, duration, size: file.size, type, fileName: file.name, added: Date.now(), cover: tags.cover && await shrinkCover(tags.cover)};
        // 同一首歌的有人聲、無人聲版本要分得出來。
        const version = /[(（](有人聲|無人聲|沒有人聲|留和聲|伴奏)[)）]/.exec(file.name)?.[0]; if (version && !song.title.includes(version.slice(1, -1))) song.title += ' ' + version;
        const words = wordsFor(file.name); if (words) attached.add(words.name);
        const own = words ? {source: '匯入的歌詞檔', text: words.text, picked: true, offset: 0} : parseLyrics(tags.lyrics).synced ? {source: '音樂檔內的歌詞', text: tags.lyrics, picked: true, offset: 0} : null;
        await addSong(song, bytes, own);
        songs.set(song.id, song); added.push(song.id);
      } catch (error) { skipped.push([file.name, error.message || '讀不到檔案']); if (/空間不夠/.test(error.message)) break; }
      finally { importing.done++; showProgress(); }
    }
    // 歌詞檔也可以之後再補：配到已經在手機裡的歌。
    for (const {name, text} of texts) {
      const matches = mine().filter(song => !added.includes(song.id) && looseName(song.fileName) === looseName(name));
      for (const song of matches) await saveLyrics(song.id, {source: '匯入的歌詞檔', text, picked: true, offset: 0});
      if (matches.length) attached.add(name);
      if (!attached.has(name)) skipped.push([name, '找不到檔名相同的歌。可以從那首歌的「⋯」匯入']);
    }
    if (listId) { const list = playlist(listId); list.songs = [...new Set([...list.songs, ...added, ...same])]; save(); syncQueue(); }
  } finally { importing = null; render(); }
  if (stageOpen()) stageSong = null, refreshPlayer();
  const parts = [added.length && `加入 ${added.length} 首歌`, attached.size && `配好 ${attached.size} 份歌詞`, same.length && `${same.length} 首已經有了`].filter(Boolean);
  if (skipped.length) { const box = sheet(parts.length ? parts.join('，') : '沒有加入歌曲'); box.append(el('p', `有 ${skipped.length} 個檔案沒有匯入：`, 'muted')); for (const [name, why] of skipped.slice(0, 30)) { const row = el('p', name, 'result-row'); row.append(el('small', why)); box.append(row); } }
  else notice(parts.join('，') || '沒有加入歌曲');
  prepareLyrics();
}
function showProgress() { const node = $('import-progress'); if (node && importing) node.textContent = importing.total ? `正在匯入 ${Math.min(importing.done + 1, importing.total)} / ${importing.total}，請不要關掉畫面` : '正在讀取歌詞…'; }

// ---- 歌詞 ----
const MATCHER = 3, RETRY = 3 * 86400000;
const settled = saved => saved && (saved.text || saved.missing && saved.matcher >= MATCHER && Date.now() - saved.checked < RETRY);
async function lookUp(song) {
  const saved = await lyricsOf(song.id);
  if (settled(saved)) return saved;
  if (song.bare) throw Error('還不知道這支影片的歌名');
  if (preview) throw Error('試看頁不能上網找歌詞，正式版可以');
  const best = accepted(await findLyrics(song, song.duration));
  const value = best ? {source: best.source, track: best.track, artist: best.artist, text: best.text, offset: 0, matcher: MATCHER} : {missing: true, matcher: MATCHER, checked: Date.now()};
  // 找的時候使用者可能已經自己選了一份，不要蓋掉。
  const now = await lyricsOf(song.id);
  if (now?.picked) return now;
  await saveLyrics(song.id, value); return value;
}
let preparing = false;
/** 匯入後在背景先找好歌詞，之後沒有網路也能跟唱。一首隔 1.2 秒，網站太忙就下次再找。 */
async function prepareLyrics() {
  if (preparing || preview) return; preparing = true;
  try { for (const song of [...songs.values()]) { if (navigator.onLine === false) break; if (!songs.has(song.id) || isVideo(song.id) && (song.bare || !stored.has(song.id)) || settled(await lyricsOf(song.id))) continue; await lookUp(song); await new Promise(resolve => setTimeout(resolve, 1200)); } }
  catch { /* 下次打開再找 */ } finally { preparing = false; }
}

let stageSong = null, stageSaved = null, stageLoad = 0;
const stageOpen = () => $('karaoke').open;
const stage = new LyricsStage({position: () => player.position, duration: () => player.duration, seek: seconds => { player.seek(seconds); if (!player.wanted) player.resumePlay(); }});
function showOffset() { $('offset').textContent = `對齊 ${stage.offset > 0 ? '+' : ''}${stage.offset.toFixed(1)} 秒`; }
async function showLyrics(song, saved) {
  stageSaved = saved; stage.offset = saved?.offset || 0; showOffset();
  if (!saved?.text) { $('karaoke-source').textContent = '沒有找到歌詞'; return stage.message('沒有找到這首歌的歌詞。可以按「換歌詞」改關鍵字，或選自己的 .lrc 檔。'); }
  await loadDictionary().catch(() => {});
  const text = looksSimplified(saved.text) ? toTraditional(saved.text) : saved.text;
  $('karaoke-source').textContent = [saved.source, saved.track, saved.artist].filter(Boolean).join(' · ');
  stage.show(parseLyrics(text, player.duration || song.duration));
}
async function loadStage(song) {
  const request = ++stageLoad; stageSong = song.id; stageSaved = null; stage.offset = 0; showOffset();
  $('karaoke-title').textContent = song.title; $('karaoke-source').textContent = '正在尋找歌詞…'; stage.message('正在尋找歌詞…');
  try { const saved = await lookUp(song); if (request === stageLoad) await showLyrics(song, saved); }
  catch (error) {
    if (request !== stageLoad) return;
    $('karaoke-source').textContent = error instanceof SiteBusy ? '還不確定有沒有歌詞' : '歌詞讀取失敗';
    stage.message(preview ? error.message + '。這裡可以按「換歌詞」選自己的 .lrc 檔。' : (error instanceof SiteBusy ? error.message : '歌詞讀取失敗') + '。過一會兒可按「換歌詞」再找，或選自己的 .lrc 檔。');
  }
}
function openKaraoke() { const song = songs.get(player.current); if (!song) return notice('先播放一首歌，再開啟跟唱'); openFull('karaoke'); stageSong = null; refreshPlayer(); stage.open(); }
$('open-karaoke').onclick = openKaraoke;
$('karaoke-close').onclick = () => $('karaoke').close();
$('karaoke').addEventListener('close', () => { stage.close(); stageLoad++; stageSong = null; });
$('karaoke-back').onclick = () => player.seek(player.position - 10); $('karaoke-ahead').onclick = () => player.seek(player.position + 10);
for (const [id, change] of [['earlier', 0.5], ['later', -0.5]]) $(id).onclick = () => run(async () => {
  if (!stageSaved?.text) return notice('還沒有歌詞可以對齊');
  stage.offset = Math.round((stage.offset + change) * 10) / 10; showOffset();
  stageSaved = {...stageSaved, offset: stage.offset, picked: true}; await saveLyrics(stageSong, stageSaved);
});
function useOwnLyrics(song) {
  pickFiles(async ([file]) => {
    const text = decodeText(await file.arrayBuffer());
    if (!parseLyrics(text).lines.length) throw Error('這個檔案裡沒有歌詞');
    const saved = {source: '匯入的歌詞檔', text, picked: true, offset: 0};
    await saveLyrics(song.id, saved); $('sheet').close();
    if (stageOpen() && stageSong === song.id) { stageLoad++; await showLyrics(song, saved); } else notice('歌詞已配給「' + song.title + '」');
  }, false);
}
$('change-lyrics').onclick = () => { const song = songs.get(stageSong); if (song) chooseLyrics(song); };
function chooseLyrics(song) {
  const box = sheet('換歌詞'), form = el('form', undefined, 'search-form'), input = el('input'), results = el('div'), go = el('button', '搜尋', 'primary');
  input.type = 'search'; input.placeholder = '歌名 歌手'; input.setAttribute('aria-label', '歌詞關鍵字'); input.maxLength = 100;
  form.append(input, go); box.append(button('選自己的 .lrc 歌詞檔', () => useOwnLyrics(song), 'secondary wide'));
  if (preview) return box.append(el('p', '試看頁不能上網搜尋歌詞，正式版可以。', 'muted'));
  box.append(form, results);
  const search = async text => {
    results.replaceChildren(el('p', '正在搜尋…', 'muted'));
    try {
      const list = await findLyrics(song, song.duration, {text});
      if (!results.isConnected) return;
      results.replaceChildren(...(list.length ? list.slice(0, 20).map(item => {
        const row = button(item.track, async () => {
          const saved = {source: item.source, track: item.track, artist: item.artist, text: item.text, offset: 0, picked: true};
          await saveLyrics(song.id, saved); $('sheet').close(); stageLoad++; if (stageOpen() && stageSong === song.id) await showLyrics(song, saved);
        }, 'menu-option');
        row.append(el('small', [item.artist, item.duration && clock(item.duration), item.synced ? '有時間軸' : '沒有時間軸'].filter(Boolean).join(' · '))); return row;
      }) : [el('p', '沒有找到，換個關鍵字試試。', 'muted')]));
    } catch (error) { results.replaceChildren(el('p', error.message + '，過一會兒再試。', 'muted')); }
  };
  form.addEventListener('submit', event => { event.preventDefault(); input.blur(); if (input.value.trim()) search(input.value.trim()); });
  search('');
}

// ---- 畫面 ----
function sheet(title) { if ($('sheet').open) $('sheet').close(); $('sheet-content').replaceChildren(el('h2', title)); $('sheet').showModal(); return $('sheet-content'); }
$('sheet-close').onclick = () => $('sheet').close();
for (const dialog of document.querySelectorAll('dialog')) { dialog.addEventListener('click', event => { if (event.target === dialog && dialog.id === 'sheet') dialog.close(); }); dialog.addEventListener('close', () => document.body.append($('notice'))); }
function menu(title, items) { const box = sheet(title); for (const [label, action, danger] of items.filter(Boolean)) box.append(button(label, () => { $('sheet').close(); return action(); }, 'menu-option' + (danger ? ' danger' : ''))); }
function confirmAction(title, message, label, action) { const box = sheet(title); box.append(el('p', message, 'muted'), button(label, () => { $('sheet').close(); return action(); }, 'primary wide')); }
function askText(title, fields, action) {
  const box = sheet(title), form = el('form'), inputs = fields.map(([label, value, required = true]) => { const row = el('label', label, 'field'), input = el('input'); input.value = value; input.required = required; input.maxLength = 200; row.append(input); form.append(row); return input; });
  const submit = el('button', '儲存', 'primary wide'); form.append(submit); box.append(form);
  form.addEventListener('submit', event => { event.preventDefault(); const values = inputs.map(input => input.value.trim()); if (inputs.some((input, i) => input.required && !values[i])) return; $('sheet').close(); run(() => action(...values)); });
}

function render() {
  content.replaceChildren(); for (const node of $('tabs').children) node.setAttribute('aria-selected', String(node.dataset.tab === tab));
  if (preview) content.append(el('p', '這是試看頁，可以按「＋ 匯入」放自己的 mp3 和 .lrc。上網找歌詞、離線使用、加到主畫面要等正式版。', 'panel muted')); else if (!standalone && isApple) content.append(installCard());
  if (importing) { const node = el('p', '', 'progress'); node.id = 'import-progress'; content.append(node); showProgress(); }
  ({songs: renderSongs, favorites: renderFavorites, playlists: renderLists, profile: renderProfile})[tab](); refreshPlayer();
}
function show(name) { tab = name; openList = null; if (name !== 'songs') query = null; render(); scrollTo(0, 0); }
function installCard() {
  const card = el('section', undefined, 'panel install'); card.append(el('strong', '先把 MyMusic 加到主畫面，再匯入歌曲'));
  const steps = el('ol'); for (const step of ['按 Safari 的分享鈕（方框加向上箭頭）', '選「加入主畫面」，「作為網頁 App 開啟」要打開', '以後都從主畫面的 MyMusic 打開']) steps.append(el('li', step));
  card.append(steps, el('p', 'Safari 和主畫面的 MyMusic 各存各的，現在匯入的歌到主畫面會看不到。', 'muted')); return card;
}
function songRow(id, action, context = {}) {
  const song = songs.get(id), row = el('article', undefined, 'song' + (isVideo(id) ? ' video' : '')), main = button('', action, 'song-main'), image = el('img'), copy = el('span', undefined, 'song-copy');
  row.dataset.song = id; image.loading = 'lazy'; image.alt = ''; image.src = coverOf(song);
  main.setAttribute('aria-label', '播放：' + song.title);
  copy.append(el('span', song.title, 'song-title'), el('span', [song.artist || (isVideo(id) ? '' : '未知歌手'), song.duration && clock(song.duration)].filter(Boolean).join(' · '), 'song-artist'));
  if (isVideo(id)) copy.lastChild.prepend(el('b', 'YouTube', 'badge'));
  main.append(image, copy); row.append(main, iconButton('more', '歌曲選項：' + song.title, () => songMenu(id, context))); return row;
}
function songList(ids, source, context) { const box = el('div'); ids.forEach((id, i) => box.append(songRow(id, () => playSongs(ids, i, source), {...context, index: i}))); return box; }
function renderSongs() {
  const add = button('＋ 匯入', () => pickFiles(importFiles), 'primary small'); if (query !== null) return renderSearch();
  const count = mine().length; heading(`歌曲 · ${count} 首`, add);
  if (!count) { content.append(empty('按「＋ 匯入」，從 iPhone 的「檔案」選音樂檔，可以一次選很多個。歌詞檔（.lrc）檔名跟歌一樣，就會自動配好。')); return; }
  const row = el('div', undefined, 'two-buttons'), ids = sorted().map(song => song.id);
  row.append(button('▶ 全部播放', () => playSongs(ids, state.shuffle ? Math.floor(Math.random() * ids.length) : 0, 'songs')),
    button({added: '排序：最近加入', title: '排序：歌名', artist: '排序：歌手'}[state.sort], () => { state.sort = {added: 'title', title: 'artist', artist: 'added'}[state.sort]; save(); render(); }));
  content.append(row, songList(ids, 'songs'));
}

// ---- 搜尋：我的歌邊打邊找；YouTube 按了搜尋才找，因為一天只有 100 次 ----
let where = state.where, found = {text: '', ids: [], message: '', busy: false, setup: false};
function renderSearch() {
  where ??= mine().length ? 'mine' : 'youtube';
  heading('搜尋', iconButton('close', '關閉搜尋', () => { query = null; render(); }));
  const form = el('form', undefined, 'search-form'), input = el('input'), choices = el('div', undefined, 'choices'), results = el('div'), video = where === 'youtube';
  input.type = 'search'; input.enterKeyHint = 'search'; input.maxLength = 300; input.value = query; input.placeholder = video ? '歌名、歌手，或貼上影片網址' : '歌名或歌手'; input.setAttribute('aria-label', video ? '搜尋 YouTube' : '搜尋我的歌');
  for (const [id, name] of [['mine', '我的歌'], ['youtube', 'YouTube']]) { const node = button(name, () => { where = state.where = id; save(); if (id === 'youtube' && !preview) loadApi().catch(() => {}); render(); }, 'secondary' + (where === id ? ' on' : '')); node.setAttribute('aria-pressed', String(where === id)); choices.append(node); }
  form.append(input); if (video) form.append(el('button', '搜尋', 'primary'));
  const fill = () => {
    if (video) return fillVideos(results);
    const wanted = key(query), ids = sorted().filter(song => !wanted || key(song.title + song.artist + song.album).includes(wanted)).map(song => song.id);
    results.replaceChildren(ids.length ? songList(ids, 'songs') : empty(mine().length ? '沒有符合的歌。' : '還沒有匯入歌曲。'));
    if (query.trim()) results.append(button(`在 YouTube 搜尋「${query.trim()}」`, () => { where = state.where = 'youtube'; save(); return searchYoutube(query); }, 'secondary wide'));
    refreshPlayer();
  };
  input.addEventListener('input', () => { query = input.value; if (!video) fill(); });
  form.addEventListener('submit', event => { event.preventDefault(); input.blur(); if (video) run(() => searchYoutube(input.value)); });
  content.append(choices, form, results); fill();
  if (!video || !found.text && !found.setup) setTimeout(() => { if (input.isConnected && !$('sheet').open) input.focus(); });
  if (!video) loadDictionary().then(() => query && input.isConnected && fill()).catch(() => {});
}
function fillVideos(box) {
  box.replaceChildren();
  if (preview) return box.append(empty('試看頁不能用 YouTube，正式版可以。'));
  if (found.message) box.append(el('p', found.message, 'muted'));
  if (found.setup || !keyStore.get() && !found.ids.length) {
    const card = el('section', undefined, 'panel'); card.append(el('strong', '搜尋要用你自己的 YouTube 金鑰'), el('p', '免費，設定一次就好。沒有金鑰也可以貼影片網址直接播。', 'muted'), button('設定 YouTube 搜尋', youtubeSettings, 'primary wide')); box.append(card);
  }
  if (found.ids.length) box.append(songList(known(found.ids), 'youtube'));
  else if (!found.busy && !found.message && keyStore.get()) box.append(empty('輸入歌名或歌手，再按「搜尋」。'));
  refreshPlayer();
}
async function searchYoutube(text) {
  text = text.trim(); if (!text) return; query = text;
  if (preview) return render();
  const link = videoOf(text); if (link) return playLink(link);
  loadApi().catch(() => {});
  const mark = found = {text, ids: [], message: '正在搜尋 YouTube…', busy: true}; render();
  try { const list = await searchVideos(text); mark.ids = addVideos(list); mark.message = list.length ? `YouTube · ${list.length} 首` : '找不到，換個關鍵字試試。'; }
  catch (error) { mark.message = error.message + '。'; mark.setup = error instanceof YoutubeProblem && error.kind === 'key'; }
  mark.busy = false; if (found === mark && tab === 'songs' && query !== null && where === 'youtube') render();
}
/** 貼網址：先播，再補歌名，播放才會算是使用者按的。 */
function playLink(video) {
  const id = songIdOf(video), known = songs.get(id);
  if (!known) songs.set(id, bareVideo(video));
  found = {text: video, ids: [id], message: '用網址打開的影片', busy: false}; render(); playSongs([id], 0, 'youtube');
  if (!known && keyStore.get()) detailsOf([video]).then(map => { const song = map.get(video); if (song && songs.get(id)?.bare) named(songs.get(id), song); }).catch(() => {});
}

// ---- YouTube 影片的資料 ----
const stored = new Set(), RENEW = 25 * 86400000, LIMIT = 30 * 86400000;
const bareVideo = video => ({id: songIdOf(video), video, title: 'YouTube 影片', artist: '', channel: '', album: '', size: 0, duration: 0, added: Date.now(), fetched: Date.now(), bare: true});
const wantedVideos = () => new Set([...state.favorites, ...state.playlists.flatMap(list => list.songs)].filter(isVideo));
/** 搜尋結果放進 songs；沒收藏、沒在播放清單裡的舊結果拿掉。 */
function addVideos(list) {
  const wanted = wantedVideos(), ids = list.map(song => song.id);
  for (const id of [...songs.keys()]) if (isVideo(id) && !wanted.has(id) && !player.ids.includes(id) && !ids.includes(id)) songs.delete(id);
  for (const song of list) { const old = songs.get(song.id); songs.set(song.id, old && !old.bare ? old : {...song, added: old?.added || Date.now()}); }
  return ids;
}
/** 收藏或進歌單的影片存起來，拿掉的就刪掉。 */
async function settleVideos() {
  const wanted = wantedVideos();
  for (const id of wanted) if (!stored.has(id) && songs.has(id)) { stored.add(id); await saveSong(songs.get(id)); }
  for (const id of [...stored]) if (!wanted.has(id)) { stored.delete(id); await removeSong(id); }
}
async function named(song, {title, artist, channel = artist, duration = 0}) {
  Object.assign(song, {title, artist, channel, duration: duration || song.duration, fetched: Date.now(), bare: false});
  if (stored.has(song.id)) await saveSong(song);
  if (stageSong === song.id) stageSong = null;
  render();
}
function nameVideo(song) { const info = tube.info(); if (info) { song.bare = false; run(() => named(song, {...info, duration: tube.duration})); } }
/** YouTube 規定查到的資料最多留 30 天：快到期就重新查，查不到就只留影片編號，下次播放再補。 */
async function renewVideos() {
  const old = [...stored].map(id => songs.get(id)).filter(song => song && !song.edited && !song.bare && Date.now() - song.fetched > RENEW);
  if (!old.length) return;
  let fresh = null; if (keyStore.get() && navigator.onLine !== false) fresh = await detailsOf(old.map(song => song.video)).catch(() => null);
  for (const song of old) {
    const now = fresh?.get(song.video);
    if (now) Object.assign(song, {title: now.title, artist: now.artist, channel: now.channel, duration: now.duration, fetched: now.fetched});
    else if (fresh || Date.now() - song.fetched > LIMIT) Object.assign(song, bareVideo(song.video), {added: song.added, title: fresh ? '找不到的 YouTube 影片' : 'YouTube 影片'});
    else continue;
    await saveSong(song);
  }
  render();
}
function link(text, address) { const node = el('a', text); node.href = address; node.target = '_blank'; node.rel = 'noopener'; return node; }
function youtubeSettings() {
  const box = sheet('YouTube 搜尋'), saved = keyStore.get(), form = el('form'), label = el('label', saved ? `金鑰（已設定，結尾是 ${saved.slice(-4)}）` : '金鑰', 'field'), input = el('input'), status = el('p', '', 'muted'), submit = el('button', '儲存並測試', 'primary wide');
  Object.assign(input, {type: 'text', required: true, maxLength: 200, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, placeholder: saved ? '貼上新的金鑰可以更換' : '貼上金鑰'}); input.setAttribute('autocorrect', 'off'); status.setAttribute('role', 'status');
  label.append(input); form.append(label, submit, status); box.append(form);
  form.addEventListener('submit', event => { event.preventDefault(); run(async () => {
    const value = input.value.trim(); if (!value || submit.disabled) return; input.blur(); submit.disabled = true; status.textContent = '正在測試…';
    try { await testKey(value); keyStore.set(value); found = {text: '', ids: [], message: ''}; $('sheet').close(); notice('金鑰可以用了，現在能搜尋 YouTube'); if (tab === 'songs' && query?.trim()) await searchYoutube(query); else render(); }
    catch (error) { status.textContent = error.message + '。' + (error.kind === 'key' ? '剛改好設定的話，等五分鐘再試。' : ''); } finally { submit.disabled = false; }
  }); });
  if (saved) box.append(button('移除金鑰', () => { keyStore.clear(); $('sheet').close(); render(); notice('已移除金鑰'); }, 'menu-option danger'));
  const steps = el('ol', undefined, 'steps'), step = (...parts) => { const row = el('li'); row.append(...parts); steps.append(row); }, rule = el('code', siteRule());
  step('登入 ', link('Google Cloud 控制台', 'https://console.cloud.google.com/'), '，建立一個專案，名稱隨意。');
  step('在 ', link('API 程式庫', 'https://console.cloud.google.com/apis/library'), ' 搜尋 YouTube Data API v3，按「啟用」。');
  step('到 ', link('憑證', 'https://console.cloud.google.com/apis/credentials'), '，按「建立憑證」→「API 金鑰」。');
  step('「應用程式限制」選「網站」，新增：', rule); step('「API 限制」選「限制金鑰」，只勾 YouTube Data API v3。'); step('建立後複製金鑰，貼到上面。');
  box.append(el('h2', '怎麼申請'), steps, button('複製網站限制', async () => { await navigator.clipboard.writeText(siteRule()); notice('已複製'); }, 'secondary wide'));
  const links = el('p', undefined, 'links'); links.append(link('YouTube 服務條款', 'https://www.youtube.com/t/terms'), el('br'), link('Google 隱私權政策', 'https://policies.google.com/privacy'));
  box.append(el('p', '每天可以搜尋 100 次，免費。金鑰只存在這支手機，搜尋時傳給 Google。使用 YouTube 搜尋和影片，要遵守 YouTube 服務條款，搜尋和播放的資料由 Google 依它的隱私權政策處理。', 'muted'), links);
}
function renderFavorites() {
  const ids = known(state.favorites); heading(`我的最愛 · ${ids.length} 首`);
  if (!ids.length) return content.append(empty('從歌曲的「⋯」加入最愛。'));
  content.append(button('▶ 播放所有最愛', () => playSongs(ids, 0, 'favorites'), 'primary wide'), songList(ids, 'favorites'));
}
function listPlayButton(list) {
  const node = iconButton('play', '播放：' + list.name, () => player.source === 'list:' + list.id && player.current ? player.toggle() : playSongs(known(list.songs), 0, 'list:' + list.id));
  node.dataset.list = list.id; node.dataset.name = list.name; node.disabled = !known(list.songs).length; return node;
}
function renderLists() {
  const list = playlist(openList);
  if (list) {
    const ids = known(list.songs); content.append(button('‹ 所有歌單', () => { openList = null; render(); }, 'secondary small'));
    heading(list.name, listPlayButton(list), iconButton('more', '管理歌單', () => listMenu(list)));
    const row = el('div', undefined, 'two-buttons'); row.append(button('＋ 從歌曲加入', () => addSongsTo(list)), button('＋ 匯入檔案', () => pickFiles(files => importFiles(files, list.id)))); content.append(row, el('p', ids.length + ' 首', 'muted'));
    content.append(ids.length ? songList(ids, 'list:' + list.id, {list: list.id}) : empty('這個歌單還沒有歌。')); return;
  }
  heading('播放清單', button('＋ 建立', () => newList(), 'primary small'));
  if (!state.playlists.length) content.append(empty('建立自己的通勤、運動或睡前歌單。'));
  for (const item of state.playlists) {
    const row = el('div', undefined, 'list-row'), name = button(item.name, () => { openList = item.id; render(); scrollTo(0, 0); }, 'list-label'); name.append(el('small', known(item.songs).length + ' 首'));
    row.append(name, listPlayButton(item), iconButton('more', '管理歌單：' + item.name, () => listMenu(item))); content.append(row);
  }
}
function newList(first) { askText('建立歌單', [['歌單名稱', '']], name => { const list = {id: crypto.randomUUID(), name, songs: first ? [first] : []}; state.playlists.push(list); save(); if (first) notice(`已加入「${name}」`); else { tab = 'playlists'; openList = list.id; } render(); }); }
function listMenu(list) {
  menu(list.name, [['重新命名', () => askText('重新命名', [['歌單名稱', list.name]], name => { list.name = name; save(); render(); })],
    ['刪除歌單', () => confirmAction(`刪除「${list.name}」？`, '只刪除歌單，歌曲還在。', '刪除歌單', () => { state.playlists = state.playlists.filter(p => p !== list); if (openList === list.id) openList = null; if (player.source === 'list:' + list.id) player.source = 'songs'; save(); render(); }), true]]);
}
function addSongsTo(list) {
  const box = sheet('加入「' + list.name + '」'), chosen = new Set();
  const done = button('加入', () => { list.songs = [...new Set([...list.songs, ...chosen])]; save(); syncQueue(); $('sheet').close(); render(); }, 'primary wide sticky'); done.disabled = true;
  const left = sorted().filter(song => !list.songs.includes(song.id));
  if (!left.length) return box.append(el('p', '所有的歌都已經在這個歌單裡。', 'muted'));
  for (const song of left) { const row = el('label', undefined, 'check-row'), check = el('input'); check.type = 'checkbox'; check.addEventListener('change', () => { check.checked ? chosen.add(song.id) : chosen.delete(song.id); done.disabled = !chosen.size; done.textContent = chosen.size ? `加入 ${chosen.size} 首` : '加入'; }); const words = el('span', song.title); words.append(el('small', song.artist)); row.append(check, words); box.append(row); }
  box.append(done);
}
function chooseList(id) { if (!songs.has(id)) return; menu('加入歌單', [...state.playlists.map(list => [`${list.name}（${known(list.songs).length} 首）`, () => { list.songs = [...new Set([...list.songs, id])]; save(); syncQueue(); render(); notice(`已加入「${list.name}」`); }]), ['＋ 建立新歌單', () => newList(id)]]); }
function toggleFavorite(id) { if (!songs.has(id)) return; state.favorites = state.favorites.includes(id) ? state.favorites.filter(x => x !== id) : [...state.favorites, id]; save(); syncQueue(); render(); }
function songMenu(id, {list, index}) {
  const song = songs.get(id), holder = playlist(list);
  const move = offset => { const ids = known(holder.songs), target = index + offset; [ids[index], ids[target]] = [ids[target], ids[index]]; holder.songs = ids; save(); syncQueue(); render(); };
  menu(song.title, [[state.favorites.includes(id) ? '從最愛移除' : '加入最愛', () => toggleFavorite(id)], ['加入歌單', () => chooseList(id)],
    ['🎤 KTV 跟唱', async () => { if (player.current !== id) await playSongs([id], 0, ''); openKaraoke(); }],
    ['選這首歌的 .lrc 歌詞檔', () => useOwnLyrics(song)],
    ['修改歌名和歌手', () => askText('修改歌名和歌手', [['歌名', song.title], ['歌手', song.artist, false]], async (title, artist) => { Object.assign(song, {title, artist}); if (isVideo(id)) { Object.assign(song, {edited: true, bare: false}); delete song.channel; } if (!isVideo(id) || stored.has(id)) await saveSong(song); const saved = await lyricsOf(id); if (saved && !saved.picked) await saveLyrics(id, {missing: true, checked: 0, matcher: 0}); render(); prepareLyrics(); })],
    isVideo(id) && ['在 YouTube 開啟', () => { open('https://www.youtube.com/watch?v=' + song.video, '_blank', 'noopener'); }],
    !isVideo(id) && ['查看檔案資訊', () => { const box = sheet(song.title); for (const line of [song.artist, song.album, song.duration && clock(song.duration), megabytes(song.size), song.fileName]) if (line) box.append(el('p', line, 'info')); }],
    holder && index > 0 && ['上移一首', () => move(-1)], holder && index < known(holder.songs).length - 1 && ['下移一首', () => move(1)],
    holder && ['從歌單移除', () => { holder.songs = holder.songs.filter(x => x !== id); save(); syncQueue(); render(); }, true],
    !isVideo(id) && ['從手機刪除', () => confirmAction(`刪除「${song.title}」？`, '會從 MyMusic 刪掉這首歌和它的歌詞，原本的檔案不受影響。', '刪除', () => forget(id)), true]]);
}
async function forget(id) {
  await removeSong(id); songs.delete(id); if (covers.has(id)) { URL.revokeObjectURL(covers.get(id)); covers.delete(id); }
  state.favorites = state.favorites.filter(x => x !== id); for (const list of state.playlists) list.songs = list.songs.filter(x => x !== id); save(); syncQueue(); render();
}
function renderProfile() {
  heading('個人'); content.append(el('h2', '配色'));
  const grid = el('div', undefined, 'palettes'); for (const [id, name, back, accent] of PALETTES) { const node = button(name, () => { state.palette = id; save(); applyPalette(); render(); }, 'palette' + (state.palette === id ? ' on' : '')); node.setAttribute('aria-pressed', String(state.palette === id)); const dot = el('i'); dot.style.cssText = `background:${back};box-shadow:inset 0 0 0 7px ${accent}`; node.prepend(dot); grid.append(node); } content.append(grid);
  if (!preview) content.append(el('h2', 'YouTube'), action(keyStore.get() ? 'YouTube 搜尋：已設定' : '設定 YouTube 搜尋', youtubeSettings));
  content.append(el('h2', '儲存空間')); const room = el('p', '計算中…', 'muted'); content.append(room);
  const files = mine(), total = files.reduce((sum, song) => sum + song.size, 0);
  Promise.all([navigator.storage?.estimate?.(), navigator.storage?.persisted?.()]).then(([estimate, kept]) => { room.textContent = `${files.length} 首歌，約 ${files.length ? megabytes(total) : '0 MB'}。` + (estimate?.quota ? `還可以放約 ${megabytes(estimate.quota - estimate.usage)}。` : '') + (kept ? 'iPhone 已同意長期保留。' : '手機空間不足時，iPhone 可能會清掉歌曲，請保留原始檔。'); }).catch(() => { room.textContent = `${files.length} 首歌，約 ${megabytes(total)}。`; });
  content.append(el('h2', '關於')); if (!preview) content.append(action(waitingUpdate ? '有新版本，按這裡更新' : '檢查新版', checkUpdate, waitingUpdate)); content.append(action('播放測試紀錄', showLog));
  content.append(el('p', '歌曲、歌單和歌詞只存在這支手機。找歌詞時會把歌名和歌手傳給歌詞網站 LRCLIB，搜尋 YouTube 時會把關鍵字傳給 Google。', 'muted'), el('p', 'MyMusic iPhone 版 ' + VERSION, 'version'));
}
function action(label, run, mark) { const node = button(label, run, 'profile-action'); if (mark) node.prepend(el('i', undefined, 'dot-inline')); node.append(el('span', '›')); return node; }
function showLog() {
  const box = sheet('播放測試紀錄'), lines = read('mymusic-log', []).map(row => row.join('  ')), info = `MyMusic ${VERSION} · ${standalone ? '主畫面 App' : '瀏覽器'}\n${navigator.userAgent}`;
  box.append(el('p', '鎖屏後沒有接下一首時，把這份紀錄複製給我。裡面沒有歌名。', 'muted'), button('複製紀錄', async () => { await navigator.clipboard.writeText([info, ...lines].join('\n')); notice('已複製'); }, 'primary wide'), el('pre', lines.slice(-60).reverse().join('\n') || '還沒有紀錄'));
}
function applyPalette() { const [id, , back] = PALETTES.find(([name]) => name === state.palette) || PALETTES[0]; document.documentElement.dataset.palette = id; document.querySelector('meta[name=theme-color]').content = back; }

// ---- 更新 ----
let worker = null, reloading = false;
function updateReady(waiting) { waitingUpdate = waiting; $('tabs').lastElementChild.classList.toggle('dot', !!waiting); if (tab === 'profile') render(); }
async function checkUpdate() {
  if (waitingUpdate) { player.pause(); savePlayback(true); reloading = true; waitingUpdate.postMessage('update'); return; }
  if (!worker) throw Error('這個瀏覽器不支援離線使用'); notice('正在檢查…');
  try { await worker.update(); } catch { throw Error('現在連不上，請確認網路'); }
  if (!worker.installing && !worker.waiting) notice('已經是最新版');
}
async function startWorker() {
  if (!navigator.serviceWorker) return;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloading) location.reload(); });
  worker = await navigator.serviceWorker.register('./sw.js', {updateViaCache: 'none'});
  const follow = next => next?.addEventListener('statechange', () => { if (next.state === 'installed' && navigator.serviceWorker.controller) updateReady(next); });
  if (worker.waiting && navigator.serviceWorker.controller) updateReady(worker.waiting);
  worker.addEventListener('updatefound', () => follow(worker.installing));
}

// ---- 開始 ----
for (const [id, name, symbol] of TABS) { const node = button('', () => show(id), ''); node.dataset.tab = id; node.append(icon(symbol), el('span', name)); $('tabs').append(node); }
setIcon($('top-search'), 'search'); setIcon($('mini-next'), 'next'); setIcon($('next'), 'next'); setIcon($('previous'), 'previous'); setIcon($('player-close'), 'close');
$('top-search').onclick = () => { tab = 'songs'; query ??= ''; render(); scrollTo(0, 0); };
document.addEventListener('visibilitychange', () => { log(document.hidden ? '離開畫面' : '回到畫面'); savePlayback(true); if (!document.hidden) { stage.keepAwake(); worker?.update().catch(() => {}); refreshPlayer(); } });
addEventListener('pagehide', () => savePlayback(true));
applyPalette();
run(async () => {
  render();
  try { songs = new Map((await allSongs()).map(song => [song.id, song])); } catch { throw Error('這個瀏覽器不讓網頁存歌，請關掉無痕模式再開'); }
  for (const id of songs.keys()) if (isVideo(id)) stored.add(id);
  render();
  if (preview && !songs.size && !read('mymusic-demo', false)) {
    const names = ['MyMusic 示範 - 示範歌一.mp3', 'MyMusic 示範 - 示範歌一.lrc', 'MyMusic 示範 - 示範歌二.mp3', 'MyMusic 示範 - 示範歌二.lrc'];
    await importFiles(await Promise.all(names.map(async (name, i) => new File([await (await fetch(`./demo/${i >> 1}.${i & 1 ? 'txt' : 'mp3'}`)).blob()], name)))); write('mymusic-demo', true);
  }
  const last = read('mymusic-playing', null), ids = last && known(last.ids || []);
  if (ids?.length) await player.restore(ids.length === last.ids.length ? last : {...last, ids, order: null, at: Math.max(0, ids.indexOf(last.ids[last.order?.[last.at] ?? last.at])), position: 0});
  restored = true; await settleVideos(); renewVideos().catch(() => {}); prepareLyrics();
});
if (!preview) startWorker().catch(() => {});
