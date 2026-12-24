export interface Container {
  service: string;
  name: string;
  state: string;
  /** In Docker's words, for example "Up 2 hours (healthy)". */
  status: string;
}

export interface Summary {
  tone: "good" | "busy" | "bad" | "off";
  label: string;
}

/** One line for all containers of a service. The worst one decides. */
export function summary(containers: Container[]): Summary {
  if (!containers.length) return { tone: "off", label: "Not started" };
  const running = containers.filter((c) => c.state === "running");
  const says = (text: string) => running.some((c) => c.status.includes(text));
  if (containers.some((c) => c.state === "restarting")) return { tone: "bad", label: "Restarting" };
  if (says("(unhealthy)")) return { tone: "bad", label: "Unhealthy" };
  if (says("(health: starting)")) return { tone: "busy", label: "Starting" };
  if (running.length === containers.length) {
    return { tone: "good", label: `${says("(healthy)") ? "Healthy" : "Running"}${running.length > 1 ? ` ×${running.length}` : ""}` };
  }
  if (running.length) return { tone: "busy", label: `${running.length} of ${containers.length} running` };
  if (containers.some((c) => c.state === "paused")) return { tone: "off", label: "Paused" };
  if (containers.every((c) => c.state === "created")) return { tone: "off", label: "Created" };
  const codes = containers.map((c) => Number(/^Exited \((\d+)\)/.exec(c.status)?.[1] ?? 0));
  const code = codes.find((c) => c !== 0) ?? 0;
  // 137 and 143 are what `docker stop` usually leaves behind.
  if (code === 0 || code === 143 || code === 137) return { tone: "off", label: code === 0 ? "Finished" : "Stopped" };
  return { tone: "bad", label: `Failed (exit code ${code})` };
}
