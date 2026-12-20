import { cn } from "cn";

/** Marks a number as the book's illustrative assumption (가정값), not a validated optimum. */
export function Assumption({ className, title }: { className?: string; title?: string }) {
  return (
    <span
      title={title ?? "책의 교육용 예시를 따른 가정값입니다. 검증된 최적값이 아니며 설정에서 바꿀 수 있습니다."}
      className={cn(
        "inline-flex items-center rounded border border-amber-500/40 bg-amber-500/10 px-1 py-px text-[10px] leading-none font-medium whitespace-nowrap text-amber-700 dark:text-amber-400",
        className,
      )}
    >
      가정값
    </span>
  );
}
