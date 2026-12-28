// Checks the one retry after a connection timeout (src/lib/db/client.ts).
//   npx tsx scripts/check-db-retry.ts

import { retryConnect } from "../src/lib/db/client";

let failed = 0;
const check = (name: string, ok: boolean) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (!ok) failed++;
};
const error = (code: string) => Object.assign(new Error(code), { code });

/** Runs a function that throws the given codes in turn, then returns 1. */
async function run(codes: string[]) {
  let calls = 0;
  const result = await retryConnect(async () => {
    const code = codes[calls++];
    if (code) throw error(code);
    return 1;
  }).catch((e) => (e as { code: string }).code);
  return { calls, result };
}

async function main() {
  const same = async (codes: string[], calls: number, result: unknown) => {
    const r = await run(codes);
    return r.calls === calls && r.result === result;
  };
  check("success runs once", await same([], 1, 1));
  check("one connect timeout is retried", await same(["CONNECT_TIMEOUT"], 2, 1));
  check("two connect timeouts are reported", await same(["CONNECT_TIMEOUT", "CONNECT_TIMEOUT"], 2, "CONNECT_TIMEOUT"));
  check("a query error is not retried", await same(["23505"], 1, "23505"));
  check("a connection lost mid-query is not retried", await same(["CONNECTION_CLOSED"], 1, "CONNECTION_CLOSED"));
  if (failed) process.exit(1);
}
void main();
