import type { Finding, Meta, Risk, RepoState, Status, Watched } from './types.ts';

export const DAY = 86_400_000;
export const daysBetween = (from: string, to: string) =>
  Math.floor((Date.parse(to) - Date.parse(from)) / DAY);

export type History = Record<string, Record<string, number>>;

/** Creșterea de stele față de cel mai apropiat istoric mai vechi de `days` zile. */
export function growth(history: History, key: string, stars: number, today: string, days: number): number | null {
  const tolerance = Math.max(2, Math.round(days * 0.2));
  const old = Object.keys(history)
    .filter((d) => history[d]![key] !== undefined)
    .map((d) => ({ d, age: daysBetween(d, today) }))
    .filter((x) => x.age >= days && x.age <= days + tolerance)
    .sort((a, b) => a.age - b.age)[0];
  return old ? stars - history[old.d]![key]! : null;
}

/**
 * Hype 0-100: 50 creșterea relativă pe 7 zile, 20 accelerația față de luna întreagă,
 * 20 discuțiile din afara GitHub, 10 activitatea recentă a codului.
 * Întoarce null cât timp nu există 7 zile de istoric.
 */
export function hype(stars: number, g7: number | null, g30: number | null, mentions: number, pushedAt: string, today: string): number | null {
  if (g7 === null) return null;
  const base = Math.max(stars - g7, 100);
  const relative = Math.min(Math.max(g7 / base, 0) / 0.1, 1) * 50;
  const weekly = g30 !== null && g30 > 0 ? (g30 / 30) * 7 : null;
  const accel = weekly ? Math.min(Math.max(g7 / weekly - 0.5, 0) / 1.5, 1) * 20 : 0;
  const talk = Math.min(mentions / 5, 1) * 20;
  const fresh = Math.max(0, 1 - daysBetween(pushedAt, today) / 30) * 10;
  return Math.round(relative + accel + talk + fresh);
}

/** Stele pe zi în ultima săptămână, din istoricul nostru. null = sub o zi de istoric. */
export function recentRate(history: History, key: string, stars: number, today: string): number | null {
  const old = Object.keys(history)
    .filter((d) => history[d]![key] !== undefined)
    .map((d) => ({ d, age: daysBetween(d, today) }))
    .filter((x) => x.age >= 1 && x.age <= 8)
    .sort((a, b) => b.age - a.age)[0];
  return old ? Math.round((stars - history[old.d]![key]!) / old.age) : null;
}

const AREAS: [string, number, RegExp][] = [
  ['ERP și SQL', 2, /\b(erp|sql server|mssql|t-?sql|text-to-sql|nl2sql|invoic\w*|manufacturing|supply chain)\b/i],
  ['BI', 2, /\b(power ?bi|business intelligence|dashboards?|data analy\w+|analytics)\b/i],
  ['Microsoft', 2, /\b(microsoft graph|microsoft 365|office 365|microsoft teams|outlook|sharepoint)\b/i],
  ['Documente', 2, /\b(docx|xlsx|pptx|excel|powerpoint|word documents?|meeting notes|transcri\w+|bpmn|diagrams?)\b/i],
  ['Claude Code', 1, /\b(claude|agent skills?|mcp)\b/i],
  ['Aplicații web', 1, /\b(nestjs|shadcn|pwa|kanban|react components?|design system)\b/i],
  ['Video', 1, /\b(videos?|youtube|remotion|text-to-speech|tts|motion graphics)\b/i],
];
/** Potrivirea cu temele urmărite, separată de popularitate. */
export function fit(m: Pick<Meta, 'repo' | 'description' | 'topics'>): { score: number; areas: string[] } {
  const text = `${m.repo.replace(/[/_-]/g, ' ')} ${m.description} ${m.topics.join(' ')} ${m.topics.join(' ').replace(/-/g, ' ')}`;
  const hit = AREAS.filter(([, , re]) => re.test(text));
  return { score: hit.reduce((s, [, w]) => s + w, 0), areas: hit.map(([a]) => a) };
}

export function majorBump(prev: string | undefined, next: string | undefined): boolean {
  const major = (t?: string) => {
    const m = t?.match(/(\d+)\.\d+/);
    return m ? Number(m[1]) : null;
  };
  const a = major(prev), b = major(next);
  // Versiunile calendaristice (2026.12) nu sunt versiuni majore.
  return a !== null && b !== null && b > a && b < 1900;
}

/** Stele multe cu foarte puține fork-uri: semn de atenție, nu o dovadă. */
export const suspiciousStars = (m: Pick<Meta, 'stars' | 'forks'>) =>
  m.stars >= 2000 && m.stars / Math.max(m.forks, 1) > 80;

export function riskOf(findings: Finding[], checked: boolean): Risk {
  if (findings.some((f) => f.level === 'Ridicat')) return 'Ridicat';
  if (findings.length) return 'Mediu';
  return checked ? 'Nicio alertă găsită' : 'Neverificat';
}

export function statusOf(w: Watched, s: RepoState | undefined, risk: Risk, today: string): Status {
  if (!s) return 'Neverificat';
  if (s.misses >= 3) return 'Dispărut';
  if (risk === 'Ridicat') return 'Risc';
  if (s.meta.archived) return 'Arhivat';
  if (s.movedAt && daysBetween(s.movedAt, today) <= 30) return 'Mutat';
  // Lista inițială nu e noutate: altfel ar ascunde două săptămâni statusul real.
  if (w.source !== 'lista inițială' && daysBetween(w.added, today) <= 14) return 'Nou';
  if (s.majorAt && daysBetween(s.majorAt, today) <= 14) return 'Versiune majoră';
  if (daysBetween(s.meta.pushedAt, today) > 120) return 'În declin';
  return 'Activ';
}
