"use client";

import { useActionState } from "react";
import { CheckCircle2, AlertTriangle } from "lucide-react";
import { cn } from "cn";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ActionResult } from "@/lib/portfolio-types";

/** Labeled field with an optional hint line. */
export function Field({
  label,
  hint,
  children,
  className,
  htmlFor,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  htmlFor?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={htmlFor} className="text-xs text-muted-foreground">
        {label}
      </Label>
      {children}
      {hint && <p className="text-[11px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function NumInput(props: React.ComponentProps<typeof Input>) {
  return <Input inputMode="decimal" type="text" autoComplete="off" className="tabular-nums" {...props} />;
}

export function ResultMessage({ state, okText }: { state: ActionResult<unknown> | null | undefined; okText?: string }) {
  if (!state) return null;
  if (state.ok) {
    if (!okText) return null;
    return (
      <p className="flex items-center gap-1.5 text-sm text-emerald-600 dark:text-emerald-400" role="status">
        <CheckCircle2 className="size-4" /> {okText}
      </p>
    );
  }
  return (
    <p className="flex items-start gap-1.5 text-sm text-destructive" role="alert">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {state.error}
    </p>
  );
}

/** useActionState for a dialog form: calls `onOk` (e.g. close the dialog) after a successful action. */
export function useDialogAction<T>(
  fn: (prev: unknown, f: FormData) => Promise<ActionResult<T>>,
  onOk: () => void,
) {
  return useActionState(async (prev: ActionResult<T> | null, f: FormData) => {
    const r = await fn(prev, f);
    if (r.ok) onOk();
    return r;
  }, null);
}
