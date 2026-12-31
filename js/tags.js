// 讀出音樂檔裡的歌名、歌手、封面和內嵌歌詞（ID3v2、MP4／M4A、FLAC）。讀不懂就回空的，不擋匯入。
const latin = new TextDecoder('latin1');

function text(bytes, encoding) {
  if (encoding === 1 || encoding === 2) {
    const big = encoding === 2 || (bytes[0] === 0xFE && bytes[1] === 0xFF);
    return new TextDecoder(big ? 'utf-16be' : 'utf-16le').decode(bytes);
  }
  if (encoding === 3 || bytes.every(b => b < 128)) return new TextDecoder().decode(bytes);
  // 標示成 Latin-1 的中文標籤，多半其實是 UTF-8、Big5 或 GBK。
  for (const name of ['utf-8', 'big5', 'gb18030']) try { return new TextDecoder(name, {fatal: true}).decode(bytes); } catch {}
  return latin.decode(bytes);
}
const clean = value => value.replace(/\0+$/, '').split('\0').filter(Boolean).join(' / ').trim();
const image = (bytes, type) => bytes.length > 100 ? new Blob([bytes], {type: /png/i.test(type) || bytes[0] === 0x89 ? 'image/png' : 'image/jpeg'}) : null;
/** 找字串結尾：UTF-16 是兩個 0，其他是一個。 */
function endOf(bytes, from, encoding) {
  const step = encoding === 1 || encoding === 2 ? 2 : 1;
  for (let i = from; i + step <= bytes.length; i += step) if (!bytes[i] && (step === 1 || !bytes[i + 1])) return [i, i + step];
  return [bytes.length, bytes.length];
}

function id3(all, found) {
  const version = all[3], flags = all[5], seven = at => (all[at] & 127) << 21 | (all[at + 1] & 127) << 14 | (all[at + 2] & 127) << 7 | all[at + 3] & 127;
  let data = all.subarray(10, 10 + seven(6));
  const undo = bytes => { const out = []; for (let i = 0; i < bytes.length; i++) { out.push(bytes[i]); if (bytes[i] === 0xFF && bytes[i + 1] === 0) i++; } return new Uint8Array(out); };
  if (flags & 0x80 && version < 4) data = undo(data);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const small = version === 2, header = small ? 6 : 10;
  const sizeAt = at => small ? data[at] << 16 | data[at + 1] << 8 | data[at + 2]
    : version === 4 ? (data[at] & 127) << 21 | (data[at + 1] & 127) << 14 | (data[at + 2] & 127) << 7 | data[at + 3] & 127 : view.getUint32(at);
  let at = flags & 0x40 && !small ? (version === 4 ? sizeAt(0) : view.getUint32(0) + 4) : 0;
  while (at + header < data.length && data[at]) {
    const name = latin.decode(data.subarray(at, at + (small ? 3 : 4))), size = sizeAt(at + (small ? 3 : 4)), extra = small ? 0 : data[at + 9];
    if (size <= 0 || at + header + size > data.length) break;
    let body = data.subarray(at + header, at + header + size);
    at += header + size;
    if (version === 4 && extra & 1) body = body.subarray(4);
    if (version === 4 && extra & 2) body = undo(body);
    const encoding = body[0], field = {TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album'}[name];
    if (field) found[field] = clean(text(body.subarray(1), encoding));
    else if ((name === 'APIC' || name === 'PIC') && !found.cover) {
      const [typeEnd, afterType] = small ? [4, 4] : endOf(body, 1, 0);
      found.cover = image(body.subarray(endOf(body, afterType + 1, encoding)[1]), latin.decode(body.subarray(1, typeEnd)));
    } else if (name === 'USLT' || name === 'ULT') found.lyrics = clean(text(body.subarray(endOf(body, 4, encoding)[1]), encoding));
  }
}

function mp4(all, found) {
  const view = new DataView(all.buffer, all.byteOffset, all.byteLength);
  const fields = {'\u00a9nam': 'title', '\u00a9ART': 'artist', '\u00a9alb': 'album', '\u00a9lyr': 'lyrics'};
  const walk = (from, end) => {
    for (let at = from; at + 8 <= end;) {
      let size = view.getUint32(at), header = 8;
      const name = latin.decode(all.subarray(at + 4, at + 8));
      if (size === 1 && at + 16 <= end) { size = Number(view.getBigUint64(at + 8)); header = 16; }
      if (size === 0) size = end - at;
      if (size < header || at + size > end) return;
      if (['moov', 'udta', 'ilst'].includes(name)) walk(at + header, at + size);
      else if (name === 'meta') walk(at + header + 4, at + size);
      else if ((fields[name] || name === 'covr') && size > header + 16) {
        const bytes = all.subarray(at + header + 16, at + header + view.getUint32(at + header));
        if (name === 'covr') found.cover ??= image(bytes, view.getUint32(at + header + 8) === 14 ? 'png' : 'jpeg');
        else found[fields[name]] = new TextDecoder().decode(bytes).trim();
      }
      at += size;
    }
  };
  walk(0, all.length);
}

function flac(all, found) {
  const view = new DataView(all.buffer, all.byteOffset, all.byteLength), utf8 = new TextDecoder();
  for (let at = 4, last = false; !last && at + 4 < all.length;) {
    const kind = all[at] & 127, size = view.getUint32(at) & 0xFFFFFF, body = at + 4;
    last = !!(all[at] & 128); at = body + size;
    if (at > all.length) return;
    if (kind === 4) {
      let p = body + 4 + view.getUint32(body, true);
      for (let left = view.getUint32(p, true), q = p + 4; left-- > 0 && q + 4 <= at;) {
        const length = view.getUint32(q, true), [name, ...value] = utf8.decode(all.subarray(q + 4, q + 4 + length)).split('=');
        const field = {TITLE: 'title', ARTIST: 'artist', ALBUM: 'album', LYRICS: 'lyrics'}[name.toUpperCase()];
        if (field) found[field] = value.join('=').trim();
        q += 4 + length;
      }
    } else if (kind === 6 && !found.cover) {
      const typeLength = view.getUint32(body + 4), type = latin.decode(all.subarray(body + 8, body + 8 + typeLength));
      const p = body + 8 + typeLength, described = view.getUint32(p), q = p + 4 + described + 16;
      found.cover = image(all.subarray(q + 4, q + 4 + view.getUint32(q)), type);
    }
  }
}

export function readTags(buffer) {
  const all = new Uint8Array(buffer), found = {title: '', artist: '', album: '', lyrics: '', cover: null};
  try {
    const head = latin.decode(all.subarray(0, 12));
    if (head.startsWith('ID3')) id3(all, found);
    else if (head.slice(4, 8) === 'ftyp') mp4(all, found);
    else if (head.startsWith('fLaC')) flac(all, found);
  } catch { /* 標籤壞掉的檔案照樣可以播。 */ }
  return found;
}
