import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Candidate, Event, Finding, Meta, RepoState, Watched } from './types.ts';
import { fetchMetas } from './github.ts';
import { getJson, pool, problems } from './http.ts';
import { advisoryFinding, checkAdvisories, checkPackage, diffSensitive, scorecard } from './security.ts';
import { DAY, daysBetween, growth, hype, majorBump, riskOf, statusOf, suspiciousStars, type History } from './score.ts';
import { hackerNews, isListRepo, readLast30, relevant, searchNew, signalsFor, summarizeLast30, trending, type Mention } from './discover.ts';

const D = process.env.DATA_DIR ?? 'data';
const MAX_NEW_PER_DAY = 3;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest' }).format(new Date());
const plusDays = (n: number) => new Date(Date.parse(today) + n * DAY).toISOString().slice(0, 10);

const read = <T>(f: string, fallback: T): T => existsSync(`${D}/${f}`) ? JSON.parse(readFileSync(`${D}/${f}`, 'utf8')) : fallback;
function write(f: string, v: unknown) {
  writeFileSync(`${D}/${f}.tmp`, JSON.stringify(v, null, 1) + '\n');
  renameSync(`${D}/${f}.tmp`, `${D}/${f}`);
}

mkdirSync(`${D}/history`, { recursive: true });
const watch = read<Watched[]>('watchlist.json', []);
const before = watch.length;
if (!before) throw new Error('watchlist.json lipsește sau e gol');
const state = read<Record<string, RepoState>>('state.json', {});
const candidates = read<Record<string, Candidate>>('candidates.json', {});
let mentions = read<Record<string, Mention>>('mentions.json', {});
const events: Event[] = [];
const log = (w: Watched, kind: string, text: string, url: string) => events.push({ date: today, key: w.key, kind, text, url });

const history: History = {};
for (const f of readdirSync(`${D}/history`)) {
  const d = f.slice(0, 10);
  if (f.endsWith('.json') && d !== today && daysBetween(d, today) <= 40) history[d] = read(`history/${f}`, {});
}

// Adăugări manuale: un owner/repo pe linie în data/manual.txt.
if (existsSync(`${D}/manual.txt`)) {
  for (const line of readFileSync(`${D}/manual.txt`, 'utf8').split('\n')) {
    const repo = line.match(/^\s*(?:https:\/\/github\.com\/)?([\w-]+\/[\w.-]+?)(?:\.git)?\/?\s*$/)?.[1];
    if (repo && !watch.some((w) => w.repo.toLowerCase() === repo.toLowerCase() || w.key.toLowerCase() === `https://github.com/${repo}`.toLowerCase())) {
      watch.push({ key: `https://github.com/${repo}`, repo, id: null, added: today, source: 'adăugat manual' });
    }
  }
}

// 1. Metadate pentru lista existentă
const metas = await fetchMetas(watch.map((w) => w.repo));
if (metas.size < watch.length * 0.8) throw new Error(`Am putut verifica doar ${metas.size} din ${watch.length}; nu scriu date parțiale. ${problems.slice(0, 3).join(' | ')}`);

const live: Record<string, Finding[]> = {};
/** `known` = repo-ul era deja urmărit, deci ce apare acum e o noutate de notat în jurnal. */
async function security(w: Watched, m: Meta, s: RepoState, known: boolean) {
  const seen = new Set(s.advisories);
  const now: string[] = [];
  let checked = true;
  const adv = await checkAdvisories(m.repo);
  if (!adv) { checked = false; now.push(...seen); }
  for (const a of adv ?? []) {
    now.push(a.ghsa_id);
    const f = advisoryFinding(a, Date.now());
    if (!f) continue;
    live[w.key]!.push(f);
    if (known && !seen.has(a.ghsa_id)) log(w, 'Risc', f.text, f.url);
  }
  for (const pkg of w.packages ?? []) {
    const found = await checkPackage(pkg, today);
    if (!found) checked = false;
    for (const f of found ?? []) {
      live[w.key]!.push(f);
      now.push(f.url);
      if (known && !seen.has(f.url)) log(w, 'Risc', f.text, f.url);
    }
  }
  s.advisories = [...new Set(now)];
  if (!s.baseline || s.meta.head !== m.head) {
    const diff = await diffSensitive(m, s, today);
    if (diff) {
      for (const f of diff.findings) {
        if (!s.sticky.some((x) => x.text === f.text)) s.sticky.push({ ...f, until: plusDays(30) });
        log(w, 'Risc', f.text, f.url);
      }
      const exec = diff.changed.filter((p) => !/SKILL\.md$|package\.json$/i.test(p));
      if (exec.length) log(w, 'Fișiere sensibile', `S-au schimbat ${exec.length} fișiere care se execută la tine: ${exec.slice(0, 4).join(', ')}`, `https://github.com/${m.repo}/compare/${s.meta.head.slice(0, 12)}...${m.head.slice(0, 12)}`);
      s.sensitive = diff.now;
      s.baseline = true;
    } else {
      checked = false;
      // Păstrez vechiul head, ca diferența să fie analizată la rularea următoare.
      m = { ...m, head: s.meta.head };
    }
  }
  if (s.scorecard === null || new Date(today).getUTCDay() === 6) s.scorecard = await scorecard(m.repo);
  s.securityChecked = checked;
  s.meta = m;
}

