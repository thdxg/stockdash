import { useEffect, useState } from "react";
import { Alert, AppState, BackHandler, Pressable, ScrollView, StyleSheet, Text, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { applyAlerts, checkAlerts } from "./alerts";
import { normalizeSiteUrl } from "./logic";
import { getStatus, getToken, setSeen, setSite, setStatus, setToken } from "./store";
import { palette } from "./theme";
import { allowUpdates, canUpdate, currentVersion, updateError, updateNow } from "./update";

type Props = { site: string | null; onSaved: (site: string) => void; onClose?: () => void };

export function Settings({ site, onSaved, onClose }: Props) {
  const c = palette;
  const [address, setAddress] = useState(site ?? "");
  const [token, setTokenText] = useState("");
  const [hasToken, setHasToken] = useState(false);
  const [status, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [updates, setUpdates] = useState(canUpdate);
  const failed = updateError();

  useEffect(() => {
    getToken().then((t) => setHasToken(!!t), () => {});
    getStatus().then(setStatusText, () => {});
    // The permission is granted on an Android settings screen; look again on return.
    const sub = AppState.addEventListener("change", () => setUpdates(canUpdate()));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!onClose) return;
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
      const typed = token.trim();
      const moved = next !== site;
      if (moved) {
        await setToken(null); // a token belongs to one site
        await setSeen({});
        await setStatus("");
      }
      await setSite(next);
      if (typed) await setToken(typed);
      const on = !!typed || (hasToken && !moved);
      const granted = await applyAlerts(on);
      if (on && !granted) Alert.alert("알림이 꺼져 있습니다", "휴대폰 설정 → 앱 → StockDash → 알림에서 켜면 받을 수 있습니다.");
      if (on) checkAlerts();
      onSaved(next);
    } catch (e) {
      setError(`저장하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
      setBusy(false);
    }
  }

  async function turnOff() {
    try {
      await setToken(null);
      await applyAlerts(false);
      await setStatus("");
      setHasToken(false);
      setStatusText(null);
    } catch (e) {
      setError(`알림을 끄지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const input = [styles.input, { borderColor: c.line, color: c.text }];
  const help = [styles.help, { color: c.muted }];
  return (
    <SafeAreaView style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text style={[styles.title, { color: c.text }]}>StockDash 앱 설정</Text>

        <Text style={[styles.label, { color: c.text }]}>사이트 주소</Text>
        <TextInput accessibilityLabel="사이트 주소" style={input} value={address} onChangeText={setAddress} placeholder="https://내사이트.vercel.app" placeholderTextColor={c.muted} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
        <Text style={help}>배포된 StockDash 주소입니다.</Text>

        <Text style={[styles.label, { color: c.text }]}>알림 토큰 (선택)</Text>
        <TextInput accessibilityLabel="알림 토큰" style={input} value={token} onChangeText={setTokenText} placeholder={hasToken ? "저장됨 (바꿀 때만 입력)" : "ALERTS_TOKEN"} placeholderTextColor={c.muted} autoCapitalize="none" autoCorrect={false} secureTextEntry />
        <Text style={help}>
          서버의 ALERTS_TOKEN 값을 넣으면 약 30분마다 새 알림을 확인합니다. 배터리 절약 때문에 늦어질 수 있습니다. Claude 앱 푸시를 이미 받고 있다면 같은 알림이 두 번 오니 비워 두세요.
        </Text>
        {hasToken && !!status && <Text style={help}>마지막 확인: {status}</Text>}
        {hasToken && (
          <Pressable accessibilityRole="button" onPress={turnOff} style={styles.link}>
            <Text style={{ color: c.error }}>이 앱의 알림 끄기 (토큰 삭제)</Text>
          </Pressable>
        )}

        <Text style={[styles.label, { color: c.text }]}>자동 업데이트</Text>
        {updates ? (
          <Text style={help}>켜짐 · 현재 {currentVersion}. 앱을 쓰지 않을 때 새 버전을 자동으로 설치합니다.{failed ? ` (마지막 시도 실패: ${failed})` : ""}</Text>
        ) : (
          <>
            <Text style={help}>처음 한 번만 허용하면 됩니다. 다음 화면에서 StockDash의 앱 설치 권한을 켜고 돌아오세요.</Text>
            <Pressable accessibilityRole="button" onPress={allowUpdates} style={[styles.button, styles.allow, { borderColor: c.line }]}>
              <Text style={{ color: c.text, fontWeight: "600" }}>자동 업데이트 허용</Text>
            </Pressable>
          </>
        )}

        {!!error && <Text accessibilityRole="alert" style={{ color: c.error }}>{error}</Text>}
        <Pressable accessibilityRole="button" disabled={busy} onPress={save} style={[styles.button, { backgroundColor: c.text, opacity: busy ? 0.5 : 1 }]}>
          <Text style={[styles.buttonText, { color: c.bg }]}>저장</Text>
        </Pressable>
        {updates && (
          <Pressable accessibilityRole="button" onPress={updateNow} style={styles.button}>
            <Text style={{ color: c.text }}>지금 업데이트 확인</Text>
          </Pressable>
        )}
        {onClose && (
          <Pressable accessibilityRole="button" onPress={onClose} style={styles.button}>
            <Text style={{ color: c.text }}>닫기</Text>
          </Pressable>
        )}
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
