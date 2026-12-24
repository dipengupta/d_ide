import { Channel, invoke } from "@tauri-apps/api/core";
import { GitIndex, parentOf, type GitStatus } from "./git";

export interface Entry {
  name: string;
  dir: boolean;
}

export interface Row extends Entry {
  path: string;
  depth: number;
  open: boolean;
}

interface Changes {
  dirs: string[];
  files: string[];
  all: boolean;
  git: boolean;
}

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** An open project: its folder tree and git state, kept in step with the disk. */
export class Project {
  readonly root: string;
  readonly name: string;
  git = $state.raw<GitIndex | null>(null);
  problem = $state<string | null>(null);
  /** Told which files changed, or `null` when any of them may have. */
  onFiles: (paths: Set<string> | null) => void = () => {};

  private folders = $state.raw(new Map<string, Entry[]>());
  private expanded = $state.raw(new Set<string>());
  /** The latest listing asked for, per folder: an older answer is dropped. */
  private asked = new Map<string, number>();
  private gitBusy = false;
  private gitAgain = false;
  private closed = false;

  readonly rows: Row[] = $derived.by(() => {
    const rows: Row[] = [];
    const walk = (dir: string, depth: number) => {
      for (const entry of this.folders.get(dir) ?? []) {
        const path = join(dir, entry.name);
        const open = entry.dir && this.expanded.has(path);
        rows.push({ ...entry, path, depth, open });
        if (open) walk(path, depth + 1);
      }
    };
    walk("", 0);
    return rows;
  });

  private constructor(opened: { root: string; name: string; warning: string | null }) {
    this.root = opened.root;
    this.name = opened.name;
    this.problem = opened.warning;
  }

  static async open(path: string): Promise<Project> {
    const channel = new Channel<Changes>();
    let project: Project | undefined;
    channel.onmessage = (changes) => project?.onChanges(changes);
    project = new Project(await invoke("open_project", { path, changes: channel }));
    await Promise.all([project.load(""), project.refreshGit()]);
    return project;
  }

  close() {
    this.closed = true;
  }

  async toggle(path: string, open = !this.expanded.has(path)) {
    if (open) await this.load(path);
    const expanded = new Set(this.expanded);
    if (open) expanded.add(path);
    else expanded.delete(path);
    this.expanded = expanded;
  }

  /** Also used when the window gets focus, for anything the watcher missed. */
  refresh() {
    for (const dir of this.folders.keys()) {
      if (!dir || this.expanded.has(dir)) void this.load(dir);
    }
    void this.refreshGit();
    this.onFiles(null);
  }

  private async load(dir: string) {
    const ticket = (this.asked.get(dir) ?? 0) + 1;
    this.asked.set(dir, ticket);
    let entries: Entry[] | undefined;
    try {
      entries = await invoke<Entry[]>("list_dir", { root: this.root, dir });
    } catch (error) {
      // A folder deleted a moment ago disappears with its parent's update.
      if (!dir) this.problem = String(error);
    }
    if (this.asked.get(dir) !== ticket) return;
    const folders = new Map(this.folders);
    if (entries) folders.set(dir, entries);
    else folders.delete(dir);
    this.folders = folders;
  }

  private onChanges(changes: Changes) {
    if (this.closed) return;
    if (changes.all) return this.refresh();
    for (const dir of changes.dirs) {
      if (!dir || this.expanded.has(dir)) void this.load(dir);
    }
    // macOS also reports ignored folders, and a build writes thousands of files there.
    if (changes.git || !this.git?.allInsideIgnored(changes.files)) void this.refreshGit();
    if (changes.files.length) this.onFiles(new Set(changes.files));
  }

  /** One check at a time; changes during a check cause exactly one more. */
  private async refreshGit() {
    if (this.gitBusy) {
      this.gitAgain = true;
      return;
    }
    this.gitBusy = true;
    do {
      this.gitAgain = false;
      try {
        const status = await invoke<GitStatus | null>("git_status", { root: this.root });
        this.git = status && new GitIndex(status);
        if (this.problem?.startsWith("Git: ")) this.problem = null;
      } catch (error) {
        this.git = null;
        this.problem = `Git: ${error}`;
      }
    } while (this.gitAgain && !this.closed);
    this.gitBusy = false;
  }

  parentRow(row: Row): number {
    const parent = parentOf(row.path);
    return this.rows.findIndex((r) => r.path === parent);
  }
}
