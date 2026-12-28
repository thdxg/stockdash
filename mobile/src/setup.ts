// First-run permissions, one question at a time: notifications, battery, app installs.
// Each is asked once; the app settings screen offers whatever is still missing.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Alert, AppState } from "react-native";
import { startAlerts } from "./alerts";
import { native } from "./native";

async function firstTime(what: string) {
  const key = `asked.${what}`;
  if (await AsyncStorage.getItem(key)) return false;
  await AsyncStorage.setItem(key, "1");
  return true;
}

async function askNext() {
  if (!native.isBatteryExempt() && (await firstTime("battery"))) return native.requestBatteryExemption();
  if (!native.canInstall() && (await firstTime("install"))) {
    Alert.alert("자동 업데이트를 켤까요?", "다음 화면에서 StockDash의 앱 설치 권한을 한 번만 켜면, 이후에는 확인 없이 자동으로 업데이트됩니다.", [
      { text: "나중에", style: "cancel" },
      { text: "켜기", onPress: () => native.openInstallSettings() },
    ]);
  }
}

/** Call once when the app opens. Returns a cleanup function. */
export function startSetup() {
  let ready = false;
  startAlerts()
    .catch(() => {})
    .then(() => {
      ready = true;
      return askNext();
    })
    .catch(() => {});
  // Android's own screens send the app to the back; the next question waits for its return.
  const sub = AppState.addEventListener("change", (s) => {
    if (ready && s === "active") askNext().catch(() => {});
  });
  return () => sub.remove();
}
