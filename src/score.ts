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
