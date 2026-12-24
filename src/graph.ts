/** Where the boxes and lines of the Docker map go. */

export interface Part {
  name: string;
  needs: string[];
  networks: string[];
  volumes: string[];
}

export type Kind = "service" | "network" | "volume";

export interface Node {
  /** Unique across kinds: a volume may be called the same as a service. */
  id: string;
  kind: Kind;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Edge {
  /** From what needs or uses, to what is needed or used. */
  from: string;
  to: string;
  kind: "needs" | "network" | "volume";
  path: string;
}

export interface Graph {
  nodes: Node[];
  edges: Edge[];
  width: number;
  height: number;
}

const SERVICE = { width: 200, height: 108 };
const SHARED = { width: 140, height: 30 };
const GAP = { x: 64, y: 22 };
const EDGE = 24;
/** Longer columns continue in another one beside them. */
const MAX_COLUMN = 6;

export const idOf = (kind: Kind, name: string) => `${kind}:${name}`;

/** Used by at least two services. A network that joins all of them says nothing, so it is left out. */
export function shared(parts: Part[], of: "networks" | "volumes"): string[] {
  const users = new Map<string, number>();
  for (const part of parts) for (const name of new Set(part[of])) users.set(name, (users.get(name) ?? 0) + 1);
  return [...users].filter(([, n]) => n > 1 && (of === "volumes" || n < parts.length)).map(([name]) => name);
}

/** Each service stands to the right of everything that needs it. */
function columnsOf(parts: Part[]): string[][] {
  const known = new Set(parts.map((p) => p.name));
  const depth = new Map(parts.map((p) => [p.name, 0]));
  // Compose refuses circles. If one gets here anyway, the limit ends the loop.
  for (let round = 0, moved = true; moved && round < parts.length; round++) {
    moved = false;
    for (const part of parts) {
      for (const need of part.needs) {
        const least = depth.get(part.name)! + 1;
        if (known.has(need) && depth.get(need)! < least) {
          depth.set(need, least);
          moved = true;
        }
      }
    }
  }
  const columns: string[][] = [];
  for (const part of parts) (columns[depth.get(part.name)!] ??= []).push(part.name);
  return columns.filter(Boolean);
}

/** Puts boxes near what they are connected to in the column before, which avoids most crossings. */
function untangle(columns: string[][], links: [string, string][]) {
  for (let i = 1; i < columns.length; i++) {
    const place = new Map(columns.slice(0, i).flatMap((c) => c.map((id, at) => [id, at / c.length] as const)));
    const pull = new Map(
      columns[i].map((id, at) => {
        const near = links.flatMap(([a, b]) => (b === id && place.has(a) ? [place.get(a)!] : []));
        return [id, near.length ? near.reduce((x, y) => x + y, 0) / near.length : at / columns[i].length];
      }),
    );
    columns[i].sort((a, b) => pull.get(a)! - pull.get(b)!);
  }
}

export function draw(parts: Part[]): Graph {
  const known = new Set(parts.map((p) => p.name));
  const volumes = shared(parts, "volumes");
  const networks = shared(parts, "networks");
  const links: { from: string; to: string; kind: Edge["kind"] }[] = parts.flatMap((p) => [
    ...p.needs.filter((n) => known.has(n)).map((n) => ({ from: idOf("service", p.name), to: idOf("service", n), kind: "needs" as const })),
    ...[...new Set(p.volumes)].filter((v) => volumes.includes(v)).map((v) => ({ from: idOf("service", p.name), to: idOf("volume", v), kind: "volume" as const })),
    ...p.networks.filter((n) => networks.includes(n)).map((n) => ({ from: idOf("service", p.name), to: idOf("network", n), kind: "network" as const })),
  ]);

  const columns = columnsOf(parts).map((c) => c.map((name) => idOf("service", name)));
  const last = [...volumes.map((v) => idOf("volume", v)), ...networks.map((n) => idOf("network", n))];
  if (last.length) columns.push(last);
  untangle(columns, links.map((l) => [l.from, l.to]));

  const pieces = columns.flatMap((column) => {
    const count = Math.ceil(column.length / MAX_COLUMN);
    const size = Math.ceil(column.length / count);
    return Array.from({ length: count }, (_, i) => column.slice(i * size, (i + 1) * size));
  });
  const sizeOf = (id: string) => (id.startsWith("service:") ? SERVICE : SHARED);
  const heightOf = (column: string[]) => column.reduce((sum, id) => sum + sizeOf(id).height + GAP.y, -GAP.y);
  const tallest = Math.max(0, ...pieces.map(heightOf));

  const nodes = new Map<string, Node>();
  let x = EDGE;
  for (const column of pieces) {
    let y = EDGE + (tallest - heightOf(column)) / 2;
    for (const id of column) {
      const { width, height } = sizeOf(id);
      const at = id.indexOf(":");
      nodes.set(id, { id, kind: id.slice(0, at) as Kind, name: id.slice(at + 1), x, y, width, height });
      y += height + GAP.y;
    }
    x += sizeOf(column[0]).width + GAP.x;
  }

  const edges = links.map(({ from, to, kind }) => {
    const [a, b] = [nodes.get(from)!, nodes.get(to)!];
    const [x1, y1, x2, y2] = [a.x + a.width, a.y + a.height / 2, b.x, b.y + b.height / 2];
    const bend = Math.max(GAP.x / 2, (x2 - x1) / 2);
    return { from, to, kind, path: `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}` };
  });
  return { nodes: [...nodes.values()], edges, width: pieces.length ? x - GAP.x + EDGE : 0, height: tallest + 2 * EDGE };
}

/** A node, everything it is directly connected to, and nothing else. */
export function around(graph: Graph, id: string): Set<string> {
  const near = new Set([id]);
  for (const { from, to } of graph.edges) {
    if (from === id) near.add(to);
    if (to === id) near.add(from);
  }
  return near;
}
