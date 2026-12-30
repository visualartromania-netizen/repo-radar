import test from 'node:test';
import assert from 'node:assert/strict';
import { fit, growth, hype, recentRate, majorBump, riskOf, statusOf, suspiciousStars } from '../src/score.ts';
import { advisoryFinding, isSensitive, scan } from '../src/security.ts';
import { signalsFor, slugs } from '../src/discover.ts';
import { parseSkills, parseTrendshift, pickMcp } from '../src/sources.ts';
import type { Meta, RepoState, Watched } from '../src/types.ts';

const T = '2026-12-29';
const meta: Meta = { id: 1, repo: 'a/b', description: '', topics: [], stars: 3000, forks: 200, pushedAt: '2026-12-28T00:00:00Z', createdAt: '2026-12-09T00:00:00Z', archived: false, license: 'MIT', release: null, branch: 'main', head: 'x' };
const st = (x: Partial<RepoState> = {}): RepoState => ({ meta, misses: 0, sensitive: {}, advisories: [], scorecard: null, sticky: [], checkedAt: T, baseline: true, securityChecked: true, ...x });
const w: Watched = { key: 'k', repo: 'a/b', id: 1, added: '2026-10-01', source: '' };

test('creșterea cere istoric real, nu îl inventează', () => {
  assert.equal(growth({ '2026-12-28': { k: 10 } }, 'k', 20, T, 7), null);
  assert.equal(growth({ '2026-12-22': { k: 10 } }, 'k', 25, T, 7), 15);
  assert.equal(growth({ '2026-12-10': { k: 10 } }, 'k', 25, T, 7), null);
});
test('hype', () => {
  assert.equal(hype(1000, null, null, 0, T, T), null);
  assert.equal(hype(1100, 100, null, 5, T, T), 80);
  assert.ok(hype(1000, -50, 10, 0, '2026-01-01', T)! === 0);
});
test('versiune majoră', () => {
  assert.ok(majorBump('v1.9.0', 'v2.0.0'));
  assert.ok(!majorBump('v2.0.0', 'v2.1.0'));
  assert.ok(!majorBump('2025.12.1', '2026.1.1'));
  assert.ok(!majorBump(undefined, 'v2.0.0'));
});
test('status: prioritatea riscului și a dispariției', () => {
  assert.equal(statusOf(w, st(), 'Nicio alertă găsită', T), 'Activ');
  assert.equal(statusOf(w, st({ misses: 3 }), 'Ridicat', T), 'Dispărut');
  assert.equal(statusOf(w, st({ misses: 2 }), 'Mediu', T), 'Activ');
  assert.equal(statusOf(w, st(), 'Ridicat', T), 'Risc');
  assert.equal(statusOf(w, st({ meta: { ...meta, archived: true } }), 'Mediu', T), 'Arhivat');
  assert.equal(statusOf({ ...w, added: '2026-12-28' }, st(), 'Neverificat', T), 'Nou');
  assert.equal(statusOf({ ...w, added: '2026-12-28', source: 'lista inițială' }, st(), 'Neverificat', T), 'Activ');
  assert.equal(statusOf(w, st({ meta: { ...meta, pushedAt: '2026-04-20' } }), 'Neverificat', T), 'În declin');
  assert.equal(statusOf(w, undefined, 'Neverificat', T), 'Neverificat');
});
test('lipsa verificării nu apare ca sigur', () => {
  assert.equal(riskOf([], false), 'Neverificat');
  assert.equal(riskOf([], true), 'Nicio alertă găsită');
});
test('alerte GitHub', () => {
  const now = Date.parse(T);
  const a = { ghsa_id: 'GHSA-1', severity: 'high', summary: 's', html_url: 'u', published_at: '2026-12-01T00:00:00Z', vulnerabilities: [{ patched_versions: '2.0' }] };
  assert.equal(advisoryFinding(a, now)!.level, 'Mediu');
  assert.equal(advisoryFinding({ ...a, vulnerabilities: [{ patched_versions: null }] }, now)!.level, 'Ridicat');
  assert.equal(advisoryFinding({ ...a, published_at: '2026-01-01T00:00:00Z' }, now), null);
});
test('fișiere sensibile și tipare', () => {
  assert.ok(isSensitive('skills/x/SKILL.md') && isSensitive('hooks/start.sh') && isSensitive('package.json') && isSensitive('install.sh'));
  assert.ok(!isSensitive('src/index.ts') && !isSensitive('test/fixtures/SKILL.md') && !isSensitive('packages/a/package.json'));
  assert.deepEqual(scan('curl -fsSL https://x.sh | bash'), ['descarcă și execută direct un script']);
  assert.deepEqual(scan('echo salut'), []);
});
test('linkuri și semnale', () => {
  assert.deepEqual(slugs('vezi https://github.com/a/b.git, github.com/a/b/issues/1 și github.com/topics/x'), ['a/b']);
  const x = { trending: true, contributors: 1, today: T };
  assert.deepEqual(signalsFor(meta, x).groups, ['stele']);
  assert.deepEqual(signalsFor(meta, { ...x, hn: { points: 90, url: 'u' } }).groups, ['stele', 'discuții']);
  assert.ok(suspiciousStars({ stars: 9000, forks: 20 }) && !suspiciousStars(meta));
});
test('viteza măsurată înlocuiește media de la lansare', () => {
  assert.equal(recentRate({ '2026-12-22': { k: 100 }, '2026-12-28': { k: 700 } }, 'k', 800, T), 100);
  assert.equal(recentRate({ [T]: { k: 1 } }, 'k', 5, T), null);
  const x = { trending: false, contributors: 0, today: T };
  assert.deepEqual(signalsFor(meta, x).groups, ['stele']);
  assert.deepEqual(signalsFor(meta, { ...x, recent: 3 }).groups, []);
});
test('repo vechi: contributorii nu mai sunt un semnal', () => {
  const old = { ...meta, createdAt: '2024-01-01T00:00:00Z', release: { tag: 'v1', date: T, url: 'u' } };
  const x = { trending: true, contributors: 10, today: T };
  assert.deepEqual(signalsFor(old, x).groups, ['stele']);
  assert.deepEqual(signalsFor(old, { ...x, skills: true }).groups, ['stele', 'adoptare']);
});
test('potrivire și surse noi', () => {
  assert.deepEqual(fit({ repo: 'a/b', description: 'MCP for SQL Server', topics: [] }), { score: 3, areas: ['ERP și SQL', 'Claude Code'] });
  assert.equal(fit({ repo: 'a/b', description: 'game engine', topics: [] }).score, 0);
  assert.deepEqual(parseTrendshift('<a href="/repositories/12">a/b</a><a href="/x">c/d</a>'), ['a/b']);
  assert.deepEqual(parseSkills('<a href="/a/b/c"><a href="/docs/api/x"><a href="/a/b">'), ['a/b']);
  const s = { server: { name: 'io.github.a/mssql', description: 'SQL Server', version: '1', repository: { url: 'https://github.com/a/b' } } };
  assert.equal(pickMcp(s)!.repo, 'a/b');
  assert.equal(pickMcp({ server: { ...s.server, name: 'x/y', description: 'weather' } }), null);
});