await pool(watch, 6, async (w) => {
  const m = metas.get(w.repo);
  const prev = state[w.key];
  live[w.key] = [];
  if (m === undefined) return;
  if (m === null) {
    if (prev) {
      prev.misses++;
      if (prev.misses === 3) log(w, 'Dispărut', 'Repo-ul nu mai există sau a devenit privat (3 verificări la rând)', w.key);
    } else problems.push(`${w.repo}: nu există pe GitHub`);
    return;
  }
  const s: RepoState = prev ?? { meta: m, misses: 0, sensitive: {}, advisories: [], scorecard: null, sticky: [], checkedAt: today, baseline: false, securityChecked: false };
  s.misses = 0;
  s.checkedAt = today;
  s.sticky = s.sticky.filter((f) => f.until >= today);
  const stick = (f: Finding, days: number) => {
    if (!s.sticky.some((x) => x.text === f.text)) s.sticky.push({ ...f, until: plusDays(days) });
  };

  if (w.id !== null && w.id !== m.id) {
    live[w.key]!.push({ level: 'Ridicat', text: 'La aceeași adresă e acum alt repo decât cel urmărit (posibilă preluare a numelui)', url: `https://github.com/${m.repo}`, date: today });
    if (!prev || prev.meta.id !== m.id) log(w, 'Risc', 'La aceeași adresă a apărut alt repo; nu instala și nu actualiza până nu verifici autorul', `https://github.com/${m.repo}`);
  }
  w.id ??= m.id;

  if (prev) {
    const p = prev.meta;
    if (p.repo.toLowerCase() !== m.repo.toLowerCase()) {
      s.movedAt = today;
      log(w, 'Mutat', `${p.repo} este acum ${m.repo}`, `https://github.com/${m.repo}`);
      if (p.repo.split('/')[0]!.toLowerCase() !== m.repo.split('/')[0]!.toLowerCase()) {
        stick({ level: 'Mediu', text: `Proprietar schimbat: ${p.repo} a trecut la ${m.repo}`, url: `https://github.com/${m.repo}`, date: today }, 30);
      }
    }
    if (!p.archived && m.archived) log(w, 'Arhivat', 'Autorul a arhivat repo-ul; nu mai primește corecturi', `https://github.com/${m.repo}`);
    if (p.license !== m.license) {
      stick({ level: 'Mediu', text: `Licență schimbată: ${p.license} a devenit ${m.license}`, url: `https://github.com/${m.repo}`, date: today }, 30);
      log(w, 'Licență', `${p.license} a devenit ${m.license}`, `https://github.com/${m.repo}`);
    }
    if (m.release && p.release?.tag !== m.release.tag) {
      const major = majorBump(p.release?.tag, m.release.tag);
      if (major) s.majorAt = today;
      log(w, major ? 'Versiune majoră' : 'Versiune nouă', `${p.release?.tag ?? 'fără release'} a trecut la ${m.release.tag}`, m.release.url);
    }
  }
  w.repo = m.repo;

  // 2. Securitate
  await security(w, m, s, !!prev);
  state[w.key] = s;
});

// 3. Repo-uri noi
const last30 = readLast30(process.env.LAST30_DIR ?? 'last30', today);
if (last30) mentions = Object.fromEntries(last30);
const hn = await hackerNews(today);
const trend = await trending();
const found = await searchNew(today);
const trendLower = new Set([...trend].map((x) => x.toLowerCase()));
const known = new Set(watch.flatMap((w) => [w.repo.toLowerCase(), w.key.toLowerCase().replace('https://github.com/', '')]));
const pick = new Map<string, string>();
for (const r of [...found, ...trend, ...hn.keys(), ...Object.keys(mentions)]) if (!known.has(r.toLowerCase())) pick.set(r.toLowerCase(), r);
const watchedIds = new Set(watch.map((w) => w.id));

const candMetas = [...(await fetchMetas([...pick.values()])).values()]
  .filter((m): m is Meta => !!m && !watchedIds.has(m.id) && !m.archived && m.stars >= 300 && relevant(m) && !isListRepo(m) && daysBetween(m.createdAt, today) <= 180);
const seenIds = new Set<number>();
await pool(candMetas, 6, async (m) => {
  if (seenIds.has(m.id)) return;
  seenIds.add(m.id);
  const contributors = await getJson<any[]>(`https://api.github.com/repos/${m.repo}/contributors?per_page=10`);
  const k = m.repo.toLowerCase();
  const { signals, groups } = signalsFor(m, { trending: trendLower.has(k), hn: hn.get(k), mention: mentions[k], contributors: contributors?.length ?? 0, today });
  if (!groups.length) return;
  candidates[k] = { repo: m.repo, id: m.id, firstSeen: candidates[k]?.firstSeen ?? today, lastSeen: today, signals, groups, meta: m };
});

