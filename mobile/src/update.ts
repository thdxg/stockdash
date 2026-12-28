// Automatic app updates from this repository's public GitHub Releases
// (.github/workflows/android.yml publishes them). A new version is downloaded quietly and
// installed while the app is not on screen, because installing closes it.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { requireNativeModule } from "expo";
import * as Application from "expo-application";
import * as BackgroundTask from "expo-background-task";
import { fetch } from "expo/fetch";
import { File, Paths } from "expo-file-system";
import * as TaskManager from "expo-task-manager";
import { Alert, AppState } from "react-native";
import { isNewer } from "./logic";

/** modules/app-updater */
const native = requireNativeModule<{
  silent: boolean;
  canInstall(): boolean;
  openInstallSettings(): void;
  lastError(): string | null;
  install(uri: string): Promise<void>;
}>("AppUpdater");

const LATEST = "https://github.com/youngseonglee-create/stockdash/releases/latest/download";
const TASK = "stockdash-update";
const TRIED = "update.tried"; // "version|time" of the last install attempt
const CHECKED = "update.checked";
const HOUR = 3_600_000;

export const currentVersion = Application.nativeApplicationVersion ?? "0.0.0";
export const canUpdate = () => native.canInstall();
export const allowUpdates = () => native.openInstallSettings();
export const updateError = () => native.lastError();

/** Newest released version, or null when nothing is published yet. Throws without a connection. */
async function latestVersion(): Promise<string | null> {
  const res = await fetch(`${LATEST}/version.json`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`서버 오류 (${res.status})`);
  const { version } = (await res.json()) as { version?: string };
  return typeof version === "string" ? version : null;
}

let ready: { version: string; apk: File } | null = null;
let fetching: Promise<boolean> | null = null;

/** Downloads a newer release if there is one. Returns whether one is ready to install. */
function prepare(force: boolean): Promise<boolean> {
  fetching ??= download(force).finally(() => (fetching = null));
  return fetching;
}

async function download(force: boolean): Promise<boolean> {
  if (ready) return true;
  if (!native.canInstall()) return false;
  if (!force && Date.now() - Number(await AsyncStorage.getItem(CHECKED)) < 6 * HOUR) return false;
  const version = await latestVersion();
  await AsyncStorage.setItem(CHECKED, String(Date.now()));
  if (!version || !isNewer(version, currentVersion)) return false;
  // A version that did not install is tried again once a day, not on every check.
  const [tried, at] = ((await AsyncStorage.getItem(TRIED)) ?? "").split("|");
  if (!force && tried === version && Date.now() - Number(at) < 24 * HOUR) return false;
  ready = { version, apk: await File.downloadFileAsync(`${LATEST}/StockDash.apk`, new File(Paths.cache, "update.apk"), { idempotent: true }) };
  return true;
}

async function install() {
  if (!ready) return;
  const { version, apk } = ready;
  ready = null;
  await AsyncStorage.setItem(TRIED, `${version}|${Date.now()}`);
  await native.install(apk.uri); // copies the file; Android then replaces the app
  apk.delete();
}

const onScreen = () => AppState.currentState === "active";

/** Before Android 12 the system always asks, and it can only ask while the app is on screen. */
async function autoUpdate() {
  if ((await prepare(false)) && onScreen() !== native.silent) await install();
}

TaskManager.defineTask(TASK, async () => {
  try {
    await autoUpdate();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** Starts automatic updates; call once when the app opens. Returns a cleanup function. */
export function startAutoUpdate() {
  const run = () => autoUpdate().catch(() => {}); // no connection: the next check tries again
  BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 6 * 60 }).catch(() => {});
  run();
  const sub = AppState.addEventListener("change", run);
  return () => sub.remove();
}

/** 업데이트 확인 button: installs right away and always answers. */
export async function updateNow() {
  if (!native.canInstall()) return allowUpdates();
  try {
    if (await prepare(true)) await install();
    else Alert.alert("최신 버전입니다", `현재 버전 ${currentVersion}`);
  } catch (e) {
    Alert.alert("업데이트하지 못했습니다", e instanceof Error ? e.message : String(e));
  }
}
