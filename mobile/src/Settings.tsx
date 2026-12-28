import { useEffect, useState } from "react";
import { AppState, BackHandler, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Notifications from "expo-notifications";
import { checkAlerts } from "./alerts";
import { normalizeSiteUrl } from "./logic";
import { native } from "./native";
import { getStatus, setLoggedIn, setSeen, setSite, setStatus } from "./store";
import { palette } from "./theme";
import { currentVersion, updateNow } from "./update";

type Props = { site: string; onSaved: (site: string) => void; onClose: () => void };

export function Settings({ site, onSaved, onClose }: Props) {
  const c = palette;
  const [address, setAddress] = useState(site);
  const [status, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [updates, setUpdates] = useState(() => native.canInstall());
  const [battery, setBattery] = useState(() => native.isBatteryExempt());
  const [allowed, setAllowed] = useState(true);
  const failed = native.lastError();

  useEffect(() => {
    getStatus().then(setStatusText, () => {});
    const look = () => {
      setUpdates(native.canInstall());
      setBattery(native.isBatteryExempt());
      Notifications.getPermissionsAsync().then((p) => setAllowed(p.granted), () => {});
    };
    look();
    // Permissions are granted on Android's own screens; look again on return.
    const sub = AppState.addEventListener("change", look);
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  async function save() {
    const next = normalizeSiteUrl(address);
    if (!next) return setError("사이트 주소를 확인하세요. 예: https://내사이트.vercel.app");
    setBusy(true);
    setError("");
    try {
      if (next !== site) {
        await setSeen({});
        await setLoggedIn(false);
        await setStatus("");
      }
      await setSite(next);
      checkAlerts();
      onSaved(next);
    } catch (e) {
      setError(`저장하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
      setBusy(false);
    }
  }

  const input = [styles.input, { borderColor: c.line, color: c.text }];
  const help = [styles.help, { color: c.muted }];
  return (
    <SafeAreaView style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text style={[styles.title, { color: c.text }]}>StockDash 앱 설정</Text>

        <Text style={[styles.label, { color: c.text }]}>푸시 알림</Text>
        <Text style={help}>항상 켜짐 · 로그인되어 있으면 약 30분마다 새 알림을 확인합니다.{status ? `\n마지막 확인: ${status}` : ""}</Text>

        {!allowed && (
          <Pressable accessibilityRole="button" onPress={() => Linking.openSettings()} style={[styles.button, styles.allow, { borderColor: c.line }]}>
            <Text style={{ color: c.error, fontWeight: "600" }}>휴대폰 설정에서 알림 켜기</Text>
          </Pressable>
        )}
        {!battery && (
          <Pressable accessibilityRole="button" onPress={() => native.requestBatteryExemption()} style={[styles.button, styles.allow, { borderColor: c.line }]}>
            <Text style={{ color: c.text, fontWeight: "600" }}>절전 중에도 알림 받기</Text>
          </Pressable>
        )}

        <Text style={[styles.label, { color: c.text }]}>자동 업데이트</Text>
        {updates ? (
          <Text style={help}>켜짐 · 현재 {currentVersion}. 앱을 쓰지 않을 때 새 버전을 자동으로 설치합니다.{failed ? ` (마지막 시도 실패: ${failed})` : ""}</Text>
        ) : (
          <>
            <Text style={help}>처음 한 번만 허용하면 됩니다. 다음 화면에서 StockDash의 앱 설치 권한을 켜고 돌아오세요.</Text>
            <Pressable accessibilityRole="button" onPress={() => native.openInstallSettings()} style={[styles.button, styles.allow, { borderColor: c.line }]}>
              <Text style={{ color: c.text, fontWeight: "600" }}>자동 업데이트 허용</Text>
            </Pressable>
          </>
        )}

        <Text style={[styles.label, { color: c.text }]}>사이트 주소</Text>
        <TextInput accessibilityLabel="사이트 주소" style={input} value={address} onChangeText={setAddress} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
        <Text style={help}>주소가 바뀐 경우에만 고치세요.</Text>

        {!!error && <Text accessibilityRole="alert" style={{ color: c.error }}>{error}</Text>}
        <Pressable accessibilityRole="button" disabled={busy} onPress={save} style={[styles.button, { backgroundColor: c.text, opacity: busy ? 0.5 : 1 }]}>
          <Text style={[styles.buttonText, { color: c.bg }]}>저장</Text>
        </Pressable>
        {updates && (
          <Pressable accessibilityRole="button" onPress={updateNow} style={styles.button}>
            <Text style={{ color: c.text }}>지금 업데이트 확인</Text>
          </Pressable>
        )}
        <Pressable accessibilityRole="button" onPress={onClose} style={styles.button}>
          <Text style={{ color: c.text }}>닫기</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  body: { padding: 24 },
  title: { fontSize: 22, fontWeight: "700", marginBottom: 24 },
  label: { fontSize: 15, fontWeight: "600", marginBottom: 6 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, fontSize: 16 },
  help: { fontSize: 13, lineHeight: 19, marginTop: 6, marginBottom: 20 },
  link: { paddingVertical: 12, marginTop: -12, marginBottom: 8 },
  button: { marginTop: 12, paddingVertical: 14, borderRadius: 10, alignItems: "center" },
  allow: { marginTop: -8, marginBottom: 12, borderWidth: 1 },
  buttonText: { fontSize: 16, fontWeight: "700" },
});
