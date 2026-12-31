// 簡繁轉換，用 Android 版同一份精簡 OpenCC 字典（Apache License 2.0）。
const characters = new Map(), phrases = new Map(), simplified = new Map(), simplifiedOnly = new Set();
let longest = 1, loading;

export function useDictionary(text) {
  const traditional = new Set();
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const tab = line.indexOf('\t');
    if (tab <= 0) continue;
    const key = line.slice(0, tab), value = line.slice(tab + 1);
    if ([...key].length === 1) {
      characters.set(key, value);
      for (const letter of value) traditional.add(letter);
    } else {
      phrases.set(key, value);
      longest = Math.max(longest, key.length);
    }
  }
  for (const key of characters.keys()) if (!traditional.has(key)) simplifiedOnly.add(key);
  for (const [key, value] of characters) if ([...value].length === 1 && value !== key && !simplified.has(value)) simplified.set(value, key);
}

/** 第一次要比對或顯示歌詞時才載入，不拖慢開啟。載入失敗下次會再試。 */
export function loadDictionary() {
  if (characters.size) return Promise.resolve();
  loading ??= fetch(new URL('../data/s2tw.txt', import.meta.url)).then(response => {
    if (!response.ok) throw Error('字典讀取失敗');
    return response.text();
  }).then(useDictionary).finally(() => { loading = null; });
  return loading;
}

export function looksSimplified(text) {
  let count = 0;
  for (const letter of text || '') if (simplifiedOnly.has(letter) && ++count >= 2) return true;
  return false;
}

export function toSimplified(text) {
  let out = '';
  for (const letter of text || '') out += simplified.get(letter) ?? letter;
  return out;
}

export function toTraditional(text) {
  if (!text || !characters.size) return text || '';
  let out = '', i = 0;
  while (i < text.length) {
    let matched = false;
    for (let length = Math.min(longest, text.length - i); length >= 2; length--) {
      const replacement = phrases.get(text.slice(i, i + length));
      if (replacement !== undefined) { out += replacement; i += length; matched = true; break; }
    }
    if (matched) continue;
    const letter = String.fromCodePoint(text.codePointAt(i));
    out += characters.get(letter) ?? letter;
    i += letter.length;
  }
  return out;
}
