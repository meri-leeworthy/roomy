import { authenticate } from "./src/auth.ts";
import { loadConfig } from "./src/config.ts";
import { transport } from "@roomy-space/sdk";
const { ServiceAuthClient, DirectXrpcClient } = transport as any;
const SPACE = "did:plc:drzgt2m6lmcel62gfbzjeap3";

async function main() {
  const { agent } = await authenticate(loadConfig());
  const sa = new ServiceAuthClient(agent);
  const x = new DirectXrpcClient("https://api.roomy.space", "did:web:api.roomy.space", sa, { requestTimeoutMs: 60_000 });
  const has = async (s: number) => {
    const r: any = await x.call("space.roomy.sync.getEvents", { streamDid: SPACE, cursor: String(s), limit: "1" });
    return r.data.events.length > 0;
  };
  if (!(await has(0))) { console.log("empty stream"); return; }
  let lo = 0, hi = 10000;
  while (await has(hi)) { lo = hi; hi *= 2; if (hi > 2 ** 40) throw new Error("too big"); }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (await has(mid)) lo = mid; else hi = mid;
  }
  console.log(`latest_event=${lo} changes=${lo + 1}`);
  process.exit(0);
}
main();
