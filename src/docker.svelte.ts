import { invoke } from "@tauri-apps/api/core";
import type { Container } from "./status";

export interface Port { published: string | null; target: string; protocol: string; address: string | null }
export interface Mount { volume: boolean; source: string | null; target: string; readOnly: boolean }

export interface Service {
  name: string;
  image: string | null;
  build: string | null;
  about: string | null;
  guessed: boolean;
  ports: Port[];
  needs: { service: string; until: string | null }[];
  networks: string[];
  networkMode: string | null;
  mounts: Mount[];
  /** Names only: the values never reach the interface. */
  environment: string[];
  profiles: string[];
}

export interface ComposeProject {
  name: string;
  files: string[];
  services: Service[];
}

/** Between two looks at the containers. */
const EVERY = 3000;

/** The compose files of one project, and what the chosen one describes. */
export class Docker {
  files = $state.raw<string[]>([]);
  file = $state<string | null>(null);
  project = $state.raw<ComposeProject | null>(null);
  /** Why the file could not be read. */
  problem = $state<string | null>(null);
  /** `null` until known. */
  containers = $state.raw<Container[] | null>(null);
  /** Why live status is missing. */
  offline = $state<string | null>(null);

  private watching = false;
  private asked = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private root: string) {}

  async find() {
    this.files = await invoke<string[]>("compose_files", { root: this.root });
    if (this.file && this.files.includes(this.file)) return;
    const before = localStorage.getItem(`compose:${this.root}`);
    this.file = before && this.files.includes(before) ? before : (this.files[0] ?? null);
  }

  choose(file: string) {
    this.file = file;
    localStorage.setItem(`compose:${this.root}`, file);
    this.project = null;
    this.containers = null;
    void this.load();
  }

  /** Something changed on disk; `null` when it may have been anything. */
  async changed(paths: Set<string> | null) {
    if (paths && ![...paths].some((p) => /\.ya?ml$|(^|\/)\.env[^/]*$/.test(p))) return;
    await this.find();
    if (this.watching) await this.load();
  }

  /** Keeps everything up to date until the returned function is called. */
  watch() {
    this.watching = true;
    void this.load();
    return () => {
      this.watching = false;
      clearTimeout(this.timer);
    };
  }

  private async load() {
    const ticket = ++this.asked;
    if (!this.file) {
      this.project = null;
      return;
    }
    try {
      const project = await invoke<ComposeProject>("compose_project", { root: this.root, file: this.file });
      if (ticket !== this.asked) return;
      this.project = project;
      this.problem = null;
    } catch (error) {
      if (ticket !== this.asked) return;
      this.project = null;
      this.problem = String(error);
    }
    await this.look(ticket);
  }

  private async look(ticket: number) {
    clearTimeout(this.timer);
    if (!this.watching || ticket !== this.asked || !this.project) return;
    if (document.visibilityState === "visible") {
      let containers: Container[] | null = null;
      let offline: string | null = null;
      try {
        containers = await invoke<Container[]>("compose_containers", { project: this.project.name });
      } catch (error) {
        offline = String(error);
      }
      if (!this.watching || ticket !== this.asked) return;
      this.containers = containers;
      this.offline = offline;
    }
    this.timer = setTimeout(() => void this.look(ticket), EVERY);
  }
}
