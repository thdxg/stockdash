import { requireNativeModule } from "expo";

/** modules/app-updater: what Expo has no API for. */
export const native = requireNativeModule<{
  silent: boolean;
  canInstall(): boolean;
  openInstallSettings(): void;
  isBatteryExempt(): boolean;
  requestBatteryExemption(): void;
  lastError(): string | null;
  install(uri: string): Promise<void>;
}>("AppUpdater");
