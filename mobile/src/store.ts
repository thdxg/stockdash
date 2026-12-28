// What the app keeps on the phone: the site address, the alerts token (Android Keystore) and
// which alerts were already shown. No market or account data.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { normalizeSiteUrl, type Seen } from "./logic";

const SITE = "site";
const SEEN = "alerts.seen";
const STATUS = "alerts.status";
const TOKEN = "alerts.token";

export const getSite = async () => normalizeSiteUrl(await AsyncStorage.getItem(SITE));
export const setSite = (site: string) => AsyncStorage.setItem(SITE, site);

export const getToken = () => SecureStore.getItemAsync(TOKEN);
export const setToken = (token: string | null) => (token ? SecureStore.setItemAsync(TOKEN, token) : SecureStore.deleteItemAsync(TOKEN));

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
