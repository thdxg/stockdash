import * as Notifications from "expo-notifications";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Settings } from "./Settings";
import { startSetup } from "./setup";
import { Site } from "./Site";
import { DEFAULT_SITE, getSite } from "./store";
import { startAutoUpdate } from "./update";

SplashScreen.preventAutoHideAsync();

export default function App() {
  const [site, setSite] = useState<string>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const response = Notifications.useLastNotificationResponse();
  const [handled, setHandled] = useState<string | null>(null);

  useEffect(() => {
    getSite()
      .catch(() => DEFAULT_SITE)
      .then((s) => {
        setSite(s);
        SplashScreen.hideAsync();
      });
    const stops = [startSetup(), startAutoUpdate()];
    return () => stops.forEach((stop) => stop());
  }, []);

  // A tapped notification opens its page, also when it started the app.
  const tapped = response?.notification.request;
  const open = tapped && tapped.identifier !== handled && typeof tapped.content.data?.path === "string" ? { id: tapped.identifier, path: tapped.content.data.path } : null;
  if (open && settingsOpen) setSettingsOpen(false);

  if (site === undefined) return null;
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Site key={site} site={site} open={open} onOpened={setHandled} onSettings={() => setSettingsOpen(true)} />
      {settingsOpen && (
        <Settings
          site={site}
          onSaved={(s) => {
            setSite(s);
            setSettingsOpen(false);
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </SafeAreaProvider>
  );
}
