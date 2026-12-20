/** Data sources, delay and the book's 가정값 caveat. Shown on every page. */
export function SiteFooter() {
  return (
    <footer className="mx-auto w-full max-w-[1600px] px-3 pb-[calc(5.5rem+env(safe-area-inset-bottom))] text-[11px] leading-relaxed text-muted-foreground sm:px-4 md:pb-6">
      <div className="grid gap-x-6 gap-y-1 border-t pt-3 md:grid-cols-[auto_1fr_auto]">
        <p>
          <span className="font-medium text-foreground/80">데이터</span> 시세 한국 네이버 증권(KRX 종가) · 미국 Yahoo Finance · 선물·옵션·수급 네이버 증권 · 15~20분 이상 지연될 수
          있음
        </p>
        <p>
          <span className="font-medium text-foreground/80">기준</span> 「차트로 결정한다」 · 임계값·점수·신호는 모두{" "}
          <span className="font-medium text-foreground/80">가정값(검증 전)</span>이며 성과를 보장하지 않습니다
        </p>
        <p>
          <span className="font-medium text-foreground/80">투자 권유 아님</span> · 판단과 책임은 본인에게 있습니다
        </p>
      </div>
    </footer>
  );
}
