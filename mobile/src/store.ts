// What the app keeps on the phone. No market or account data, and no secrets: the login is the
// site's own cookie, kept by the WebView.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { normalizeSiteUrl, type Seen } from "./logic";

export const DEFAULT_SITE = "https://stockdash-drab.vercel.app";

const SITE = "site";
const SEEN = "alerts.seen";
const STATUS = "alerts.status";
const LOGGED_IN = "alerts.loggedIn";

export const getSite = async () => normalizeSiteUrl(await AsyncStorage.getItem(SITE)) ?? DEFAULT_SITE;
export const setSite = (site: string) => AsyncStorage.setItem(SITE, site);

/** Whether the last alert check was logged in, to say once when the login has expired. */
export const getLoggedIn = async () => (await AsyncStorage.getItem(LOGGED_IN)) === "1";
export const setLoggedIn = (yes: boolean) => AsyncStorage.setItem(LOGGED_IN, yes ? "1" : "0");

export async function getSeen(): Promise<Seen> {
  try {
    return JSON.parse((await AsyncStorage.getItem(SEEN)) ?? "{}") as Seen;
  } catch {
    return {};
  }
}
export const setSeen = (seen: Seen) => AsyncStorage.setItem(SEEN, JSON.stringify(seen));

export const getStatus = () => AsyncStorage.getItem(STATUS);
export const setStatus = (text: string) => AsyncStorage.setItem(STATUS, text);
