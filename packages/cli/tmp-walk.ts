import { authenticate } from "./src/auth.ts";
import { loadConfig } from "./src/config.ts";
import { transport } from "@roomy-space/sdk";
const { ServiceAuthClient, DirectXrpcClient } = transport as any;
const SPACE = "did:plc:drzgt2m6lmcel62gfbzjeap3";
const cursorFor = (snapshot: number) =>
  Buffer.from(JSON.stringify({ snapshot, repo: "", collection: "", rkey: "" }), "utf8").toString("base64url");

async function main() {
  const [snap, limit] = [Number(process.argv[2]), Number(process.argv[3] ?? 1000)];
  const { agent } = await authenticate(loadConfig());
  const sa = new ServiceAuthClient(agent);
  const x = new DirectXrpcClient("https://api.roomy.space", "did:web:api.roomy.space", sa, { requestTimeoutMs: 300_000 });
  let cursor: string | undefined = cursorFor(snap);
  let pages = 0, records = 0, bytes = 0;
  const kinds = new Map<string, number>();
  const t0 = Date.now();
  const times: number[] = [];
  while (pages < 500) {
    pages++;
    const t = Date.now();
    const params: Record<string, string> = { space: SPACE, limit: String(limit) };
    if (cursor) params.cursor = cursor;
    const page: any = (await x.call("space.roomy.admin.getSpaceRecords", params)).data;
    times.push(Date.now() - t);
    for (const r of page.records) {
      records++;
      bytes += JSON.stringify(r.record).length;
      kinds.set(r.collection, (kinds.get(r.collection) ?? 0) + 1);
    }
    cursor = page.cursor;
    if (cursor === undefined) break;
  }
  const sorted = [...times].sort((a, b) => a - b);
  console.log(`snapshot<=${snap} pages=${pages} records=${records} bodyJson=${(bytes / 1048576).toFixed(1)}MiB total=${Date.now() - t0}ms pageMs min=${sorted[0]} median=${sorted[Math.floor(sorted.length / 2)]} max=${sorted[sorted.length - 1]}`);
  console.log("kinds:", [...kinds.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, n]) => `${k.split(".").slice(-1)[0]}=${n}`).join(" "));
  process.exit(0);
}
main();