const promoted = Object.values(candidates)
  .filter((c) => c.lastSeen === today && c.groups.length >= 2 && !watchedIds.has(c.id) && !suspiciousStars(c.meta))
  .sort((a, b) => b.groups.length - a.groups.length || b.meta.stars - a.meta.stars)
  .slice(0, Math.max(0, MAX_NEW_PER_DAY - watch.filter((w) => w.added === today && w.auto).length));
for (const c of promoted) {
  const w: Watched = { key: `https://github.com/${c.repo}`, repo: c.repo, id: c.id, added: today, auto: true, source: Object.values(c.signals).join('; ') };
  watch.push(w);
  state[w.key] = { meta: c.meta, misses: 0, sensitive: {}, advisories: [], scorecard: null, sticky: [], checkedAt: today, baseline: false, securityChecked: false };
  live[w.key] = [];
  await security(w, c.meta, state[w.key]!, false);
  log(w, 'Intrat în listă', w.source, w.key);
  delete candidates[c.repo.toLowerCase()];
}
for (const [k, c] of Object.entries(candidates)) if (daysBetween(c.lastSeen, today) > 45) delete candidates[k];

// 4. Rezultatul
const rows = watch.map((w) => {
  const s = state[w.key];
  const findings: Finding[] = [...(live[w.key] ?? []), ...(s?.sticky ?? [])]
    .sort((a, b) => Number(b.level === 'Ridicat') - Number(a.level === 'Ridicat') || b.date.localeCompare(a.date));
  const risk = riskOf(findings, s?.securityChecked ?? false);
  const m = s?.meta;
  const g7 = m ? growth(history, w.key, m.stars, today, 7) : null;
  const g30 = m ? growth(history, w.key, m.stars, today, 30) : null;
  const k = w.repo.toLowerCase();
  const talk = (mentions[k]?.count ?? 0) + (hn.has(k) ? 2 : 0);
  const notes = findings.slice(0, 2).map((f) => f.text);
  if (findings.length > 2) notes.push(`și încă ${findings.length - 2}`);
  if (m && suspiciousStars(m)) notes.push('Stele multe față de fork-uri, popularitatea poate fi umflată');
  return {
    key: w.key, repo: w.repo, added: w.added, source: w.source,
    status: statusOf(w, s, risk, today), risk, riskText: notes.join(' | '), riskUrl: findings[0]?.url ?? '',
    stars: m?.stars ?? null, forks: m?.forks ?? null, g7, g30,
    hype: m ? hype(m.stars, g7, g30, talk, m.pushedAt, today) : null,
    pushed: m?.pushedAt.slice(0, 10) ?? null, license: m?.license ?? null,
    release: m?.release?.tag ?? null, releaseDate: m?.release?.date?.slice(0, 10) ?? null,
    scorecard: s?.scorecard ?? null, checked: s?.checkedAt ?? null, description: m?.description ?? '',
  };
});

if (watch.length < before) throw new Error('Lista ar pierde rânduri; opresc scrierea.');
write('watchlist.json', watch);
write('state.json', state);
write('candidates.json', candidates);
write('mentions.json', mentions);
const digest = summarizeLast30(process.env.LAST30_DIR ?? 'last30', today);
if (digest) write('last30.json', digest);
write(`history/${today}.json`, Object.fromEntries(rows.filter((r) => r.stars !== null && r.checked === today).map((r) => [r.key, r.stars])));
if (events.length) appendFileSync(`${D}/events.jsonl`, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
const recent = existsSync(`${D}/events.jsonl`)
  ? readFileSync(`${D}/events.jsonl`, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Event).filter((e) => daysBetween(e.date, today) <= 14)
  : [];
write('latest.json', {
  generatedAt: new Date().toISOString(), date: today, count: watch.length,
  last30days: last30 ? { date: today, repos: last30.size } : { date: Object.values(mentions)[0]?.date ?? null, repos: Object.keys(mentions).length },
  problems: problems.slice(0, 40), problemCount: problems.length, rows, events: recent,
  candidates: Object.values(candidates).filter((c) => c.lastSeen === today).sort((a, b) => b.meta.stars - a.meta.stars).slice(0, 25)
    .map((c) => ({ repo: c.repo, stars: c.meta.stars, description: c.meta.description, firstSeen: c.firstSeen, signals: c.signals, suspicious: suspiciousStars(c.meta) })),
});
console.log(`${today}: ${watch.length} repo-uri, ${events.length} evenimente, ${promoted.length} noi, ${problems.length} probleme`);
problems.slice(0, 20).forEach((p) => console.log(`  ${p}`));
