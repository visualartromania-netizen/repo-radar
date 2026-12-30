import { readdirSync, readFileSync, existsSync } from 'node:fs';
import type { Meta } from './types.ts';
import { getJson, problems, request, sleep } from './http.ts';
import { searchRepos } from './github.ts';
import { DAY, daysBetween } from './score.ts';

/** Peste vârsta asta, contributorii și fork-urile vin din vechime, nu din interes recent. */
export const NEW_DAYS = 180;

const NOT_REPOS = new Set(['topics', 'features', 'orgs', 'sponsors', 'trending', 'collections', 'marketplace', 'settings', 'apps', 'about', 'login', 'search', 'user-attachments']);

/** Scoate owner/repo din orice text care conține linkuri GitHub. */
export function slugs(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})/g)) {
    const name = m[2]!.replace(/\.git$/, '').replace(/[.]+$/, '');
    if (!NOT_REPOS.has(m[1]!.toLowerCase()) && name) out.add(`${m[1]}/${name}`);
  }
  return [...out];
}

const TOPIC = /\b(claude|anthropic|agents?|agentic|skills?|mcp|llms?|codex|copilot|cursor|prompts?|rag|gpt|openai|gemini|ai|text-to-sql|ocr|speech-to-text|erp)\b/i;
export const relevant = (m: Meta) => TOPIC.test(`${m.repo.replace(/[/_-]/g, ' ')} ${m.description} ${m.topics.join(' ')}`);

const LISTS = /^(awesome|free|best|learn|roadmap|interview)[-_]|[-_](tutorial|course|book|interview)s?$/i;
/** Listele de linkuri și cursurile nu sunt unelte de instalat. */
export const isListRepo = (m: Meta) => LISTS.test(m.repo.split('/')[1] ?? '');

export async function searchNew(today: string): Promise<Set<string>> {
  const ago = (d: number) => new Date(Date.parse(today) - d * DAY).toISOString().slice(0, 10);
  const queries = [
    `created:>${ago(30)} stars:>1000`,
    `created:>${ago(60)} stars:>500 topic:claude-code`,
    `created:>${ago(60)} stars:>500 topic:agent-skills`,
    `created:>${ago(60)} stars:>500 topic:claude-skills`,
    `created:>${ago(60)} stars:>500 topic:mcp-server`,
    `created:>${ago(60)} stars:>500 "claude code" in:name,description`,
    `created:>${ago(60)} stars:>500 "agent skill" in:name,description`,
    `created:>${ago(120)} stars:>300 "text-to-sql" in:name,description,topics`,
    `created:>${ago(120)} stars:>300 "sql server" mcp in:name,description,topics`,
  ];
  const out = new Set<string>();
  for (const q of queries) {
    for (const r of await searchRepos(q)) out.add(r);
    await sleep(2500);
  }
  return out;
}

export async function trending(): Promise<Set<string>> {
  const out = new Set<string>();
  for (const page of ['?since=daily', '?since=weekly', '/typescript?since=daily', '/typescript?since=weekly', '/python?since=daily', '/python?since=weekly']) {
    const r = await request(`https://github.com/trending${page}`);
    const html = r?.ok ? await r.text() : '';
    const found = [...html.matchAll(/<h2[^>]*>\s*<a[^>]*href="\/([\w.-]+\/[\w.-]+)"/g)].map((m) => m[1]!);
    if (!found.length) problems.push(`trending ${page}: pagina nu mai are formatul așteptat`);
    found.forEach((x) => out.add(x));
  }
  return out;
}

/** Puncte Hacker News per repo, din articolele ultimelor 30 de zile. */
export async function hackerNews(today: string): Promise<Map<string, { points: number; url: string }>> {
  const since = Math.floor(Date.parse(today) / 1000) - 30 * 86400;
  const out = new Map<string, { points: number; url: string }>();
  for (let page = 0; page < 3; page++) {
    const r = await getJson<any>(`https://hn.algolia.com/api/v1/search?${new URLSearchParams({
      query: 'github.com', restrictSearchableAttributes: 'url', tags: 'story', hitsPerPage: '1000', page: String(page),
      numericFilters: `created_at_i>${since},points>=10`,
    })}`);
    if (!r?.hits?.length) break;
    for (const h of r.hits) for (const s of slugs(h.url ?? '')) {
      const k = s.toLowerCase();
      const prev = out.get(k);
      if (!prev || h.points > prev.points) out.set(k, { points: h.points, url: `https://news.ycombinator.com/item?id=${h.objectID}` });
    }
    if (page + 1 >= r.nbPages) break;
  }
  return out;
}

