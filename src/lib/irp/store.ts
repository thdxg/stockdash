// IRP data access (products with manual holdings, split-investment plans).
// Personal data: callers check access first; never call from a 'use cache' scope.

import { getDb, type Queryable, type Row } from "../db/client";
import { IRP_ASSET_CLASSES, type IrpAssetClass } from "../portfolio-types";
import type { DcaExecution, DcaInterval, DcaPlan, IrpProduct, RiskClass } from "./rules";

const str = (v: unknown) => (v == null ? "" : String(v));
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : str(v));
const json = <T>(v: unknown, fb: T): T => {
  if (v == null) return fb;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fb;
    }
  }
  return v as T;
};

function toProduct(r: Row): IrpProduct {
  const ac = str(r.asset_class) as IrpAssetClass;
  return {
    id: str(r.id),
    symbol: r.symbol == null || r.symbol === "" ? null : str(r.symbol),
    name: str(r.name),
    assetClass: IRP_ASSET_CLASSES.includes(ac) ? ac : "safe",
    riskClass: (str(r.risk_class) === "risk" ? "risk" : "safe") as RiskClass,
    qty: Number(r.qty ?? 0),
    manualValue: r.manual_value == null ? null : Number(r.manual_value),
    note: str(r.note),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export async function listIrpProducts(): Promise<IrpProduct[]> {
  const db = await getDb();
  return (await db.query(`SELECT * FROM irp_products ORDER BY created_at, name`)).map(toProduct);
}

export async function getIrpProduct(id: string): Promise<IrpProduct | null> {
  const db = await getDb();
  const rows = await db.query(`SELECT * FROM irp_products WHERE id = $1`, [id]);
  return rows[0] ? toProduct(rows[0]) : null;
}

export async function upsertIrpProduct(p: IrpProduct, q?: Queryable) {
  const db = q ?? (await getDb());
  await db.query(
    `INSERT INTO irp_products (id, symbol, name, asset_class, risk_class, qty, manual_value, note, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10::timestamptz)
     ON CONFLICT (id) DO UPDATE SET symbol = EXCLUDED.symbol, name = EXCLUDED.name, asset_class = EXCLUDED.asset_class,
       risk_class = EXCLUDED.risk_class, qty = EXCLUDED.qty, manual_value = EXCLUDED.manual_value, note = EXCLUDED.note,
       updated_at = EXCLUDED.updated_at`,
    [
      p.id,
      p.symbol,
      p.name,
      p.assetClass,
      p.riskClass,
      p.qty ?? 0,
      p.manualValue,
      p.note ?? "",
      p.createdAt || new Date().toISOString(),
      p.updatedAt || new Date().toISOString(),
    ],
  );
}

export async function deleteIrpProduct(id: string) {
  const db = await getDb();
  await db.query(`DELETE FROM irp_products WHERE id = $1`, [id]);
}

function toDca(r: Row): DcaPlan {
  const status = str(r.status);
  return {
    id: str(r.id),
    name: str(r.name),
    totalAmount: Number(r.total_amount),
    rounds: Number(r.rounds),
    startDate: str(r.start_date),
    interval: str(r.interval) as DcaInterval,
    executions: json<DcaExecution[]>(r.executions, []),
    note: str(r.note),
    status: status === "done" || status === "cancelled" ? status : "active",
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export async function listDcaPlans(): Promise<DcaPlan[]> {
  const db = await getDb();
  return (await db.query(`SELECT * FROM irp_dca_plans ORDER BY created_at DESC`)).map(toDca);
}

export async function getDcaPlan(id: string): Promise<DcaPlan | null> {
  const db = await getDb();
  const rows = await db.query(`SELECT * FROM irp_dca_plans WHERE id = $1`, [id]);
  return rows[0] ? toDca(rows[0]) : null;
}

export async function upsertDcaPlan(d: DcaPlan, q?: Queryable) {
  const db = q ?? (await getDb());
  await db.query(
    `INSERT INTO irp_dca_plans (id, name, total_amount, rounds, start_date, interval, executions, note, status, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::text::jsonb, $8, $9, $10::timestamptz, $11::timestamptz)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, total_amount = EXCLUDED.total_amount, rounds = EXCLUDED.rounds,
       start_date = EXCLUDED.start_date, interval = EXCLUDED.interval, executions = EXCLUDED.executions, note = EXCLUDED.note,
       status = EXCLUDED.status, updated_at = EXCLUDED.updated_at`,
    [
      d.id,
      d.name,
      d.totalAmount,
      d.rounds,
      d.startDate,
      d.interval,
      JSON.stringify(d.executions ?? []),
      d.note ?? "",
      d.status ?? "active",
      d.createdAt || new Date().toISOString(),
      d.updatedAt || new Date().toISOString(),
    ],
  );
}

export async function deleteDcaPlan(id: string) {
  const db = await getDb();
  await db.query(`DELETE FROM irp_dca_plans WHERE id = $1`, [id]);
}
