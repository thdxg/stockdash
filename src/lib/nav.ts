import {
  Activity,
  Bell,
  Flag,
  BookOpenText,
  Briefcase,
  ClipboardList,
  Flame,
  FlaskConical,
  House,
  Landmark,
  PieChart,
  PlugZap,
  Layers,
  ListFilter,
  Settings,
  Star,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  href: string;
  /** Short label (mobile tab bar, collapsed sidebar tooltip). */
  label: string;
  /** Page title shown in the header and the expanded sidebar. */
  title: string;
  icon: LucideIcon;
  /** Second key of the `g <key>` go-to shortcut. */
  key: string;
};

export type NavGroup = { id: "market" | "ops"; label: string; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  {
    id: "market",
    label: "시장",
    items: [
      { href: "/", label: "홈", title: "마켓 대시보드", icon: House, key: "h" },
      { href: "/sectors", label: "섹터", title: "섹터 분석", icon: Layers, key: "e" },
      { href: "/picks", label: "추천", title: "추천 종목", icon: Star, key: "r" },
      { href: "/strong", label: "강한종목", title: "강한종목발굴", icon: Flame, key: "t" },
      { href: "/screener", label: "스크리너", title: "종목 스크리너", icon: ListFilter, key: "s" },
      { href: "/derivatives", label: "선물·옵션", title: "선물·옵션·외국인 수급", icon: Activity, key: "d" },
    ],
  },
  {
    id: "ops",
    label: "운용",
    items: [
      { href: "/portfolio", label: "포트폴리오", title: "포트폴리오", icon: Briefcase, key: "p" },
      { href: "/exposure", label: "통합 노출", title: "통합 노출·집중도", icon: PieChart, key: "x" },
      { href: "/irp", label: "IRP", title: "IRP 배분", icon: Landmark, key: "i" },
      { href: "/plans", label: "매매계획", title: "매매계획", icon: ClipboardList, key: "l" },
      { href: "/journal", label: "매매일지", title: "매매일지", icon: BookOpenText, key: "j" },
      { href: "/broker", label: "키움 연동", title: "키움 연동", icon: PlugZap, key: "k" },
      { href: "/gate", label: "게이트", title: "전업 전환 게이트", icon: Flag, key: "g" },
      { href: "/alerts", label: "알림", title: "알림", icon: Bell, key: "a" },
      { href: "/validation", label: "사후 검증", title: "판정 사후 성과", icon: FlaskConical, key: "v" },
      { href: "/settings", label: "설정", title: "설정", icon: Settings, key: "," },
    ],
  },
];

/** Every nav item, in display order. */
export const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

/** Items pinned to the mobile tab bar (the rest live in the 더보기 sheet). */
export const MOBILE_PRIMARY = ["/", "/screener", "/derivatives", "/portfolio"];

export function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

export function titleFor(pathname: string) {
  if (pathname.startsWith("/stock/")) return decodeURIComponent(pathname.split("/")[2] ?? "").toUpperCase();
  return NAV.find((n) => isActive(pathname, n.href))?.title ?? "StockDash";
}
