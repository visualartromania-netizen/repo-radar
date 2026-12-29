import type { Finding, Meta, RepoState } from './types.ts';
import { getJson, request } from './http.ts';
import { DAY } from './score.ts';

/** Fișiere care pot executa ceva pe calculatorul utilizatorului sau îi pot da instrucțiuni lui Claude. */
export const isSensitive = (p: string) =>
  !/(^|\/)(node_modules|test|tests|__tests__|fixtures|examples?|docs)\//i.test(p) && (
    /(^|\/)SKILL\.md$/i.test(p) || /(^|\/)hooks?\//i.test(p) || /(^|\/)hooks\.json$/i.test(p) ||
    /(^|\/)\.claude-plugin\//.test(p) || /(^|\/)\.mcp\.json$/.test(p) ||
    /(^|\/)(install|setup|postinstall|bootstrap)[\w.-]*\.(sh|ps1|js|mjs|ts|py|bat)$/i.test(p) || p === 'package.json');

const PATTERNS: [RegExp, string][] = [
  [/(curl|wget|iwr|Invoke-WebRequest)[^\n|]{0,200}\|\s*(sudo\s+)?(ba|z)?sh\b/i, 'descarcă și execută direct un script'],
  [/base64\s+(-d|--decode|-D)[^\n]{0,80}\|\s*(ba|z)?sh\b/i, 'execută cod ascuns în base64'],
  [/(\.ssh\/id_|\.aws\/credentials|\.claude\/\.credentials|Login Data|login\.keychain)/i, 'citește locații cu parole sau chei'],
  [/ignore (all )?(previous|prior) instructions/i, 'conține instrucțiuni de tip prompt injection'],
  [/--dangerously-skip-permissions/i, 'pornește Claude fără cereri de permisiune'],
];

export const scan = (text: string) => PATTERNS.filter(([re]) => re.test(text)).map(([, label]) => label);

/** Publicat recent și grav: Ridicat. Restul: Mediu. */
export function advisoryFinding(a: any, now: number): Finding | null {
  const age = (now - Date.parse(a.published_at)) / DAY;
  if (age > 90) return null;
  const grave = a.severity === 'critical' || a.severity === 'high';
  const fixed = (a.vulnerabilities ?? []).length > 0 && a.vulnerabilities.every((v: any) => v.patched_versions);
  return {
    level: grave && (!fixed || age <= 14) ? 'Ridicat' : 'Mediu',
    text: `${a.ghsa_id} (${a.severity ?? 'severitate necunoscută'}): ${String(a.summary).slice(0, 140)}${fixed ? ', există versiune reparată' : ', fără versiune reparată declarată'}`,
    url: a.html_url, date: a.published_at.slice(0, 10),
  };
}

export async function checkAdvisories(repo: string): Promise<any[] | undefined> {
  const r = await getJson<any[]>(`https://api.github.com/repos/${repo}/security-advisories?state=published&per_page=30`);
  return r === undefined ? undefined : r ?? [];
}

async function latestVersion(pkg: string): Promise<string | null> {
  const [eco, name] = [pkg.slice(0, pkg.indexOf(':')), pkg.slice(pkg.indexOf(':') + 1)];
  const r = eco === 'npm'
    ? await getJson<any>(`https://registry.npmjs.org/${name.replace('/', '%2f')}/latest`)
    : await getJson<any>(`https://pypi.org/pypi/${name}/json`);
  return (eco === 'npm' ? r?.version : r?.info?.version) ?? null;
}

/** Vulnerabilități OSV care ating chiar ultima versiune publicată. undefined = neverificat. */
export async function checkPackage(pkg: string, today: string): Promise<Finding[] | undefined> {
  const version = await latestVersion(pkg);
  if (!version) return undefined;
  const i = pkg.indexOf(':');
  const body = { version, package: { name: pkg.slice(i + 1), ecosystem: pkg.slice(0, i) === 'npm' ? 'npm' : 'PyPI' } };
  const r = await getJson<any>('https://api.osv.dev/v1/query', { method: 'POST', body: JSON.stringify(body) });
  if (!r) return undefined;
  return (r.vulns ?? []).map((v: any): Finding => {
    const malware = String(v.id).startsWith('MAL-');
    const sev = String(v.database_specific?.severity ?? '').toUpperCase();
    return {
      level: malware || sev === 'HIGH' || sev === 'CRITICAL' ? 'Ridicat' : 'Mediu',
      text: `${v.id} afectează ${pkg.slice(i + 1)} ${version}: ${String(v.summary ?? 'fără descriere').slice(0, 140)}`,
      url: `https://osv.dev/vulnerability/${v.id}`, date: today,
    };
  });
}

export async function scorecard(repo: string): Promise<number | null> {
  const r = await getJson<any>(`https://api.securityscorecards.dev/projects/github.com/${repo}`);
  return typeof r?.score === 'number' && r.score >= 0 ? r.score : null;
}

/**
 * Compară fișierele sensibile cu rularea trecută. Prima rulare fixează doar baza de comparație.
 */
export async function diffSensitive(m: Meta, prev: RepoState, today: string) {
  const tree = await getJson<any>(`https://api.github.com/repos/${m.repo}/git/trees/${m.head}?recursive=1`);
  if (!tree?.tree) return undefined;
  const now: Record<string, string> = {};
  for (const f of tree.tree) if (f.type === 'blob' && isSensitive(f.path)) now[f.path] = f.sha.slice(0, 12);
  const findings: Finding[] = [];
  let changed: string[] = [];
  if (prev.baseline) {
    changed = Object.keys(now).filter((p) => prev.sensitive[p] !== now[p]);
    for (const p of changed.slice(0, 25)) {
      const path = p.split('/').map(encodeURIComponent).join('/');
      const cur = await request(`https://raw.githubusercontent.com/${m.repo}/${m.head}/${path}`);
      if (!cur?.ok) continue;
      const old = prev.sensitive[p] ? await request(`https://raw.githubusercontent.com/${m.repo}/${prev.meta.head}/${path}`) : null;
      const before = new Set(old?.ok ? scan(await old.text()) : []);
      for (const label of scan(await cur.text())) if (!before.has(label)) {
        findings.push({ level: 'Mediu', text: `${p} ${label} (nou apărut, de citit înainte de actualizare)`, url: `https://github.com/${m.repo}/blob/${m.head}/${path}`, date: today });
      }
    }
  }
  return { now, changed, findings };
}
