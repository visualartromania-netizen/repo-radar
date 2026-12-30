export type Risk = 'Ridicat' | 'Mediu' | 'Nicio alertă găsită' | 'Neverificat';
export type Status =
  | 'Nou' | 'Activ' | 'Versiune majoră' | 'În declin'
  | 'Arhivat' | 'Mutat' | 'Dispărut' | 'Risc' | 'Neverificat';

/** O intrare din lista urmărită. `key` este linkul din Sheet și nu se schimbă niciodată. */
export interface Watched {
  key: string;
  repo: string;
  id: number | null;
  added: string;
  source: string;
  /** Adăugat de radar, nu manual. */
  auto?: boolean;
  packages?: string[];
}

export interface Meta {
  id: number;
  repo: string;
  description: string;
  topics: string[];
  stars: number;
  forks: number;
  pushedAt: string;
  createdAt: string;
  archived: boolean;
  license: string;
  release: { tag: string; date: string; url: string } | null;
  branch: string;
  head: string;
}

export interface Finding {
  level: 'Ridicat' | 'Mediu';
  text: string;
  url: string;
  date: string;
}

export interface RepoState {
  meta: Meta;
  misses: number;
  movedAt?: string;
  majorAt?: string;
  sensitive: Record<string, string>;
  advisories: string[];
  scorecard: number | null;
  /** Constatări care rămân active până la data `until`. */
  sticky: (Finding & { until: string })[];
  checkedAt: string;
  /** Fișierele sensibile au fost citite cel puțin o dată. */
  baseline: boolean;
  securityChecked: boolean;
}

export interface Event {
  date: string;
  key: string;
  kind: string;
  text: string;
  url: string;
}

export interface Candidate {
  repo: string;
  id: number;
  firstSeen: string;
  lastSeen: string;
  signals: Record<string, string>;
  groups: string[];
  fit?: { score: number; areas: string[] };
  rate?: number | null;
  meta: Meta;
}
