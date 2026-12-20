import { getAccess } from "@/lib/portfolio-session";
import { exportAll, today } from "@/lib/portfolio-store";

// JSON backup of all personal data. Dynamic (reads cookies), never cached.
export async function GET() {
  const access = await getAccess();
  if (!access.ok) {
    return Response.json({ error: access.reason }, { status: access.reason === "unauthorized" ? 401 : 503 });
  }
  const data = await exportAll();
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="stockdash-backup-${today()}.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}
