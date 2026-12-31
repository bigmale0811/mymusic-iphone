// 從檔名或標題猜歌名與歌手、替搜尋到的歌詞打分數。規則與 Android 版 core/lyrics 的 SongTitle、LyricsMatch、LyricsText 相同；
// 改規則時兩邊一起改，tests/match.test.mjs 用的是同一批例子。
import {toSimplified} from './chinese.js';

const L = '(?<![a-z])', R = '(?![a-z])';
const NOISE_WORDS = 'official|music\\s*video|lyrics?(\\s*video)?|pinyin|audio|video|visuali[sz]er|teaser|trailer|'
  + 'm/?v|hd|hq|4k|1080p|flac|live|karaoke|ktv|cover|remaster(ed)?|full|version|ver\\.?|feat\\.?[^)\\]】]*|ft\\.?[^)\\]】]*|'
  + '官方|完整版?|高清|高音質|高音质|超高|無損|无损|音樂|音乐|音質|音质|純享版?|纯享版?|動態歌詞|动态歌词|歌詞|歌词|字幕|導唱|导唱|中字|現場|现场|伴奏|純音樂|纯音乐|版|主題曲|主题曲|插曲|片頭曲|片尾曲|ost|'
  + '電影|电影|電視劇|电视剧|劇集|首播|首發|首发|新歌|預告|预告|修復|修复|畫質|画质|原唱|經典|经典|cc';
const re = (source, flags = 'iu') => new RegExp(source.replaceAll('\\p{IsHan}', '\\p{Script=Han}'), flags);
const NOISE_ONLY = re("^(?:[\\s\\-_/|.:,'’·•]*(?:" + NOISE_WORDS + "))+[\\s\\-_/|.:,'’·•]*$");
const PAREN_GROUP = /[(（]([^()（）]*)[)）]/gu;
const NOISE_GROUP = /[\[【「《〈〔]([^\]】」》〉〕]*)[\]】」》〉〕]/gu;
const QUOTE = /(?<=\S)\s*[『「]([^』」]*)[』」]/gu;
const CONTEXT = re('主題曲|主题曲|插曲|片頭曲|片尾曲|' + L + 'ost' + R + '|電影|电影|電視劇|电视剧|劇集|官方|' + L + 'm/?v' + R
  + '|official|lyric|歌詞|歌词|' + L + '(?:video|audio|live|sub)' + R + '|版|純享|纯享|畫質|画质|演唱會|演唱会|舞台|' + L + 'ver\\.?' + R);
const TAIL_NOISE = '(?:[\\s\\-_/|–—]+(?:' + NOISE_WORDS + '))+[\\s\\-_/|–—]*$|(?<=\\p{IsHan})(?:\\s*(?:官方|完整版|高清|ktv|mv))+\\s*$|\\s+[\\p{IsHan}\\d]{1,6}版\\s*$';
const tail = text => text.replace(re(TAIL_NOISE, 'giu'), '');
const NAMED = /[【《「『\[〈]\s*([^】》」』\]〉]+?)\s*[】》」』\]〉]/u;
const DASH = re('\\s+[\\-–—~～/／|｜]\\s+|\\s*[–—|｜／～]\\s*|(?<=\\p{IsHan})\\s*[\\-~/－]\\s*|\\s*[\\-~/－]\\s*(?=\\p{IsHan})', 'u');
const SPLIT = re('^.*[^\\s\\-–—].*(?:\\s[\\-–—]\\s|(?<=\\p{IsHan})-(?=\\p{IsHan})).*[^\\s\\-–—|｜].*$', 'u');
const LABEL = re('music|records?|entertainment|studio|channel|media|official|vevo|lyric|ktv|' + L + 'tv' + R + '|'
  + '音樂|音乐|唱片|娛樂|娱乐|官方|頻道|频道|華納|华纳|環球|环球|索尼|相信|滾石|滚石|傳播|传播|影音|製作|制作|歌曲|歌詞|歌词');
const CJK = re("\\p{IsHan}[\\p{IsHan}\\s，,、！!？?·．.']*[\\p{IsHan}！!？?]?", 'u');
const LOOSE_NOISE = re('official|music\\s*video|lyrics?(?:\\s*video)?|' + L + '(?:m/?v|hd|hq|4k|1080p|flac|live|karaoke|ktv|eng\\s*sub|audio|video|with|feat|ft|pinyin)' + R
  + '|官方|完整版|高清|無損音樂|无损音乐|無損|无损|高音質|高音质|純享版?|纯享版?|動態歌詞|动态歌词|歌詞版?|歌词版?|字幕|導唱|导唱|演唱[:：]|修復版?|修复版?', 'giu');

