// Phone notifications from /api/alerts, checked in the background by Android's WorkManager
// with the login cookie of the WebView. Never marks alerts sent, so the Claude app push is unaffected.
import * as BackgroundTask from "expo-background-task";
import { fetch } from "expo/fetch";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { diffAlerts, type FeedAlert, toNotifications } from "./logic";
import { getLoggedIn, getSeen, getSite, setLoggedIn, setSeen, setStatus } from "./store";

const TASK = "stockdash-alerts";
const CHANNEL = "alerts";
const EVERY_MINUTES = 30; // Android may run it later to save battery

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

TaskManager.defineTask(TASK, async () => ((await checkAlerts()) ? BackgroundTask.BackgroundTaskResult.Success : BackgroundTask.BackgroundTaskResult.Failed));

/** Open alerts, or null when not logged in. */
async function fetchActive(site: string): Promise<FeedAlert[] | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 75_000);
  try {
    const res = await fetch(`${site}/api/alerts?client=app`, {
      redirect: "error",
      credentials: "include", // the WebView's cookies for this site
      signal: abort.signal,
    });
    if (res.status === 401) return null;
    if (!res.ok) throw new Error(`서버 오류 (${res.status})`);
    const data = (await res.json()) as { active?: FeedAlert[] };
    if (!Array.isArray(data.active)) throw new Error("알림 응답 형식이 다릅니다");
    return data.active;
  } finally {
    clearTimeout(timer);
  }
}

const show = (n: { title: string; body: string }, path: string) => Notifications.scheduleNotificationAsync({ content: { ...n, data: { path } }, trigger: { channelId: CHANNEL } });

let running: Promise<boolean> | null = null;

/** Checks once and shows what is new. Returns false when the check failed. */
export function checkAlerts(): Promise<boolean> {
  running ??= run().finally(() => (running = null));
  return running;
}

async function run(): Promise<boolean> {
  const site = await getSite();
  const at = new Date().toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  try {
    const active = await fetchActive(site);
    if ((await getSite()) !== site) return true; // the site changed while waiting
    if (!active) {
      await setStatus(`${at} · 로그인하면 알림을 확인합니다`);
      if (await getLoggedIn()) {
        await setLoggedIn(false);
        await show({ title: "StockDash 로그인이 만료됐습니다", body: "앱을 열어 다시 로그인하면 알림을 계속 받습니다." }, "/login");
      }
      return true;
    }
    await setLoggedIn(true);
    const { fresh, seen } = diffAlerts(active, await getSeen());
    // Without permission nothing is shown, so nothing is recorded as seen.
    if (!(await Notifications.getPermissionsAsync()).granted) {
      await setStatus(`${at} 확인 · 휴대폰 설정에서 알림이 꺼져 있습니다`);
      return true;
    }
    for (const n of toNotifications(fresh)) await show(n, "/alerts");
    await setSeen(seen);
    await setStatus(`${at} 확인 · 현재 ${active.length}건`);
    return true;
  } catch (e) {
    await setStatus(`${at} 확인 실패: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}

/** Always on. Returns false if the owner has turned notifications off on the phone. */
export async function startAlerts(): Promise<boolean> {
  // The channel must exist before Android 13+ shows the permission dialog.
  await Notifications.setNotificationChannelAsync(CHANNEL, { name: "StockDash 알림", importance: Notifications.AndroidImportance.HIGH });
  await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: EVERY_MINUTES });
  const { granted } = await Notifications.requestPermissionsAsync();
  if (granted) checkAlerts();
  return granted;
}
