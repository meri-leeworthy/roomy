import { authenticate } from "./src/auth.ts";
import { loadConfig } from "./src/config.ts";
import { transport } from "@roomy-space/sdk";
const { ServiceAuthClient, DirectXrpcClient } = transport as any;
const SPACE = "did:plc:drzgt2m6lmcel62gfbzjeap3";

async function rss(): Promise<string> {
  try {
    const r = await fetch("https://api.roomy.space/metrics", { signal: AbortSignal.timeout(8000) });
    const m = /^roomy_process_rss_bytes (\d+)$/m.exec(await r.text());
    return m ? `${(Number(m[1]) / 1048576).toFixed(0)}MiB` : "?";
  } catch { return "down"; }
}
const cursorFor = (snapshot: number) =>
  Buffer.from(JSON.stringify({ snapshot, repo: "", collection: "", rkey: "" }), "utf8").toString("base64url");

async function main() {
  const { agent } = await authenticate(loadConfig());
  const sa = new ServiceAuthClient(agent);
  const x = new DirectXrpcClient("https://api.roomy.space", "did:web:api.roomy.space", sa, { requestTimeoutMs: 180_000 });
  for (const snap of process.argv.slice(2).map(Number)) {
    const before = await rss();
    const t = Date.now();
    try {
      const res: any = await x.call("space.roomy.admin.getSpaceRecords", { space: SPACE, limit: "1", cursor: cursorFor(snap) });
      console.log(`snapshot=${snap} ${Date.now() - t}ms rss ${before} -> ${await rss()} page=${res.data.records.length} next=${res.data.cursor ? "y" : "n"}`);
    } catch (e: any) {
      console.log(`snapshot=${snap} ${Date.now() - t}ms rss ${before} -> ${await rss()} ERR ${String(e?.message).slice(0, 90)}`);
      await new Promise((r) => setTimeout(r, 15000));
    }
  }
  process.exit(0);
}
main();
