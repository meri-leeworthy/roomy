import { authenticate } from "./src/auth.ts";
import { loadConfig } from "./src/config.ts";
import { transport } from "@roomy-space/sdk";

const { ServiceAuthClient, DirectXrpcClient } = transport as any;
const SPACE = "did:plc:drzgt2m6lmcel62gfbzjeap3";
const ROOM = "01M2EX1TXHRFWC5D4JEZTRQSKT"; // little-fox worker room, for the append probe

const t0 = Date.now();
const ms = () => Date.now() - t0;

async function health(): Promise<string> {
  try {
    const r = await fetch("https://api.roomy.space/health", { signal: AbortSignal.timeout(8000) });
    const j: any = await r.json();
    return `up=${j.uptime?.toFixed(0)}s`;
  } catch { return "health-err"; }
}
async function rss(): Promise<string> {
  try {
    const r = await fetch("https://api.roomy.space/metrics", { signal: AbortSignal.timeout(8000) });
    const m = /^roomy_process_rss_bytes (\d+)$/m.exec(await r.text());
    return m ? `${(Number(m[1]) / 1048576).toFixed(0)}MiB` : "?";
  } catch { return "?"; }
}

async function main() {
  const { agent, xrpc } = await authenticate(loadConfig());
  const sa = new ServiceAuthClient(agent);
  const x = new DirectXrpcClient("https://api.roomy.space", "did:web:api.roomy.space", sa, { requestTimeoutMs: 300_000 });

  let stop = false;
  const samples: string[] = [];
  const sampler = (async () => {
    while (!stop) {
      await new Promise((r) => setTimeout(r, 3000));
      if (stop) break;
      samples.push(`${ms()}ms ${await health()} ${await rss()}`);
    }
  })();

  console.log(`[${ms()}ms] baseline ${await health()} ${await rss()}`);

  // ── A. counts
  let t = Date.now();
  const counts: any = (await x.call("space.roomy.admin.getSpaceRecordCounts", { space: SPACE })).data;
  console.log(`A counts ${Date.now() - t}ms ${await rss()}`);
  const sumKind = counts.byKind.reduce((s: number, k: any) => s + k.count, 0);
  const sumRepo = counts.byRepo.reduce((s: number, r: any) => s + r.count, 0);
  const info = counts.byKind.find((k: any) => k.kind === "spaceInfo");
  console.log(JSON.stringify({
    snapshot: counts.snapshot, total: counts.total, sumKind, sumRepo,
    kinds: counts.byKind.map((k: any) => `${k.kind}=${k.count}`),
    repos: counts.byRepo.length, topRepos: counts.byRepo.slice(0, 5),
    spaceInfo: info?.count ?? 0, unexpressible: counts.unexpressible,
  }, null, 1));

  // ── B. full page walk
  const seen = new Set<string>();
  let dups = 0, pages = 0, unsorted = 0, total = 0;
  const perRoom = new Map<string, number>();
  const shape: string[] = [];
  let cursor: string | undefined;
  let firstCursor: string | undefined;
  let firstSnapshot: number | undefined;
  let lastKey = "";
  const walkStart = Date.now();
  const pageTimes: number[] = [];
  while (pages < 200) {
    pages++;
    const params: Record<string, string> = { space: SPACE, limit: "1000" };
    if (cursor !== undefined) params.cursor = cursor;
    const pt = Date.now();
    const page: any = (await x.call("space.roomy.admin.getSpaceRecords", params)).data;
    pageTimes.push(Date.now() - pt);
    for (const r of page.records) {
      total++;
      const key = `${r.repo}|${r.collection}|${r.rkey}`;
      if (seen.has(key)) dups++;
      seen.add(key);
      if (key < lastKey) unsorted++;
      lastKey = key;
      if (r.collection === "space.roomy.room.message" && typeof r.record.room === "string") {
        perRoom.set(r.record.room, (perRoom.get(r.record.room) ?? 0) + 1);
      }
      if (shape.length < 3) {
        shape.push(JSON.stringify({
          rkey: r.rkey, collection: r.collection, op: r.op,
          $type: r.record.$type, createdAt: r.record.createdAt,
          keys: Object.keys(r.record).slice(0, 12),
          internal: ["storedRepo", "orderStamp", "ops", "bodyBytes"].filter((f) => f in r.record),
        }));
      }
    }
    if (firstCursor === undefined) {
      firstCursor = page.cursor;
      firstSnapshot = counts.snapshot;
    }
    cursor = page.cursor;
    if (cursor === undefined) break;
  }
  console.log(`[${ms()}ms] B walk ${Date.now() - walkStart}ms pages=${pages} records=${total} unique=${seen.size} dups=${dups} unsorted=${unsorted} ${await rss()}`);
  console.log(`  page ms: min=${Math.min(...pageTimes)} max=${Math.max(...pageTimes)} median=${pageTimes.sort((a, b) => a - b)[Math.floor(pageTimes.length / 2)]}`);
  console.log("  shape:", shape.join("\n         "));
  console.log(`  records=${total} counts.total=${counts.total} equal=${total === counts.total}`);
  const rooms = [...perRoom.entries()].sort((a, b) => a[1] - b[1]);
  console.log(`  message rooms=${rooms.length} smallest=${JSON.stringify(rooms.slice(0, 5))}`);

  // ── C. filters
  for (const [label, filter] of [
    ["collection=message", { collection: "space.roomy.room.message" }],
    ["repo=space", { repo: SPACE }],
  ] as const) {
    const p: any = (await x.call("space.roomy.admin.getSpaceRecords", { space: SPACE, limit: "1000", ...filter })).data;
    console.log(`C ${label}: page1=${p.records.length} cursor=${p.cursor ? "yes" : "no"}`);
  }

  // ── D. cursor stability across an append
  if (firstCursor !== undefined) {
    const before: any = (await x.call("space.roomy.admin.getSpaceRecords", { space: SPACE, limit: "100" })).data;
    const snap = firstCursor;
    const appended = await x.procedure("space.roomy.space.sendEvents", {
      spaceId: SPACE,
      events: [{
        id: (await import("@roomy-space/sdk")).newUlid(),
        $type: "space.roomy.message.createMessage.v0",
        room: ROOM,
        body: { mimeType: "text/plain", data: { $bytes: Buffer.from("paging probe: cursor stability check in a busy space", "utf8").toString("base64") } },
        extensions: {},
      }],
    } as any).catch((e: any) => ({ err: e.message }));
    const cont: any = (await x.call("space.roomy.admin.getSpaceRecords", { space: SPACE, limit: "100", cursor: snap })).data;
    const firstKeys = new Set(before.records.map((r: any) => `${r.repo}|${r.collection}|${r.rkey}`));
    const overlap = cont.records.filter((r: any) => firstKeys.has(`${r.repo}|${r.collection}|${r.rkey}`)).length;
    console.log(`D append=${JSON.stringify(appended).slice(0, 80)} continuation=${cont.records.length} overlapWithPage1=${overlap} snapshotKept=${JSON.parse(Buffer.from(snap!, "base64url").toString()).snapshot === counts.snapshot}`);
  }

  // ── E. one-room cross-check against the public read path
  const roomId = rooms[0]?.[0];
  if (roomId) {
    let count = 0, cur: string | undefined, gp = 0;
    while (gp < 60) {
      gp++;
      const params: Record<string, string> = { roomId, limit: "100" };
      if (cur !== undefined) params.cursor = cur;
      const res: any = (await x.call("space.roomy.room.getMessages", params)).data;
      count += res.messages.length;
      cur = res.cursor;
      if (cur === undefined) break;
    }
    console.log(`E room ${roomId}: getMessages=${count} folded=${rooms[0]![1]} match=${count === rooms[0]![1]} pages=${gp}${cur ? " (capped)" : ""}`);
  }

  stop = true;
  await sampler;
  console.log(`[${ms()}ms] final ${await health()} ${await rss()}`);
  console.log("samples:\n  " + samples.join("\n  "));
  process.exit(0);
}
main();