export interface Mention { count: number; sources: string[]; url: string; date: string }

/** Citește rezultatele last30days. Contează doar discuțiile din afara GitHub. */
export function readLast30(dir: string, today: string): Map<string, Mention> | null {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  if (!files.length) return null;
  const out = new Map<string, Mention>();
  const seen = new Set<string>();
  let valid = 0;
  for (const f of files) {
    let data: any;
    try { data = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')); } catch { continue; }
    if (Array.isArray(data.results)) valid++;
    for (const r of data.results ?? []) {
      if (r.source === 'github') continue;
      for (const s of slugs(JSON.stringify(r))) {
        const k = s.toLowerCase();
        if (seen.has(`${k}|${r.url}`)) continue;
        seen.add(`${k}|${r.url}`);
        const m: Mention = out.get(k) ?? { count: 0, sources: [], url: r.url, date: today };
        m.count++;
        if (!m.sources.includes(r.source)) m.sources.push(r.source);
        out.set(k, m);
      }
    }
  }
  return valid ? out : null;
}

/** Grupe independente: stele (A), discuții în afara GitHub (B), adoptare (C). */
export function signalsFor(m: Meta, x: { trending: boolean; hn?: { points: number; url: string } | undefined; mention?: Mention | undefined; contributors: number; today: string; recent?: number | null; trendshift?: number; skills?: boolean; npm?: { name: string; count: number } | null }) {
  const signals: Record<string, string> = {};
  const age = Math.max(daysBetween(m.createdAt, x.today), 1);
  // Viteza măsurată de noi bate media de la lansare, care ascunde un interes deja stins.
  const measured = x.recent !== undefined && x.recent !== null;
  const rate = measured ? x.recent! : Math.round(m.stars / age);
  if (rate >= 50 && (measured || age <= NEW_DAYS)) signals.crestere = measured ? `${rate} stele pe zi în ultimele zile` : `${rate} stele pe zi de la lansare (${age} zile)`;
  if (x.trendshift) signals.trendshift = `locul ${x.trendshift} pe Trendshift`;
  if (x.trending) signals.trending = 'în GitHub Trending';
  if (x.hn && x.hn.points >= 30) signals.hackernews = `${x.hn.points} puncte pe Hacker News: ${x.hn.url}`;
  if (x.mention) signals.last30days = `${x.mention.count} discuții (${x.mention.sources.join(', ')}): ${x.mention.url}`;
  if (x.contributors >= 5 && m.forks >= 50 && m.release) signals.adoptare = `${x.contributors} contributori, ${m.forks} fork-uri, are release`;
  if (x.skills) signals.skills = 'în clasamentele recente skills.sh, după instalări';
  if (x.npm && x.npm.count >= 5000) signals.npm = `${x.npm.count} descărcări npm pe săptămână (${x.npm.name})`;
  const adopted = signals.skills || signals.npm || (signals.adoptare && age <= NEW_DAYS);
  const groups = [
    ...(signals.crestere || signals.trending || signals.trendshift ? ['stele'] : []),
    ...(signals.hackernews || signals.last30days ? ['discuții'] : []),
    ...(adopted ? ['adoptare'] : []),
  ];
  return { signals, groups };
}

/** Rezumat pentru citit: ce surse au răspuns și ce discuții au ieșit, chiar dacă nu au link de GitHub. */
export function summarizeLast30(dir: string, today: string) {
  if (!existsSync(dir)) return null;
  const topics = readdirSync(dir).filter((f) => f.endsWith('.json')).sort().flatMap((f) => {
    try {
      const d = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
      return [{
        topic: d.query, sources: d.source_status,
        items: (d.results ?? []).slice(0, 15).map((r: any) => ({
          source: r.source, title: String(r.title ?? '').slice(0, 160), url: r.url, date: r.published_at,
          score: r.engagement?.score ?? r.engagement?.points ?? null, comments: r.engagement?.num_comments ?? null,
        })),
      }];
    } catch { return []; }
  });
  return topics.length ? { date: today, topics } : null;
}