const squeeze = text => text.replace(/\s+/gu, ' ').trim();
const trimMarks = text => text.replace(/^[\s\-–—|｜:：/]+|[\s\-–—|｜:：/]+$/gu, '').trim();
const isNoise = inside => !inside.trim() || NOISE_ONLY.test(inside.trim());

function dropGroups(pattern, text, parentheses) {
  return squeeze(text.replace(pattern, (whole, inside) =>
    isNoise(inside) || ((parentheses || '【[〔'.includes(whole[0])) && CONTEXT.test(inside)) ? ' ' : whole));
}
function dropQuotes(text) {
  return squeeze(text.replace(QUOTE, (whole, inside, start) => {
    const before = text.slice(0, start);
    return DASH.test(before) || NAMED.test(before) || inside.length >= 14 ? ' ' : whole;
  }));
}

/** 中英並列的名字只取中文，例如「晴天 Sunny Day」取「晴天」。 */
export function chinesePart(value) {
  if (!value) return '';
  const part = CJK.exec(value)?.[0].trim();
  return part && part.length < value.trim().length ? part : value.trim();
}

export function makeSong(title, artist = '', context = title + '\n' + artist, named = !!artist.trim()) {
  return {title, artist, context, named, shortTitle: chinesePart(title), shortArtist: chinesePart(artist)};
}

export function guess(videoTitle, channel) {
  const raw = (videoTitle || '').replaceAll('\u3000', ' ').trim(), from = (channel || '').trim();
  let text = raw.replaceAll('#', ' ');
  text = dropGroups(PAREN_GROUP, text, true);
  text = dropGroups(NOISE_GROUP, text, false);
  text = tail(dropQuotes(text)).trim();
  let title = text, artist = '';
  const name = NAMED.exec(text);
  if (name && !SPLIT.test(text.slice(0, name.index))) {
    title = name[1];
    artist = text.slice(0, name.index).trim() || text.slice(name.index + name[0].length).replace(/^[\s\-–—|｜:：]+/u, '').trim();
  } else {
    const dash = DASH.exec(text);
    if (dash) {
      const left = text.slice(0, dash.index), right = text.slice(dash.index + dash[0].length);
      if (left.trim() && right.trim()) { artist = left.trim(); title = right.trim(); }
    }
  }
  title = trimMarks(tail(title));
  artist = trimMarks(artist);
  const named = !!artist;
  if (!named) {
    const owner = from.replace(/\s*-\s*topic$/i, '').replace(/vevo$/i, '').trim();
    if (!LABEL.test(owner)) artist = owner;
  }
  return makeSong(title || text, artist, raw + '\n' + from, named);
}

function words(text) {
  const clean = squeeze(text.replace(LOOSE_NOISE, ' ').replace(/[\p{P}\p{S}]+/gu, ' '));
  let kept = '';
  for (const word of clean.split(' ')) {
    if (kept && kept.length + word.length > 24) break;
    kept += (kept ? ' ' : '') + word;
  }
  return kept.slice(0, 40);
}

/** 搜尋用的文字，從最明確到最寬鬆。 */
export function searches(song) {
  const values = new Set(), add = value => { const clean = squeeze(value); if (clean) values.add(clean); };
  const whole = words(song.context.split('\n')[0]), owner = song.named ? '' : song.artist;
  if (song.named) {
    add(song.shortTitle + ' ' + song.shortArtist); add(whole); add(song.shortTitle); add(song.title + ' ' + song.artist);
  } else if (whole.includes(' ')) {
    add(whole); add(song.shortTitle + ' ' + chinesePart(owner));
  } else {
    add(whole + ' ' + chinesePart(owner)); add(song.title + ' ' + owner);
  }
  add(song.shortTitle);
  if (song.title !== song.shortTitle) add(song.title);
  return [...values];
}

const VARIANTS = {妳: '你', 臺: '台', 翦: '剪', 裏: '里', 蒨: '倩', 菸: '烟', 煙: '烟', 喔: '哦', 癡: '痴', 犟: '强', 裡: '里'};
/** 小寫、簡體、只留文字和數字，用來比較名字。 */
export function key(value) {
  let out = '';
  for (const letter of toSimplified((value || '').toLowerCase())) if (/[\p{L}\p{Nd}]/u.test(letter)) out += VARIANTS[letter] ?? letter;
  return out;
}

