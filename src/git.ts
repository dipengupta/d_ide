export type Kind = "conflicted" | "modified" | "deleted" | "staged" | "new" | "ignored";

export interface GitStatus {
  branch: string;
  upstream: boolean;
  ahead: number;
  behind: number;
  changes: { path: string; kind: Kind; dir: boolean }[];
}

/** What a folder shows when several kinds of change are inside: the first of these. */
const PRIORITY: Kind[] = ["conflicted", "modified", "deleted", "staged", "new"];

export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** Answers "what colour is this path?" for the tree. */
export class GitIndex {
  private exact = new Map<string, Kind>();
  /** Folders git reports as a whole; everything inside shares their state. */
  private whole = new Map<string, Kind>();
  private rollup = new Map<string, Kind>();
  readonly count: number;
  readonly status: GitStatus;

  constructor(status: GitStatus) {
    this.status = status;
    let count = 0;
    for (const { path, kind, dir } of status.changes) {
      (dir ? this.whole : this.exact).set(path, kind);
      if (kind === "ignored") continue;
      count++;
      for (let at = path; at; ) {
        at = parentOf(at);
        const current = this.rollup.get(at);
        if (!current || PRIORITY.indexOf(kind) < PRIORITY.indexOf(current)) this.rollup.set(at, kind);
      }
    }
    this.count = count;
  }

  of(path: string): Kind | undefined {
    const own = this.exact.get(path) ?? this.rollup.get(path);
    if (own) return own;
    for (let at = path; ; at = parentOf(at)) {
      const kind = this.whole.get(at);
      if (kind) return kind;
      if (!at) return undefined;
    }
  }

  /** Nothing inside an ignored folder can change the git state. */
  allInsideIgnored(paths: string[]): boolean {
    return paths.length > 0 && paths.every((path) => this.of(parentOf(path)) === "ignored");
  }
}
