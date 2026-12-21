// Downloads DART's corpCode.xml and stores stock code → corp code in dart_corp_codes
// (the same work as GET /api/cron/dart-corp). Needs DART_API_KEY; DATABASE_URL for
// production, otherwise the local embedded database:
//   DART_API_KEY=… DATABASE_URL=… NODE_USE_ENV_PROXY=1 npx tsx scripts/refresh-dart-corp.ts
import { lookupDartCorpCodes, refreshDartCorpCodes } from "../src/lib/events/dart-corp";

async function main() {
  const r = await refreshDartCorpCodes(600_000);
  console.log(`stored ${r.count} listed companies in ${r.ms} ms`);
  const check = await lookupDartCorpCodes(["005930", "000660", "403870"]);
  console.log(check);
  if (!check.ok || !check.codes["005930"]) throw new Error("lookup after refresh failed");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