const OTHER_VERSION = /(?<![a-z])(?:live|dj|remix|inst\.|instrumental|karaoke|demo|cover|cut|sped|slowed)(?![a-z])|伴奏|純音樂|纯音乐|翻唱|翻自|原唱|片段|加速|降速|和聲|和声|女版|男版|女聲|女声|男聲|男声|粵語|粤语|國語|国语|英文版|日文版|現場|现场|鈴聲|铃声|吉他版|鋼琴版|钢琴版/giu;
const STAGE = /(?<![a-z])live(?![a-z])|現場|现场|演唱會|演唱会|舞台|巡迴|巡回/u;
export const ACCEPT = 0.62;
const REJECT = ACCEPT - 0.01;

export function score(song, track, artist, songMs, candidateMs, synced) {
  const names = compare(song, track, artist);
  let length = 0.5;
  if (songMs > 0 && candidateMs > 0) {
    const difference = Math.abs(songMs - candidateMs), allowed = songMs > candidateMs ? 45000 : 15000;
    length = difference <= 3000 ? 1 : difference <= 8000 ? 0.85 : difference <= allowed ? 0.5 : 0;
  }
  let total = 0.5 * names.title + 0.25 * (names.singer < 0 ? 0.5 : names.singer) + 0.2 * length + (synced ? 0.15 : 0);
  if (length === 0) total -= 0.15;
  if (names.singer < 0 && songMs > 0 && candidateMs > 0 && length <= 0.5) total -= 0.1;
  if (otherVersion((track || '').toLowerCase(), song.context.toLowerCase())) total -= 0.25;
  if (names.title < (names.singer < 0 ? 0.95 : 0.6)) total = Math.min(total, REJECT);
  if (names.singer >= 0 && names.singer < 0.3) total = Math.min(total - 0.15, REJECT);
  return total;
}
function otherVersion(track, context) {
  for (const [kind] of track.matchAll(OTHER_VERSION)) if (STAGE.test(kind) ? !STAGE.test(context) : !key(context).includes(key(kind))) return true;
  return false;
}
function compare(song, track, artist) {
  const context = key(song.context), parts = singers(artist);
  let singer = -1;
  for (const part of parts) { const name = key(part); if (name.length >= 2 && context.includes(name)) singer = 1; }
  if (singer < 1 && song.artist.trim()) {
    let best = 0;
    for (const part of parts) best = Math.max(best, similar(song.artist, part), similar(song.shortArtist, part));
    const comparable = song.named && isChinese(song.artist) === isChinese(artist);
    if (best >= 0.3 || comparable) singer = best;
  }
  let plain = key(plainName(track));
  for (const part of parts) plain = without(plain, key(part));
  plain = without(plain, key(song.shortArtist));
  let title = 0;
  for (const name of [song.title, song.shortTitle, ...(song.named ? [song.artist, song.shortArtist] : [])]) {
    const wanted = key(name);
    title = Math.max(title, similarKeys(wanted, plain));
    for (const part of parts) title = Math.max(title, similarKeys(without(wanted, key(part)), plain));
  }
  if (singer === 1 && plain.length >= 2 && context.includes(plain) && !parts.some(part => key(part) === plain))
    title = Math.max(title, Math.min(0.9, 0.7 + 0.04 * plain.length));
  const digits = /\d+/.exec(plain)?.[0];
  if (title < 1 && digits && !context.includes(digits)) title = Math.min(title, 0.5);
  return {title, singer};
}
const without = (text, name) => name.length < 2 || text.length <= name.length ? text : text.replaceAll(name, '');
const isChinese = text => /\p{Script=Han}/u.test(text || '');
export function singers(artist) {
  if (!artist?.trim()) return [];
  const parts = new Set([artist.trim()]);
  for (const part of artist.split(/\s*(?:\/|、|,|，|&|＆|;|；)\s*|\s+(?:feat\.?|ft\.?|x|×|with)\s+/iu)) if (part.trim()) parts.add(part.trim());
  parts.add(chinesePart(artist));
  return [...parts];
}
export function plainName(track) {
  return (track || '').replace(/[(（\[【][^)）\]】]*[)）\]】]/gu, ' ').trim() || track || '';
}
const similar = (a, b) => similarKeys(key(a), key(b));
function similarKeys(x, y) {
  if (!x || !y) return 0;
  if (x === y) return 1;
  if ((x.length >= 2 && y.includes(x)) || (y.length >= 2 && x.includes(y))) return 0.85;
  const pairs = new Map();
  for (let i = 0; i + 1 < x.length; i++) pairs.set(x.slice(i, i + 2), (pairs.get(x.slice(i, i + 2)) || 0) + 1);
  let common = 0;
  for (let i = 0; i + 1 < y.length; i++) { const pair = y.slice(i, i + 2), left = pairs.get(pair); if (left > 0) { common++; pairs.set(pair, left - 1); } }
  return 2 * common / Math.max(1, x.length - 1 + y.length - 1);
}
