import { connectPrivateLog, GitHubUploadError, splitLogBatches, uploadLogArchive } from './github-log.js?v=5';

const storeName = 'shots';
let database;

function openDatabase() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open('na-terc-test-log', 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'id', autoIncrement: true });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => {
      database = undefined;
      throw error;
    });
  }
  return database;
}

async function transaction(mode, makeRequest) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const request = makeRequest(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error ?? request.error);
  });
}

function jpeg(frame) {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    canvas.width = frame.width;
    canvas.height = frame.height;
    canvas.getContext('2d').putImageData(frame, 0, 0);
    canvas.toBlob(blob => {
      canvas.width = canvas.height = 1;
      if (blob?.type === 'image/jpeg') resolve(blob);
      else reject(new Error('Snímek se nepodařilo převést na JPEG.'));
    }, 'image/jpeg', .91);
  });
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function crc32(data) {
  let value = 0xffffffff;
  for (const byte of data) value = (value >>> 8) ^ crcTable[(value ^ byte) & 255];
  return (value ^ 0xffffffff) >>> 0;
}

export async function makeLogArchive(shots, exportedAt = new Date().toISOString()) {
  const manifest = { format: 'na-terc-test-log', version: 1, exportedAt, shots: [] };
  const entries = [];
  for (const { id, before, after, details } of shots) {
    const path = 'hody/' + String(id).padStart(4, '0');
    const beforeFile = path + '-pred.jpg', afterFile = path + '-po.jpg';
    const { images, ...rest } = details;
    manifest.shots.push({ id, ...rest, images: {
      before: { ...images.before, file: beforeFile },
      after: { ...images.after, file: afterFile },
    } });
    entries.push([beforeFile, before], [afterFile, after]);
  }
  entries.unshift(['zaznamy.json', new Blob([JSON.stringify(manifest, null, 2) + '\n'])]);
  if (entries.length >= 65535) throw new Error('Záznamů je pro jeden balíček příliš mnoho.');

  // JPEGs are already compressed. Store them directly using the standard ZIP headers.
  const encode = new TextEncoder();
  const files = [];
  const directory = [];
  let offset = 0, directoryLength = 0;
  for (const [name, blob] of entries) {
    const fname = encode.encode(name);
    const data = new Uint8Array(await blob.arrayBuffer());
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(12, 0x21, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, fname.length, true);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint16(14, 0x21, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, fname.length, true);
    entry.setUint32(42, offset, true);
    files.push(local.buffer, fname, blob);
    directory.push(entry.buffer, fname);
    offset += local.byteLength + fname.length + data.length;
    directoryLength += entry.byteLength + fname.length;
    if (offset + directoryLength >= 0xffffffff) throw new Error('Záznamy se nevejdou do jednoho balíčku.');
  }
  const footer = new DataView(new ArrayBuffer(22));
  footer.setUint32(0, 0x06054b50, true);
  footer.setUint16(8, entries.length, true);
  footer.setUint16(10, entries.length, true);
  footer.setUint32(12, directoryLength, true);
  footer.setUint32(16, offset, true);
  return new Blob([...files, ...directory, footer.buffer], { type: 'application/zip' });
}

