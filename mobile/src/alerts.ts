// Optional phone notifications from /api/alerts, checked in the background by Android's
// WorkManager. Never marks alerts sent, so the Claude app push is unaffected.
import * as BackgroundTask from "expo-background-task";
import { fetch } from "expo/fetch";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { diffAlerts, type FeedAlert, toNotifications } from "./logic";
import { getSeen, getSite, getToken, setSeen, setStatus } from "./store";

const TASK = "stockdash-alerts";
const CHANNEL = "alerts";
const EVERY_MINUTES = 30; // Android may run it later to save battery

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

TaskManager.defineTask(TASK, async () => ((await checkAlerts()) ? BackgroundTask.BackgroundTaskResult.Success : BackgroundTask.BackgroundTaskResult.Failed));

async function fetchActive(site: string, token: string): Promise<FeedAlert[]> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 75_000);
  try {
    const res = await fetch(`${site}/api/alerts?client=app`, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error", // the token must not follow a redirect to another host
      credentials: "omit",
      signal: abort.signal,
    });
    if (res.status === 401) throw new Error("알림 토큰이 맞지 않습니다");
    if (res.status === 503) throw new Error("서버에 ALERTS_TOKEN이 설정되지 않았습니다");
    if (!res.ok) throw new Error(`서버 오류 (${res.status})`);
    const data = (await res.json()) as { active?: FeedAlert[] };
    if (!Array.isArray(data.active)) throw new Error("알림 응답 형식이 다릅니다");
    return data.active;
  } finally {
    clearTimeout(timer);
  }
}

let running: Promise<boolean> | null = null;

/** Checks once and shows what is new. Returns false when the check failed. */
export function checkAlerts(): Promise<boolean> {
  running ??= run().finally(() => (running = null));
  return running;
}

async function run(): Promise<boolean> {
  const [site, token] = await Promise.all([getSite(), getToken().catch(() => null)]);
  if (!site || !token) return true;
  const at = new Date().toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  try {
    const active = await fetchActive(site, token);
    if ((await getSite()) !== site) return true; // the site changed while waiting
    const { fresh, seen } = diffAlerts(active, await getSeen());
    // Without permission nothing is shown, so nothing is recorded as seen.
    if (!(await Notifications.getPermissionsAsync()).granted) {
      await setStatus(`${at} 확인 · 휴대폰 설정에서 알림이 꺼져 있습니다`);
      return true;
    }
    for (const n of toNotifications(fresh)) {
      await Notifications.scheduleNotificationAsync({ content: { ...n, data: { path: "/alerts" } }, trigger: { channelId: CHANNEL } });
    }
    await setSeen(seen);
    await setStatus(`${at} 확인 · 현재 ${active.length}건`);
    return true;
  } catch (e) {
    await setStatus(`${at} 확인 실패: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}

/** Turns background checks on or off to match the saved token. Returns false if permission was refused. */
export async function applyAlerts(enabled: boolean): Promise<boolean> {
  if (!enabled) {
    if (await TaskManager.isTaskRegisteredAsync(TASK)) await BackgroundTask.unregisterTaskAsync(TASK);
    return true;
  }
  // The channel must exist before Android 13+ shows the permission dialog.
  await Notifications.setNotificationChannelAsync(CHANNEL, { name: "StockDash 알림", importance: Notifications.AndroidImportance.HIGH });
  const { granted } = await Notifications.requestPermissionsAsync();
  await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: EVERY_MINUTES });
  return granted;
}
