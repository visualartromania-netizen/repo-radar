import type { Meta } from './types.ts';
import { getJson, problems, request } from './http.ts';
import { DAY } from './score.ts';

/** Repo-urile din clasamentul Trendshift, în ordinea din pagină. */
export function parseTrendshift(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/href=["']\/repositories\/\d+["'][^>]*>\s*([\w.-]+\/[\w.-]+)\s*</g)) out.add(m[1]!);
  return [...out];
}

export async function trendshift(): Promise<string[]> {
  const r = await request('https://trendshift.io/');
  const found = parseTrendshift(r?.ok ? await r.text() : '');
  if (!found.length) problems.push('trendshift: pagina nu a răspuns sau are alt format');
  return found.slice(0, 50);
}

const NOT_OWNERS = new Set(['docs', 'topics', 'topic', 'agents', 'agent', 'packs', 'audits', 'official', '_next', 'api', 'site', 'picks']);
/** Skill-urile au linkuri /owner/repo/skill; restul paginii are alte forme. */
export function parseSkills(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/href="(?:https:\/\/(?:www\.)?skills\.sh)?\/([\w-]+)\/([\w.-]+)\/[\w.:-]+"/g)) {
    if (!NOT_OWNERS.has(m[1]!.toLowerCase())) out.add(`${m[1]}/${m[2]}`);
  }
  return [...out];
}

/** Repo-uri cu skill-uri instalate mult în ultima perioadă. */
export async function skillsTrending(): Promise<Set<string>> {
  const out = new Set<string>();
  for (const view of ['trending', 'hot']) {
    const r = await request(`https://www.skills.sh/${view}`);
    const found = parseSkills(r?.ok ? await r.text() : '');
    if (!found.length) problems.push(`skills.sh ${view}: pagina nu a răspuns sau are alt format`);
    found.slice(0, 60).forEach((x) => out.add(x));
  }
  return out;
}

const MCP_TOPIC = /\b(sql server|mssql|t-?sql|azure sql|microsoft graph|ms graph|microsoft 365|office 365|m365|microsoft teams|outlook|sharepoint|power ?bi|jira|erp|e-?factura|manufacturing)\b/i;
export interface McpServer { name: string; description: string; repo: string; version: string; published: string; stars: number | null }

export function pickMcp(x: any): McpServer | null {
  const s = x?.server ?? x;
  const official = x?._meta?.['io.modelcontextprotocol.registry/official'] ?? {};
  const repo = String(s?.repository?.url ?? '').match(/github\.com\/([\w-]+\/[\w.-]+?)(?:\.git)?(?:[/#?]|$)/)?.[1];
  if (!repo || !s.name || official.isLatest === false || (official.status && official.status !== 'active')) return null;
  if (!MCP_TOPIC.test(`${s.name.replace(/[/_.-]/g, ' ')} ${s.title ?? ''} ${s.description ?? ''}`)) return null;
  return { name: s.name, description: String(s.description ?? '').slice(0, 200), repo, version: String(s.version ?? ''), published: String(official.publishedAt ?? '').slice(0, 10), stars: null };
}

// Registrul are mii de actualizări pe zi, deci caut după nume, nu îl citesc întreg.
const MCP_NAMES = ['mssql', 'sql-server', 'sqlserver', 'microsoft', 'm365', 'msgraph', 'graph-api', 'sharepoint', 'outlook', 'teams', 'powerbi', 'power-bi', 'jira', 'erp', 'efactura', 'manufactur'];

/** Servere MCP publicate sau actualizate în ultimele 14 zile, pe temele urmărite. */
export async function mcpRegistry(today: string): Promise<McpServer[]> {
  const since = new Date(Date.parse(today) - 14 * DAY).toISOString();
  const out = new Map<string, McpServer>();
  let seen = 0;
  for (const search of MCP_NAMES) {
    let cursor = '';
    for (let page = 0; page < 10; page++) {
      const r = await getJson<any>(`https://registry.modelcontextprotocol.io/v0.1/servers?${new URLSearchParams({ limit: '100', version: 'latest', updated_since: since, search, ...(cursor && { cursor }) })}`);
      if (!Array.isArray(r?.servers)) { problems.push(`registrul MCP: fără răspuns valid pentru ${search}`); break; }
      seen += r.servers.length;
      for (const x of r.servers) { const s = pickMcp(x); if (s) out.set(s.name, s); }
      cursor = r.metadata?.nextCursor ?? '';
      if (!cursor) break;
      if (page === 9) problems.push(`registrul MCP: prea multe rezultate pentru ${search}, citite parțial`);
    }
  }
  console.log(`registrul MCP: ${seen} intrări citite, ${out.size} pe temele urmărite`);
  return [...out.values()];
}

/** Descărcări npm pe săptămână, doar dacă pachetul declară chiar acest repo. null = nu se aplică sau nu știm. */
export async function npmWeekly(m: Meta): Promise<{ name: string; count: number } | null> {
  const raw = await request(`https://raw.githubusercontent.com/${m.repo}/${m.head || m.branch}/package.json`);
  let pkg: any;
  try { pkg = raw?.ok ? await raw.json() : null; } catch { return null; }
  if (!pkg || pkg.private || typeof pkg.name !== 'string' || !/^(@[\w.-]+\/)?[\w.-]+$/.test(pkg.name)) return null;
  const pub = await getJson<any>(`https://registry.npmjs.org/${pkg.name.replace('/', '%2f')}/latest`);
  const url = String(pub?.repository?.url ?? pub?.repository ?? '').toLowerCase().replace(/\.git$/, '');
  if (!url.endsWith(`/${m.repo.toLowerCase()}`)) return null;
  const d = await getJson<any>(`https://api.npmjs.org/downloads/point/last-week/${pkg.name}`);
  return typeof d?.downloads === 'number' ? { name: pkg.name, count: d.downloads } : null;
}
