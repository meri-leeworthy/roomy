import { authenticate } from "./src/auth.ts";
import { loadConfig } from "./src/config.ts";
import { transport } from "@roomy-space/sdk";
const { ServiceAuthClient, DirectXrpcClient } = transport as any;
const SPACE = "did:plc:drzgt2m6lmcel62gfbzjeap3";
const cursorFor = (snapshot: number) =>
  Buffer.from(JSON.stringify({ snapshot, repo: "", collection: "", rkey: "" }), "utf8").toString("base64url");
async function main() {
  const { agent } = await authenticate(loadConfig());
  const sa = new ServiceAuthClient(agent);
  const x = new DirectXrpcClient("https://api.roomy.space", "did:web:api.roomy.space", sa, { requestTimeoutMs: 120_000 });
  for (const snap of [10000, 50000]) {
    let cursor: string | undefined = cursorFor(snap), pages = 0, rec = 0, upd = 0, maxBytes = 0, sumBytes = 0;
    while (pages < 100) {
      pages++;
      const params: Record<string, string> = { space: SPACE, limit: "1000" };
      if (cursor) params.cursor = cursor;
      const page: any = (await x.call("space.roomy.admin.getSpaceRecords", params)).data;
      for (const r of page.records) {
        rec++;
        if (r.op === "update") upd++;
        const b = JSON.stringify(r.record).length;
        sumBytes += b; if (b > maxBytes) maxBytes = b;
      }
      cursor = page.cursor;
      if (!cursor) break;
    }
    console.log(`snap=${snap} records=${rec} updates=${upd} (${(100 * upd / rec).toFixed(2)}%) avg=${(sumBytes / rec / 1024).toFixed(2)}KiB max=${(maxBytes / 1024).toFixed(0)}KiB json=${(sumBytes / 1048576).toFixed(1)}MiB`);
  }
  process.exit(0);
}
main();
