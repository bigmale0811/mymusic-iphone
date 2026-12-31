// 上網找歌詞。瀏覽器只能問允許跨網站讀取的服務，所以這裡只有 LRCLIB；Android 版另外會問的網易雲與酷狗不行。
import {ACCEPT, guess, makeSong, score, searches} from './match.js';
import {loadDictionary} from './chinese.js';

const SITE = 'https://lrclib.net/api/search?';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export class SiteBusy extends Error {}

async function ask(params, fetcher, pauses) {
  for (let attempt = 0; ; attempt++) {
    let response;
    try { response = await fetcher(SITE + new URLSearchParams(params), {signal: AbortSignal.timeout?.(15000)}); }
    catch { throw new SiteBusy(navigator.onLine === false ? '手機沒有網路' : '連不上歌詞網站'); }
    if (response.ok) return response.json();
    if ((response.status === 429 || response.status >= 500) && attempt < pauses.length) { await wait(pauses[attempt]); continue; }
    throw new SiteBusy('歌詞網站現在太忙');
  }
}

function candidates(items, song, duration) {
  return (Array.isArray(items) ? items : []).slice(0, 10).filter(item => !item.instrumental && (item.syncedLyrics?.trim() || item.plainLyrics?.trim())).map(item => {
    const synced = !!item.syncedLyrics?.trim(), track = item.trackName || item.name || '', artist = item.artistName || '';
    return {id: item.id, source: 'LRCLIB', track, artist, duration: item.duration || 0, synced, text: synced ? item.syncedLyrics : item.plainLyrics,
      score: score(song, track, artist, duration * 1000, (item.duration || 0) * 1000, synced)};
  });
}

/** 歌曲標籤有歌手就直接用；YouTube 影片從影片名稱和頻道猜；都沒有就從檔名猜。 */
export const songOf = ({title, artist, channel}) => channel !== undefined ? guess(title, channel) : artist ? makeSong(guess(title, '').title, artist, title + '\n' + artist, true) : guess(title, '');

/** 自動找歌詞：所有候選由好到壞。全部問過才會說沒有；網站沒回應時丟 SiteBusy。 */
export async function findLyrics(info, duration, {text = '', fetcher = fetch, pauses = [1000, 2000]} = {}) {
  await loadDictionary();
  const song = songOf(info), found = new Map();
  let failure = null, answered = false;
  const search = async params => {
    try { for (const item of candidates(await ask(params, fetcher, pauses), song, duration)) if (!found.has(item.id)) found.set(item.id, item); answered = true; }
    catch (error) { failure = error; }
  };
  const questions = text ? [{q: text}] : [...(song.named ? [{track_name: song.shortTitle, artist_name: song.shortArtist}] : []), ...searches(song).slice(0, 3).map(q => ({q}))];
  for (const params of questions) {
    if (failure || [...found.values()].some(item => item.synced && item.score >= 0.95)) break;
    await search(params);
  }
  const list = [...found.values()].sort((a, b) => b.score - a.score || b.synced - a.synced);
  if (failure && !list.some(item => item.score >= ACCEPT) && (!answered || !text)) throw failure;
  return list;
}
export const accepted = list => list.find(item => item.score >= ACCEPT) || null;
