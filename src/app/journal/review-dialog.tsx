"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { NotebookPen, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { Field, ResultMessage, useDialogAction } from "@/components/portfolio/form-bits";
import { deleteTradeAction, saveTradeReviewAction } from "@/app/portfolio-actions";
import { MISTAKE_CATEGORIES, RULE_FLAG_LABEL, RULE_KEYS, type RuleFlag, type Trade } from "@/lib/portfolio-types";

export function ReviewDialog({ t }: { t: Trade }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useDialogAction(saveTradeReviewAction, () => setOpen(false));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="xs">
          <NotebookPen /> 복기
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>복기 · {t.name || t.symbol}</DialogTitle>
          <DialogDescription>
            결과와 과정은 따로 평가합니다. &ldquo;원칙대로 했는데 손실&rdquo;은 실수가 아니고, &ldquo;과정이 나쁜데 수익&rdquo;이 가장 위험한 교사입니다.
          </DialogDescription>
        </DialogHeader>
        <form action={action} className="space-y-3">
          <input type="hidden" name="id" value={t.id} />
          <div>
            <p className="mb-1.5 text-xs font-medium">과정 점수 (결과를 보기 전 기준으로)</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {RULE_KEYS.map((r) => (
                <Field key={r.key} label={r.label}>
                  <NativeSelect name={`rule.${r.key}`} defaultValue={t.ruleFlags[r.key] ?? ""}>
                    <option value="">—</option>
                    {(Object.keys(RULE_FLAG_LABEL) as RuleFlag[]).map((f) => (
                      <option key={f} value={f}>
                        {RULE_FLAG_LABEL[f]}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              ))}
            </div>
          </div>
          <Field label="실수·원인 분류">
            <NativeSelect name="mistake" defaultValue={t.mistake}>
              <option value="">선택 안 함</option>
              {MISTAKE_CATEGORIES.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="진입 근거 (관찰 사실)">
            <Textarea name="entryReason" defaultValue={t.entryReason} />
          </Field>
          <Field label="청산 근거">
            <Textarea name="exitReason" defaultValue={t.exitReason} />
          </Field>
          <Field label="태그 (쉼표·공백 구분)">
            <Input name="tags" defaultValue={t.tags.join(", ")} placeholder="돌파, 시장약세, 실적" />
          </Field>
          <Field label="복기" hint="그 조건을 지켰는가? 못 지켰다면 언제 어떻게 바꿨는가? 같은 조건으로 열 번 반복해도 위험 한도를 지킬 수 있는가?">
            <Textarea name="review" defaultValue={t.review} className="min-h-28" />
          </Field>
          <ResultMessage state={state} />
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "저장 중…" : "저장"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteTradeButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      title="기록 삭제 (잘못 입력한 경우만)"
      disabled={pending}
      onClick={() => {
        if (!confirm("이 거래 기록을 삭제할까요? 통계에서도 빠집니다.")) return;
        start(async () => {
          await deleteTradeAction(id);
          router.refresh();
        });
      }}
    >
      <Trash2 />
    </Button>
  );
}
