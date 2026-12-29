import type { Meta } from './types.ts';
import { getJson, problems } from './http.ts';

const FIELDS = `databaseId nameWithOwner description stargazerCount forkCount pushedAt createdAt isArchived
  licenseInfo { spdxId } repositoryTopics(first: 20) { nodes { topic { name } } }
  latestRelease { tagName publishedAt url } defaultBranchRef { name target { oid } }`;

export function toMeta(n: any): Meta {
  return {
    id: n.databaseId,
    repo: n.nameWithOwner,
    description: (n.description ?? '').slice(0, 300),
    topics: (n.repositoryTopics?.nodes ?? []).map((t: any) => t.topic.name),
    stars: n.stargazerCount,
    forks: n.forkCount,
    pushedAt: n.pushedAt ?? n.createdAt,
    createdAt: n.createdAt,
    archived: n.isArchived,
    license: !n.licenseInfo ? 'Nespecificată' : n.licenseInfo.spdxId === 'NOASSERTION' ? 'Nestandard' : n.licenseInfo.spdxId,
    release: n.latestRelease ? { tag: n.latestRelease.tagName, date: n.latestRelease.publishedAt, url: n.latestRelease.url } : null,
    branch: n.defaultBranchRef?.name ?? 'main',
    head: n.defaultBranchRef?.target?.oid ?? '',
  };
}

/** Map cu metadate; null = repo inexistent; cheie lipsă = nu am putut verifica. */
export async function fetchMetas(repos: string[]): Promise<Map<string, Meta | null>> {
  const out = new Map<string, Meta | null>();
  for (let i = 0; i < repos.length; i += 25) {
    const chunk = repos.slice(i, i + 25);
    const query = `query { ${chunk.map((r, j) => {
      const [owner, name] = r.split('/');
      return `r${j}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${FIELDS} }`;
    }).join('\n')} }`;
    const res = await getJson<any>('https://api.github.com/graphql', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query }),
    });
    if (!res?.data) {
      problems.push(`graphql: lotul ${i / 25 + 1} nu a răspuns`);
      continue;
    }
    const missing = new Set((res.errors ?? []).filter((e: any) => e.type === 'NOT_FOUND').map((e: any) => e.path?.[0]));
    chunk.forEach((r, j) => {
      const node = res.data[`r${j}`];
      if (node) out.set(r, toMeta(node));
      else if (missing.has(`r${j}`)) out.set(r, null);
    });
  }
  return out;
}

export async function searchRepos(q: string, perPage = 30): Promise<string[]> {
  const url = `https://api.github.com/search/repositories?${new URLSearchParams({ q, sort: 'stars', order: 'desc', per_page: String(perPage) })}`;
  const r = await getJson<any>(url);
  return (r?.items ?? []).map((x: any) => x.full_name);
}
