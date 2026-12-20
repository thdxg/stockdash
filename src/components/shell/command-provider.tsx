"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { ArrowRight, LineChart, Moon, RefreshCw, Search } from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { refreshMarketData, setMarket } from "@/app/actions";
import { NAV, NAV_GROUPS } from "@/lib/nav";
import { US } from "@/lib/universe";
import { KR } from "@/lib/universe-kr";

type Ctx = { openPalette: () => void; openHelp: () => void };
const CommandCtx = createContext<Ctx>({ openPalette: () => {}, openHelp: () => {} });
export const useCommand = () => useContext(CommandCtx);

type StockEntry = { symbol: string; name: string; market: "US" | "KR"; sector: string };

function buildStocks(): StockEntry[] {
  const out = new Map<string, StockEntry>();
  for (const cfg of [US, KR]) {
    for (const sec of cfg.sectors) {
      for (const sym of [sec.etf, ...sec.stocks]) {
        if (out.has(sym)) continue;
        out.set(sym, {
          symbol: sym,
          name: cfg.names?.[sym] ?? (sym === sec.etf ? `${sec.name} ETF` : sym),
          market: cfg.id === "kr" ? "KR" : "US",
          sector: sec.name,
        });
      }
    }
  }
  return [...out.values()];
}

const STOCKS = buildStocks();

