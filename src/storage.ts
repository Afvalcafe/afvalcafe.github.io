// Server-side storage through git-as-backend-central (gacb): a private data repo that the site never holds a token
// for. src/config.json carries a gacb share id + secret (see tools/setup_gacb.py), not a GitHub token. Same pattern
// as tjoortje.nl, see appdev/projects/gacb-design.md. Without a config (dev, tests) it falls back to localStorage, so
// nothing reaches the real repo by accident and everything still works within one browser.
//
// Files are plain text at repo paths (bingo/<name>.json, receipts/<id>.json, receipts/<id>.img). Writes are
// read-modify-write: `modify` re-reads and re-applies the change when somebody else committed in between.

import config from './config.json';

interface GacbConfig {
  endpoint: string;
  shareId: string;
  secret: string;
}

export type Files = Record<string, string | undefined>;

export interface Storage {
  readonly kind: 'gacb' | 'local';
  read(paths: string[]): Promise<Files>;
  // `change` gets the current text of `paths` (undefined = not there) and returns the files to write (null deletes a
  // file; no changes at all = nothing to write) plus a result for the caller. It may run more than once.
  modify<R>(
    paths: string[],
    change: (current: Files) => { changes: Record<string, string | null>; result: R },
    message: string,
  ): Promise<R>;
}

class Conflict extends Error {}

async function call<T>(endpoint: string, path: string, body: unknown): Promise<T> {
  const res = await fetch(`${endpoint}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    if (data.error === 'conflict') throw new Conflict();
    throw new Error(`gacb ${path} failed: ${data.error ?? res.status}`);
  }
  return data;
}

export function gacbStorage({ endpoint, shareId, secret }: GacbConfig): Storage {
  let session: Promise<string> | undefined;
  const join = async () => (await call<{ sessionToken: string }>(endpoint, `/shares/${shareId}/join`, { secret })).sessionToken;

  async function proxy<T>(op: string, opArgs?: unknown): Promise<T> {
    session ??= join();
    const send = async () =>
      call<T>(endpoint, `/shares/${shareId}/proxy`, { sessionToken: await session, secret, op, opArgs });
    try {
      return await send();
    } catch (e) {
      if (e instanceof Error && e.message.includes('unauthorized')) {
        session = join();
        return send();
      }
      throw e;
    }
  }

  async function snapshot(paths: string[]) {
    const snap = await proxy<{ revision: string | null; files: Record<string, string> }>('read');
    const there = paths.filter((p) => p in snap.files);
    const texts = there.length ? (await proxy<{ files: Record<string, string> }>('readFiles', { paths: there })).files : {};
    return { revision: snap.revision, files: Object.fromEntries(paths.map((p) => [p, texts[p]])) as Files };
  }

  return {
    kind: 'gacb',
    async read(paths) {
      return (await snapshot(paths)).files;
    },
    async modify(paths, change, message) {
      for (let attempt = 0; ; attempt++) {
        const { revision, files } = await snapshot(paths);
        const { changes, result } = change(files);
        if (Object.keys(changes).length === 0) return result;
        try {
          await proxy('write', { changes, message, expectedRevision: revision });
          return result;
        } catch (e) {
          if (!(e instanceof Conflict) || attempt >= 4) throw e;
        }
      }
    },
  };
}

function localStorageStorage(): Storage {
  const key = (p: string) => `afvalcafe-store:${p}`;
  const read = (paths: string[]): Files => Object.fromEntries(paths.map((p) => [p, localStorage.getItem(key(p)) ?? undefined]));
  return {
    kind: 'local',
    async read(paths) {
      return read(paths);
    },
    async modify(paths, change) {
      const { changes, result } = change(read(paths));
      for (const [p, text] of Object.entries(changes)) {
        if (text === null) localStorage.removeItem(key(p));
        else localStorage.setItem(key(p), text);
      }
      return result;
    },
  };
}

// `npm run dev` and the tests use localStorage; VITE_REPO_STORE=1 npm run dev tries the real repo and
// VITE_LOCAL_STORE=1 npm run build forces local in a build.
const useGacb = import.meta.env.PROD ? !import.meta.env.VITE_LOCAL_STORE : !!import.meta.env.VITE_REPO_STORE;
const gacb = (config as { gacb: GacbConfig | null }).gacb;

export const storage: Storage = useGacb && gacb ? gacbStorage(gacb) : localStorageStorage();
