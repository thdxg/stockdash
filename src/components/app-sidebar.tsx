"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Keyboard, LineChart } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import { Kbd } from "@/components/ui/kbd";
import { useCommand } from "@/components/shell/command-provider";
import { NAV_GROUPS, isActive } from "@/lib/nav";

/** Desktop navigation. On mobile the bottom tab bar is used instead. */
export function AppSidebar() {
  const { openHelp } = useCommand();
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="h-12 justify-center border-b border-sidebar-border py-0">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild className="h-9">
              <Link href="/">
                <div className="flex aspect-square size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
                  <LineChart className="size-3.5" />
                </div>
                <div className="grid flex-1 text-left leading-tight">
                  <span className="text-sm font-semibold tracking-tight">StockDash</span>
                  <span className="text-[10px] text-muted-foreground">1인 운용 터미널 · 미국·한국</span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="gap-0 py-1">
        <Suspense fallback={<NavGroups pathname="" />}>
          <NavGroupsWithPath />
        </Suspense>
      </SidebarContent>
      <SidebarFooter className="gap-1 border-t border-sidebar-border">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="sm" tooltip="키보드 단축키 (?)" onClick={openHelp} className="text-muted-foreground">
              <Keyboard />
              <span>단축키</span>
              <Kbd className="ml-auto group-data-[collapsible=icon]:hidden">?</Kbd>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <p className="px-2 pb-1 text-[10px] leading-snug text-muted-foreground group-data-[collapsible=icon]:hidden">
          시세 지연 가능 · 투자 권유 아님 · 임계값은 가정값(검증 전)
        </p>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function NavGroupsWithPath() {
  return <NavGroups pathname={usePathname()} />;
}

function NavGroups({ pathname }: { pathname: string }) {
  return NAV_GROUPS.map((g) => (
    <SidebarGroup key={g.id} className="py-1">
      <SidebarGroupLabel className="h-6 text-[11px] tracking-wide">{g.label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu className="gap-0.5">
          {g.items.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton
                  asChild
                  size="sm"
                  isActive={active}
                  tooltip={`${item.title} (G ${item.key.toUpperCase()})`}
                  className="h-8 data-[active=true]:font-semibold"
                >
                  <Link href={item.href} aria-current={active ? "page" : undefined}>
                    <item.icon />
                    <span>{item.title}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  ));
}
