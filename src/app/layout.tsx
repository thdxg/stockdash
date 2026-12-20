import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { BottomNav } from "@/components/bottom-nav";
import { Header } from "@/components/dashboard/header";
import { MarketSwitchSlot } from "@/components/market-switch-server";
import "./globals.css";

const geistSans = Geist({ variable: "--font-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "StockDash: 오늘의 시장 추세와 추천 종목",
  description: "시장 개요, 섹터 순환, 추세 기반 종목 추천을 한곳에서 확인하세요.",
  appleWebApp: { capable: true, title: "StockDash", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full">
        <ThemeProvider attribute="class" defaultTheme="light" disableTransitionOnChange>
          <TooltipProvider>
            <SidebarProvider>
              <AppSidebar />
              <SidebarInset className="min-w-0">
                <Header marketSwitch={<MarketSwitchSlot />} />
                <main className="mx-auto w-full max-w-[1400px] flex-1 px-3 pt-4 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-4 sm:pt-6 md:pb-6">
                  {children}
                </main>
                <footer className="mx-auto hidden w-full max-w-[1400px] px-4 pb-6 text-xs text-muted-foreground md:block">
                  데이터 출처: Yahoo Finance, 선물·수급은 네이버 증권 (지연될 수 있음). 점수는 기계적으로 산출한 추세 신호이며 투자 권유가
                  아닙니다. 투자 판단과 책임은 본인에게 있습니다.
                </footer>
              </SidebarInset>
            </SidebarProvider>
            <BottomNav />
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
