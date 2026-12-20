import { Activity, House, Layers, ListFilter, Star, type LucideIcon } from "lucide-react";

export type NavItem = { href: string; label: string; title: string; icon: LucideIcon };

export const NAV: NavItem[] = [
  { href: "/", label: "홈", title: "마켓 대시보드", icon: House },
  { href: "/sectors", label: "섹터", title: "섹터 분석", icon: Layers },
  { href: "/picks", label: "추천", title: "추천 종목", icon: Star },
  { href: "/screener", label: "스크리너", title: "종목 스크리너", icon: ListFilter },
  { href: "/derivatives", label: "선물·옵션", title: "선물·옵션·외국인 수급", icon: Activity },
];

export function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

export function titleFor(pathname: string) {
  if (pathname.startsWith("/stock/")) return decodeURIComponent(pathname.split("/")[2] ?? "").toUpperCase();
  return NAV.find((n) => isActive(pathname, n.href))?.title ?? "StockDash";
}
