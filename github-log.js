export const logRepository = 'martinerla/sipky-testy';
const api = 'https://api.github.com/repos/' + logRepository;
const limit = 16 * 1024 * 1024;
const encoder = new TextEncoder();

export class GitHubUploadError extends Error {}

function message(status) {
  if (status === 401) return 'GitHub klíč nepřijal. Zkontroluj, jestli je správný a platný.';
  if (status === 403 || status === 404) return 'Zkontroluj, že klíč má pro sipky-testy přístup Contents: Read and write.';
  if (status === 409 || status === 422) return 'GitHub soubor nepřijal. Zkus odeslat záznamy znovu.';
  return 'GitHub je momentálně nedostupný. Záznamy máš stále v telefonu.';
}

async function request(path, token, body) {
  try {
    return await fetch(api + path, {
      method: body ? 'PUT' : 'GET',
      headers: {
        Accept: !body && path.startsWith('/contents/') ? 'application/vnd.github.object+json' : 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        'X-GitHub-Api-Version': '2026-03-10',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body && JSON.stringify(body),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new GitHubUploadError('Spojení s GitHubem se nepodařilo. Záznamy máš stále v telefonu.');
  }
}

export async function connectPrivateLog(token) {
  if (!/^github_pat_[A-Za-z0-9_]+$/.test(token)) {
    throw new GitHubUploadError('Vlož osobní klíč s omezeným přístupem, který začíná github_pat_.');
  }
  const response = await request('', token);
  if (!response.ok) throw new GitHubUploadError(message(response.status));
  const repo = await response.json();
  if (repo.full_name !== logRepository || repo.private !== true || repo.visibility !== 'private') {
    throw new GitHubUploadError('Záznamy lze odeslat jen do soukromého repozitáře sipky-testy.');
  }
  if (!repo.default_branch || repo.archived || repo.disabled) {
    throw new GitHubUploadError('Soukromý repozitář teď není připravený k zápisu.');
  }
  return repo.default_branch;
}

export function splitLogBatches(shots) {
  const batches = [];
  let batch = [], size = 0;
  for (const shot of shots) {
    const bytes = shot.before.size + shot.after.size + encoder.encode(JSON.stringify(shot.details)).length + 2048;
    if (bytes > limit) throw new GitHubUploadError('Jeden ze záznamů je pro přímé odeslání příliš velký. Použij stažení ZIPu.');
    if (size + bytes > limit) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(shot);
    size += bytes;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('');
}

async function identify(bytes) {
  const header = encoder.encode('blob ' + bytes.length + '\0');
  const object = new Uint8Array(header.length + bytes.length);
  object.set(header);
  object.set(bytes, header.length);
  return hex(await crypto.subtle.digest('SHA-1', object));
}

function toBase64(bytes) {
  // Use three-byte boundaries so that only the last piece can contain padding.
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 12288) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 12288))));
  }
  return chunks.join('');
}

export async function uploadLogArchive(archive, token, branch, at) {
  if (archive.size > limit) throw new GitHubUploadError('Balíček je pro přímé odeslání příliš velký. Použij stažení ZIPu.');
  const bytes = new Uint8Array(await archive.arrayBuffer());
  const sha = await identify(bytes);
  const name = 'sipky-' + at.slice(0, 10) + '-' + sha.slice(0, 16) + '.zip';
  const path = 'zaznamy/' + name;
  const endpoint = '/contents/' + path;
  const ref = '?ref=' + encodeURIComponent(branch);
  const existing = await request(endpoint + ref, token);
  if (existing.ok) {
    if ((await existing.json()).sha === sha) return path;
    throw new GitHubUploadError('Na GitHubu už je jiný soubor se stejným názvem.');
  }
  if (existing.status !== 404) throw new GitHubUploadError(message(existing.status));

  const upload = await request(endpoint, token, { branch, message: 'Přidat testovací záznamy šipek', content: toBase64(bytes) });
  if (upload.ok && (await upload.json()).content?.sha === sha) return path;
  if (upload.status === 409 || upload.status === 422) {
    const committed = await request(endpoint + ref, token);
    if (committed.ok && (await committed.json()).sha === sha) return path;
  }
  throw new GitHubUploadError(message(upload.status));
}
