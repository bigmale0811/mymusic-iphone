// 歌曲、音訊和歌詞都存在這支手機的 IndexedDB。音訊存 ArrayBuffer：WebKit 存 Blob 有過讀不回來的問題。
let opened;
const answer = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

function open() {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('mymusic-files', 1);
    request.onupgradeneeded = () => { for (const name of ['songs', 'audio', 'lyrics']) request.result.createObjectStore(name, {keyPath: 'id'}); };
    request.onsuccess = () => {
      const database = request.result;
      // iOS 會在背景收掉連線，下次要重新打開。
      database.onclose = () => { opened = null; };
      database.onversionchange = () => { database.close(); opened = null; };
      resolve(database);
    };
    request.onerror = () => { opened = null; reject(request.error); };
    request.onblocked = () => { opened = null; reject(Error('請關閉其他 MyMusic 分頁再試')); };
  });
  return opened;
}

async function use(stores, mode, action, again = true) {
  try {
    const transaction = (await open()).transaction(stores, mode);
    const finished = new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error || Error('沒有存完'));
    });
    const result = action(...stores.map(name => transaction.objectStore(name)));
    const [value] = await Promise.all([result, finished]);
    return value;
  } catch (error) {
    if (again && ['InvalidStateError', 'UnknownError', 'AbortError'].includes(error?.name)) { opened = null; return use(stores, mode, action, false); }
    if (error?.name === 'QuotaExceededError') throw Error('手機空間不夠，先刪掉一些歌再匯入');
    throw error;
  }
}

export const allSongs = () => use(['songs'], 'readonly', songs => answer(songs.getAll()));
export const audioOf = id => use(['audio'], 'readonly', audio => answer(audio.get(id)));
export const lyricsOf = id => use(['lyrics'], 'readonly', lyrics => answer(lyrics.get(id)));
/** 歌曲資料、音訊、歌詞一起存；中途失敗就全部不留。 */
export const addSong = (song, bytes, lyrics) => use(['songs', 'audio', 'lyrics'], 'readwrite', (songs, audio, words) => {
  songs.put(song); audio.put({id: song.id, bytes, type: song.type});
  if (lyrics) words.put({...lyrics, id: song.id});
});
export const saveSong = song => use(['songs'], 'readwrite', songs => { songs.put(song); });
export const saveLyrics = (id, value) => use(['lyrics'], 'readwrite', lyrics => { lyrics.put({...value, id}); });
export const removeSong = id => use(['songs', 'audio', 'lyrics'], 'readwrite', (...stores) => { for (const store of stores) store.delete(id); });
