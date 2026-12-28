// The deployed site in a WebView, with the phone's back button, outside links in the browser,
// an offline screen, and a way into the app settings from the site's 설정 page.
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { checkAlerts } from "./alerts";
import { linkTarget } from "./logic";
import { palette } from "./theme";

type Props = { site: string; open: { id: string; path: string } | null; onOpened: (id: string) => void; onSettings: () => void };

export function Site({ site, open, onOpened, onSettings }: Props) {
  const c = palette;
  const web = useRef<WebView<object>>(null);
  const [first] = useState(() => site + (open?.path ?? ""));
  const [url, setUrl] = useState(first);
  const [canGoBack, setCanGoBack] = useState(false);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!canGoBack) return false; // leaves the app
      web.current?.goBack();
      return true;
    });
    return () => sub.remove();
  }, [canGoBack]);

  // Leaving the login page means the owner has just logged in: start on the alerts now.
  const atLogin = url.startsWith(`${site}/login`);
  const wasAtLogin = useRef(atLogin);
  useEffect(() => {
    if (wasAtLogin.current && !atLogin) checkAlerts();
    wasAtLogin.current = atLogin;
  }, [atLogin]);

  useEffect(() => {
    if (!open) return;
    web.current?.injectJavaScript(`location.pathname === ${JSON.stringify(open.path)} || location.assign(${JSON.stringify(site + open.path)}); true;`);
    onOpened(open.id);
  }, [open, onOpened, site]);

  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: c.bg }]}>
      <WebView<object>
        ref={web}
        source={{ uri: first }}
        style={{ backgroundColor: c.bg }}
        // Every address goes through the handler below; the default list would hand unknown schemes to other apps.
        originWhitelist={["*"]}
        onShouldStartLoadWithRequest={(r) => {
          const target = linkTarget(r.url, site);
          if (target === "browser") Linking.openURL(r.url).catch(() => {});
          return target === "app";
        }}
        setSupportMultipleWindows={false} // target=_blank links come to the handler above
        onNavigationStateChange={(n) => {
          setUrl(n.url);
          setCanGoBack(n.canGoBack);
        }}
        onRenderProcessGone={() => web.current?.reload()}
        setBuiltInZoomControls={false} // no pinch zoom of the page; charts handle their own touches
        allowFileAccess={false}
        geolocationEnabled={false}
        mixedContentMode="never"
        thirdPartyCookiesEnabled={false}
        startInLoadingState
        renderLoading={() => (
          <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: c.bg }]}>
            <ActivityIndicator color={c.text} />
          </View>
        )}
        renderError={(_domain, code) => (
          <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: c.bg }]}>
            <Text style={[styles.title, { color: c.text }]}>사이트에 연결할 수 없습니다</Text>
            <Text style={{ color: c.muted }}>인터넷 연결이나 사이트 주소를 확인하세요. (오류 {code})</Text>
            <Pressable accessibilityRole="button" onPress={() => web.current?.reload()} style={[styles.button, { backgroundColor: c.text }]}>
              <Text style={{ color: c.bg, fontWeight: "600" }}>다시 시도</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={onSettings} style={styles.button}>
              <Text style={{ color: c.text }}>앱 설정</Text>
            </Pressable>
          </View>
        )}
      />
      {url.split(/[?#]/)[0] === `${site}/settings` && (
        <Pressable accessibilityRole="button" onPress={onSettings} style={[styles.bar, { borderColor: c.line }]}>
          <Text style={{ color: c.text, fontWeight: "600" }}>앱 설정 (사이트 주소 · 휴대폰 알림)</Text>
        </Pressable>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
  title: { fontSize: 18, fontWeight: "700" },
  button: { paddingHorizontal: 20, paddingVertical: 12, borderRadius: 10 },
  bar: { padding: 14, alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth },
});
