const TOKEN = process.env.GITHUB_TOKEN ?? '';
export const problems: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function request(url: string, init: RequestInit = {}, tries = 3): Promise<Response | null> {
  const host = new URL(url).hostname;
  const headers = new Headers(init.headers);
  headers.set('user-agent', 'repo-radar');
  // Tokenul pleacă doar către API-ul GitHub.
  if (host === 'api.github.com' && TOKEN) headers.set('authorization', `Bearer ${TOKEN}`);
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(30_000) });
      if (r.ok || r.status === 404) return r;
      if ((r.status === 403 || r.status === 429 || r.status >= 500) && i < tries) {
        const wait = Number(r.headers.get('retry-after')) || i * 10;
        await sleep(Math.min(wait, 70) * 1000);
        continue;
      }
      problems.push(`${host} ${r.status}: ${url.slice(0, 140)}`);
      return null;
    } catch (e) {
      if (i === tries) {
        problems.push(`${host} ${(e as Error).name}: ${url.slice(0, 140)}`);
        return null;
      }
      await sleep(i * 2000);
    }
  }
  return null;
}

/** undefined = nu am putut verifica; null = 404. */
export async function getJson<T>(url: string, init?: RequestInit): Promise<T | null | undefined> {
  const r = await request(url, init);
  if (!r) return undefined;
  if (r.status === 404) return null;
  try { return (await r.json()) as T; } catch { return undefined; }
}

export async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => {
    for (let x = queue.shift(); x !== undefined; x = queue.shift()) await fn(x);
  }));
}
export { sleep };
