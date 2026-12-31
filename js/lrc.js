// 讀 .lrc、找出現在唱到哪一句。與 Android 版的 Lyrics 相同。
const STAMP = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;

/** 沒有時間軸的歌詞會平均分配時間，synced 為 false。時間單位是秒。 */
export function parseLyrics(text, duration = 0) {
  const timed = [], plain = [];
  let offset = 0;
  for (const raw of String(text || '').replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    let line = raw.trim();
    if (!line) { plain.push(''); continue; }
    if (line.startsWith('{')) continue;
    const shift = /^\[offset:\s*([+-]?\d+)\s*\]/i.exec(line);
    if (shift) { offset = Number(shift[1]) / 1000; continue; }
    const times = [];
    for (let stamp; (stamp = STAMP.exec(line)); line = line.slice(stamp[0].length))
      times.push(Number(stamp[1]) * 60 + Number(stamp[2]) + (stamp[3] ? Number(stamp[3]) / 10 ** stamp[3].length : 0));
    const words = line.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').trim();
    if (!times.length) { if (!/^\[[a-zA-Z#]+:.*\]$/.test(line)) plain.push(words); continue; }
    for (const time of times) timed.push({time: Math.max(0, time - offset), text: words});
  }
  if (timed.length) return {synced: true, lines: timed.map((line, i) => ({...line, i})).sort((a, b) => a.time - b.time || a.i - b.i).map(({time, text}) => ({time, text}))};
  while (plain.length && !plain[0]) plain.shift();
  while (plain.length && !plain.at(-1)) plain.pop();
  const length = duration > 0 ? duration : 240, start = length / 12, span = length * 0.9 - start;
  return {synced: false, lines: plain.map((words, i) => ({time: start + span * i / plain.length, text: words}))};
}

export function lineAt(lines, position) {
  let low = 0, high = lines.length - 1, found = -1;
  while (low <= high) { const middle = (low + high) >> 1; if (lines[middle].time <= position) { found = middle; low = middle + 1; } else high = middle - 1; }
  return found;
}

/** 這一句唱了多少（0 到 1），給變色用。間奏很長時不會拖到下一句才唱完。 */
export function progressAt(lines, index, position, duration) {
  if (index < 0 || index >= lines.length) return 0;
  const start = lines[index].time, end = lines[index + 1]?.time ?? (duration > start ? duration : start + 5);
  const sung = Math.max(0.4, Math.min(end - start, Math.max(1.5, lines[index].text.length * 0.45)));
  return Math.max(0, Math.min(1, (position - start) / sung));
}

/** 歌詞檔可能是 UTF-8、UTF-16、Big5 或 GB18030。 */
export function decodeText(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes);
  for (const name of ['utf-8', 'big5', 'gb18030']) try { return new TextDecoder(name, {fatal: true}).decode(bytes); } catch {}
  return new TextDecoder().decode(bytes);
}

/** 「歌名 (有人聲).mp3」「歌名 (無人聲).mp3」「歌名.lrc」視為同一首歌。 */
export function baseName(fileName) { return String(fileName).replace(/\.[^.]{1,5}$/, '').normalize('NFC').trim(); }
export function looseName(fileName) {
  return baseName(fileName).replace(/\s*我調過的(?:\s*\d+)?$/, '').replace(/\s*[(（](?:有人聲|無人聲|沒有人聲|留和聲|伴奏|原唱|去人聲|instrumental|vocals?)[)）]/giu, '').replace(/\s+/g, ' ').trim().toLowerCase();
}
