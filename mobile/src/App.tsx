import * as Notifications from "expo-notifications";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { checkAlerts } from "./alerts";
import { Settings } from "./Settings";
import { Site } from "./Site";
import { getSite } from "./store";
import { startAutoUpdate } from "./update";

SplashScreen.preventAutoHideAsync();

export default function App() {
  const [site, setSite] = useState<string | null>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const response = Notifications.useLastNotificationResponse();
  const [handled, setHandled] = useState<string | null>(null);

  useEffect(() => {
    getSite()
      .catch(() => null)
      .then((s) => {
        setSite(s);
        SplashScreen.hideAsync();
      });
    checkAlerts();
    return startAutoUpdate();
  }, []);

  // A tapped notification opens the alerts page, also when it started the app.
  const tapped = response?.notification.request;
  const open = tapped && tapped.identifier !== handled && tapped.content.data?.path === "/alerts" ? { id: tapped.identifier, path: "/alerts" } : null;
  if (open && settingsOpen) setSettingsOpen(false);

  if (site === undefined) return null;
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {site && <Site key={site} site={site} open={open} onOpened={setHandled} onSettings={() => setSettingsOpen(true)} />}
      {(!site || settingsOpen) && (
        <Settings
          site={site}
          onSaved={(s) => {
            setSite(s);
            setSettingsOpen(false);
          }}
          onClose={site ? () => setSettingsOpen(false) : undefined}
        />
      )}
    </SafeAreaProvider>
  );
}
