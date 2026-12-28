import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { BottomNav } from "@/components/bottom-nav";
import { Header } from "@/components/dashboard/header";
import { MarketSwitchSlot } from "@/components/market-switch-server";
import { CommandProvider } from "@/components/shell/command-provider";
import { SiteFooter } from "@/components/shell/site-footer";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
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
    { media: "(prefers-color-scheme: light)", color: "#f8f9fa" },
    { media: "(prefers-color-scheme: dark)", color: "#111318" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full">
        {/* Before the first paint: Android WebViews say "; wv)" in their user agent (globals.css, --safe-*). */}
        <script dangerouslySetInnerHTML={{ __html: 'if(/; wv\\)/.test(navigator.userAgent))document.documentElement.setAttribute("data-webview","")' }} />
        <a
          href="#main"
          className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:ring-2 focus:ring-ring"
        >
          본문으로 건너뛰기
        </a>
        <ThemeProvider attribute="class" defaultTheme="light" disableTransitionOnChange>
          <TooltipProvider delayDuration={300}>
            <CommandProvider>
              <SidebarProvider>
                <AppSidebar />
                <SidebarInset className="min-w-0">
                  <Header marketSwitch={<MarketSwitchSlot />} />
                  <main id="main" className="mx-auto w-full max-w-[1600px] flex-1 px-3 pt-3 pb-6 sm:px-4 sm:pt-4">
                    {children}
                  </main>
                  <SiteFooter />
                </SidebarInset>
              </SidebarProvider>
              <BottomNav />
            </CommandProvider>
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