/** Text fields where single-key shortcuts must not fire. */
function isTyping(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export function CommandProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const [query, setQuery] = useState("");
  const [, start] = useTransition();
  const gPressed = useRef<number>(0);

  const go = useCallback(
    (href: string) => {
      setOpen(false);
      setQuery("");
      router.push(href);
    },
    [router],
  );
  const toggleTheme = useCallback(() => setTheme(resolvedTheme === "dark" ? "light" : "dark"), [resolvedTheme, setTheme]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || e.defaultPrevented) return;
      if (document.querySelector("[role=dialog][data-state=open]")) return;
      if (e.key === "/") {
        e.preventDefault();
        setOpen(true);
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        setHelp(true);
        return;
      }
      const now = Date.now();
      if (now - gPressed.current < 1200) {
        gPressed.current = 0;
        const item = NAV.find((n) => n.key === e.key.toLowerCase());
        if (item) {
          e.preventDefault();
          router.push(item.href);
        }
        return;
      }
      if (e.key === "g") {
        gPressed.current = now;
        return;
      }
      if (e.key === "t") toggleTheme();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, toggleTheme]);

  const ctx = useMemo<Ctx>(() => ({ openPalette: () => setOpen(true), openHelp: () => setHelp(true) }), []);
  const typed = query.trim().toUpperCase().replace(/\s+/g, "");
  const typedValid = /^[A-Z0-9^.=\-]{1,15}$/.test(typed);

  return (
    <CommandCtx.Provider value={ctx}>
      {children}
      <CommandDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setQuery("");
        }}
      >
        <CommandInput value={query} onValueChange={setQuery} placeholder="페이지, 종목명, 티커 검색… (예: 삼성전자, NVDA)" />
        <CommandList>
          <CommandEmpty>일치하는 항목이 없습니다</CommandEmpty>
          {typedValid && (
            <CommandGroup heading="티커 바로 열기" forceMount>
              <CommandItem value={`__open ${typed}`} forceMount onSelect={() => go(`/stock/${encodeURIComponent(typed)}`)}>
                <ArrowRight />
                <span>
                  <span className="num font-medium">{typed}</span> 종목 페이지 열기
                </span>
                <CommandShortcut>↵</CommandShortcut>
              </CommandItem>
            </CommandGroup>
          )}
          {NAV_GROUPS.map((g) => (
            <CommandGroup key={g.id} heading={g.label}>
              {g.items.map((n) => (
                <CommandItem key={n.href} value={`${n.title} ${n.label} ${n.href}`} onSelect={() => go(n.href)}>
                  <n.icon />
                  <span>{n.title}</span>
                  <CommandShortcut>G {n.key.toUpperCase()}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
          <CommandGroup heading="동작">
            <CommandItem
              value="데이터 새로고침 refresh"
              onSelect={() => {
                setOpen(false);
                start(() => refreshMarketData());
              }}
            >
              <RefreshCw />
              데이터 새로고침
            </CommandItem>
            <CommandItem
              value="테마 전환 다크 라이트 theme"
              onSelect={() => {
                setOpen(false);
                toggleTheme();
              }}
            >
              <Moon />
              테마 전환 (라이트/다크)
              <CommandShortcut>T</CommandShortcut>
            </CommandItem>
            {(["us", "kr"] as const).map((id) => (
              <CommandItem
                key={id}
                value={`시장 전환 ${id === "us" ? "미국 US" : "한국 KR"}`}
                onSelect={() => {
                  setOpen(false);
                  start(() => setMarket(id));
                }}
              >
                <LineChart />
                시장 전환: {id === "us" ? "미국" : "한국"}
              </CommandItem>
            ))}
            <CommandItem
              value="단축키 도움말 help shortcuts"
              onSelect={() => {
                setOpen(false);
                setHelp(true);
              }}
            >
              <Search />
              단축키 보기
              <CommandShortcut>?</CommandShortcut>
            </CommandItem>
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading="종목">
            {STOCKS.map((s) => (
              <CommandItem
                key={s.symbol}
                value={`${s.symbol} ${s.name}`}
                keywords={[s.sector, s.symbol.replace(/\.(KS|KQ)$/, "")]}
                onSelect={() => go(`/stock/${encodeURIComponent(s.symbol)}`)}
              >
                <span className="w-7 shrink-0 rounded-sm bg-muted px-1 text-center text-[10px] font-medium text-muted-foreground">
                  {s.market}
                </span>
                {s.market === "KR" ? (
                  <span className="truncate">{s.name}</span>
                ) : (
                  <span className="num font-medium">{s.symbol}</span>
                )}
                <span className="truncate text-xs text-muted-foreground">
                  {s.market === "KR" ? <span className="num">{s.symbol.replace(/\.(KS|KQ)$/, "")}</span> : null}
                  {s.market === "KR" ? " · " : ""}
                  {s.sector}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
        <div className="flex items-center gap-3 border-t px-3 py-2 text-[11px] text-muted-foreground">
          <KbdGroup>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> 이동
          </KbdGroup>
          <KbdGroup>
            <Kbd>↵</Kbd> 열기
          </KbdGroup>
          <KbdGroup>
            <Kbd>esc</Kbd> 닫기
          </KbdGroup>
          <span className="ml-auto">목록에 없는 티커도 입력 후 ↵</span>
        </div>
      </CommandDialog>
      <ShortcutHelp open={help} onOpenChange={setHelp} />
    </CommandCtx.Provider>
  );
}

function ShortcutHelp({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const mod = isMac() ? "⌘" : "Ctrl";
  const rows: [React.ReactNode, string][] = [
    [
      <KbdGroup key="k">
        <Kbd>{mod}</Kbd>
        <Kbd>K</Kbd>
      </KbdGroup>,
      "명령 팔레트 (페이지·종목 이동)",
    ],
    [<Kbd key="/">/</Kbd>, "검색"],
    [
      <KbdGroup key="b">
        <Kbd>{mod}</Kbd>
        <Kbd>B</Kbd>
      </KbdGroup>,
      "사이드바 접기/펴기",
    ],
    [<Kbd key="t">T</Kbd>, "테마 전환"],
    [<Kbd key="?">?</Kbd>, "이 도움말"],
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>키보드 단축키</DialogTitle>
          <DialogDescription>입력창에 커서가 있을 때는 단일 키 단축키가 동작하지 않습니다.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 text-sm sm:grid-cols-2">
          <ShortcutList title="일반" rows={rows} />
          <ShortcutList
            title="페이지 이동 (G 다음 키)"
            rows={NAV.map((n) => [
              <KbdGroup key={n.href}>
                <Kbd>G</Kbd>
                <Kbd>{n.key.toUpperCase()}</Kbd>
              </KbdGroup>,
              n.title,
            ])}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ShortcutList({ title, rows }: { title: string; rows: [React.ReactNode, string][] }) {
  return (
    <div>
      <p className="eyebrow mb-1.5">{title}</p>
      <dl className="space-y-1">
        {rows.map(([k, label]) => (
          <div key={label} className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{k}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
