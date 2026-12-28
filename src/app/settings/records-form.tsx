"use client";

import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ResultMessage } from "@/components/portfolio/form-bits";

// Kept in step with src/lib/records-backup.ts (server only: it opens the database).
const APP = "stockdash-records";
const PAGE = 500;

type Rows = Record<string, unknown>[];
type RecordsFile = { app: string; schemaVersion: number; exportedAt: string; tables: Record<string, Rows> };
type Result = { ok: true; data: string } | { ok: false; error: string };

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: "no-store", redirect: "error", ...init });
  const body = await r.json().catch(() => null);
  if (!r.ok || !body) throw new Error(body?.error === "unauthorized" ? "로그인이 필요합니다." : (body?.error ?? `서버 오류 (${r.status})`));
  return body as T;
}

export function RecordsForm({ labels }: { labels: Record<string, string> }) {
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const run = async (job: () => Promise<string>) => {
    setResult(null);
    setBusy("준비 중…");
    try {
      setResult({ ok: true, data: await job() });
    } catch (e) {
      setResult({ ok: false, error: e instanceof Error ? e.message : "실패했습니다." });
    } finally {
      setBusy(null);
    }
  };

  const exportAll = () =>
    run(async () => {
      const { schemaVersion, counts } = await call<{ schemaVersion: number; counts: Record<string, number> }>("/settings/records");
      const tables: Record<string, Rows> = {};
      for (const [table, n] of Object.entries(counts)) {
        const rows: Rows = [];
        while (rows.length < n) {
          setBusy(`${labels[table] ?? table} ${rows.length}/${n}`);
          const page = await call<{ rows: Rows }>(`/settings/records?table=${table}&offset=${rows.length}`);
          if (page.rows.length === 0) throw new Error(`${labels[table] ?? table}: ${n}행 중 ${rows.length}행만 읽었습니다. 다시 시도하세요.`);
          rows.push(...page.rows);
        }
        tables[table] = rows;
      }
      const out: RecordsFile = { app: APP, schemaVersion, exportedAt: new Date().toISOString(), tables };
      const url = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `stockdash-records-${out.exportedAt.slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return `내보냈습니다: ${Object.entries(tables).map(([t, r]) => `${labels[t] ?? t} ${r.length}`).join(" · ")}`;
    });

  const importAll = () =>
    run(async () => {
      const f = file.current?.files?.[0];
      if (!f) throw new Error("기록 백업 파일을 선택하세요.");
      let b: RecordsFile;
      try {
        b = JSON.parse(await f.text());
      } catch {
        throw new Error("JSON 형식이 아닙니다.");
      }
      if (b?.app !== APP || !b.tables || typeof b.tables !== "object") throw new Error("StockDash 기록 백업 파일이 아닙니다.");
      const done: string[] = [];
      for (const [table, rows] of Object.entries(b.tables)) {
        if (!labels[table] || !Array.isArray(rows)) throw new Error(`알 수 없는 항목입니다: ${table}`);
        let added = 0;
        for (let i = 0; i < rows.length; i += PAGE) {
          setBusy(`${labels[table]} ${i}/${rows.length}`);
          const r = await call<{ added: number }>("/settings/records", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ table, rows: rows.slice(i, i + PAGE) }),
          });
          added += r.added;
        }
        done.push(`${labels[table]} ${added}${added < rows.length ? ` (이미 있음 ${rows.length - added})` : ""}`);
      }
      return `추가했습니다: ${done.join(" · ")}`;
    });

  return (
    <div className="space-y-4">
      <Button type="button" variant="outline" disabled={!!busy} onClick={exportAll}>
        <Download /> 기록 내보내기
      </Button>
      <div className="space-y-3 rounded-lg border p-3">
        <p className="text-sm font-medium">기록 가져오기</p>
        <Input ref={file} type="file" accept="application/json,.json" aria-label="기록 백업 파일" />
        <p className="text-xs text-muted-foreground">없는 기록만 추가합니다. 이미 저장된 기록은 바꾸거나 지우지 않으며, 중간에 끊기면 다시 실행해도 됩니다.</p>
        <Button type="button" variant="secondary" disabled={!!busy} onClick={importAll}>
          <Upload /> 가져오기
        </Button>
      </div>
      {busy && <p role="status" className="text-xs text-muted-foreground">{busy}</p>}
      <ResultMessage state={result} okText={result?.ok ? result.data : undefined} />
    </div>
  );
}