export function initShotLog(byId) {
  const enabled = byId('log-enabled');
  const download = byId('log-download');
  const clear = byId('log-clear');
  const status = byId('log-status');
  const file = byId('log-file');
  const upload = byId('github-upload');
  const tokenInput = byId('github-token');
  const githubStatus = byId('github-status');
  window.addEventListener('pagehide', () => { tokenInput.value = ''; });
  let downloadUrl;
  let count = 0, pending = 0, available = false, shooting = false;
  let queue = Promise.resolve();

  function display(message) {
    enabled.disabled = !available || shooting;
    download.disabled = !available || !count || Boolean(pending);
    clear.disabled = download.disabled;
    upload.disabled = download.disabled;
    status.textContent = message ?? (count ? 'Uložené hody: ' + count : 'Zatím žádné uložené hody.');
  }

  function resetExport() {
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = undefined;
    file.hidden = true;
    file.removeAttribute('href');
  }

  function enqueue(action, working, success, failure) {
    pending++;
    display(working);
    const result = queue.then(action).then(value => {
      display(success);
      return value;
    }).catch(() => {
      display(failure);
      return null;
    }).finally(() => {
      pending--;
      if (!pending) display(status.textContent);
    });
    queue = result;
    return result;
  }

  void enqueue(async () => {
    count = await transaction('readonly', store => store.count());
    available = true;
  }, 'Načítám uložené hody…', undefined, 'V tomto prohlížeči se nepodařilo otevřít místní úložiště.');

  download.addEventListener('click', () => {
    void enqueue(async () => {
      const shots = await transaction('readonly', store => store.getAll());
      const archive = await makeLogArchive(shots);
      resetExport();
      downloadUrl = URL.createObjectURL(archive);
      file.href = downloadUrl;
      file.download = 'sipky-test-' + new Date().toISOString().slice(0, 19).replaceAll(':', '-') + '.zip';
      file.hidden = false;
      file.click();
    }, 'Připravuji balíček…', 'Balíček byl připraven ke stažení. Uložené hody: ' + count, 'Balíček se nepodařilo připravit.');
  });
  upload.addEventListener('click', () => {
    const token = tokenInput.value.trim();
    let sent = 0;
    githubStatus.textContent = 'Připojuji se k soukromému repozitáři…';
    void enqueue(async () => {
      try {
        const shots = (await transaction('readonly', store => store.getAll())).filter(shot => !shot.githubPath);
        if (!shots.length) {
          githubStatus.textContent = 'Všechny uložené hody už jsou na GitHubu.';
          return;
        }
        const branch = await connectPrivateLog(token);
        for (const batch of splitLogBatches(shots)) {
          githubStatus.textContent = 'Odesílám hody na GitHub (' + sent + ' z ' + shots.length + ')…';
          // A retry builds the same archive, so a connection lost after upload cannot duplicate it.
          const at = batch.at(-1).details.recordedAt;
          const archive = await makeLogArchive(batch, at);
          const path = await uploadLogArchive(archive, token, branch, at);
          await transaction('readwrite', store => {
            let last;
            for (const shot of batch) last = store.put({ ...shot, githubPath: path });
            return last;
          });
          sent += batch.length;
        }
        githubStatus.textContent = 'Uloženo na GitHubu. Odeslané hody: ' + sent + '.';
      } catch (error) {
        const reason = error instanceof GitHubUploadError ? error.message : 'Přenos se nepodařilo dokončit. Místní záznamy zůstaly uložené.';
        githubStatus.textContent = (sent ? 'Odeslané hody: ' + sent + '. ' : '') + reason;
      }
    }, 'Připravuji záznamy k odeslání…', undefined, 'Záznamy se nepodařilo připravit.');
  });
  clear.addEventListener('click', () => {
    if (!window.confirm('Smazat všechny testovací záznamy z tohoto prohlížeče?')) return;
    void enqueue(async () => {
      await transaction('readwrite', store => store.clear());
      count = 0;
      resetExport();
    }, 'Mažu testovací záznamy…', undefined, 'Záznamy se nepodařilo smazat.');
  });

  return {
    get enabled() { return available && enabled.checked; },
    setShooting(active) {
      if (shooting === active) return;
      shooting = active;
      display(status.textContent);
    },
    save(beforeFrame, afterFrame, details) {
      return enqueue(async () => {
        const [before, after] = await Promise.all([jpeg(beforeFrame), jpeg(afterFrame)]);
        const id = await transaction('readwrite', store => store.add({ before, after, details }));
        count++;
        if (downloadUrl) resetExport();
        return id;
      }, 'Ukládám snímky a výsledek…', undefined, 'Hod se započítal, ale fotky se nepodařilo uložit. Zkontroluj místo v telefonu.');
    },
    remove(savedId) {
      return enqueue(async () => {
        const id = await savedId;
        if (id === null) return;
        const removed = await transaction('readwrite', store => {
          const req = store.getKey(id);
          req.onsuccess = () => { if (req.result !== undefined) store.delete(id); };
          return req;
        });
        if (removed !== undefined) {
          count--;
          if (downloadUrl) resetExport();
        }
      }, 'Odebírám vrácený hod…', undefined, 'Vrácený hod se nepodařilo ze záznamů odebrat.');
    },
  };
}

