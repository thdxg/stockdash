// Runs every check script in one go: `npm run check:all`.
//
// - scripts/check-*.ts (pure rules: calendar, chart, alerts, broker, events, …)
// - scripts/update-holidays.ts --check (the holiday file still matches its rules)
// - scripts/e2e-broker.ts (fake Kiwoom server + embedded database, no network)
//
// Each runs in its own process so one failure does not hide the others.
// Exit code 1 if any failed. `--only=calendar,chart` runs a subset.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";

const dir = path.dirname(new URL(import.meta.url).pathname);
const only = process.argv
  .find((a) => a.startsWith("--only="))
  ?.slice(7)
  .split(",")
  .filter(Boolean);

const jobs: { name: string; file: string; args: string[] }[] = [
  ...readdirSync(dir)
    .filter((f) => /^check-.+\.ts$/.test(f) && f !== "check-all.ts")
    .sort()
    .map((f) => ({ name: f.replace(/^check-|\.ts$/g, ""), file: f, args: [] })),
  { name: "holidays-file", file: "update-holidays.ts", args: ["--check"] },
  { name: "e2e-broker", file: "e2e-broker.ts", args: [] },
].filter((j) => !only || only.includes(j.name));

/** Last human-readable line (skips JSON log lines such as the broker worker's expected errors). */
const summaryLine = (out: string) =>
  out
    .split("\n")
    .filter((l) => l.trim() && !l.trim().startsWith("{"))
    .at(-1) ?? "";

const results: { name: string; ok: boolean; ms: number; tail: string }[] = [];
for (const j of jobs) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ["--import", "tsx", path.join(dir, j.file), ...j.args], {
    encoding: "utf8",
    env: { ...process.env, FORCE_COLOR: "0" },
    timeout: 300_000,
  });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  const ok = r.status === 0;
  results.push({ name: j.name, ok, ms: Date.now() - t0, tail: ok ? summaryLine(out) : out.split("\n").slice(-25).join("\n") });
  console.log(`${ok ? "✓" : "✗"} ${j.name.padEnd(14)} ${String(Date.now() - t0).padStart(6)}ms  ${ok ? results.at(-1)!.tail : ""}`);
  if (!ok) console.log(results.at(-1)!.tail.replace(/^/gm, "    "));
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed${failed.length ? ` — failed: ${failed.map((f) => f.name).join(", ")}` : ""}`);
process.exit(failed.length ? 1 : 0);
