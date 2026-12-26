import { useEffect, useState } from "react";
import { getTextDirection, loadPreferredLanguage, type AppLanguage } from "./preferences";

export interface StartupConfig {
  version: 1;
  onboardingCompleted: boolean;
  language: AppLanguage;
  textDirection: "ltr" | "rtl";
  storageMode: "local" | "drive";
  localStoragePath: string | null;
  driveSyncEnabled: boolean;
  readableDriveCopies: {
    books: boolean;
    notes: boolean;
    studyNotes: boolean;
  };
}

const CONFIG_KEY = "shihab:startup-config:v1";
const CHANGED_EVENT = "shihab:startup-config-changed";

export function defaultStartupConfig(): StartupConfig {
  const language = loadPreferredLanguage();
  return {
    version: 1,
    onboardingCompleted: false,
    language,
    textDirection: getTextDirection(language),
    storageMode: "local",
    localStoragePath: null,
    driveSyncEnabled: false,
    readableDriveCopies: { books: true, notes: true, studyNotes: true }
  };
}

export function loadStartupConfig(): StartupConfig {
  const fallback = defaultStartupConfig();
  try {
    const raw = globalThis.localStorage?.getItem(CONFIG_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StartupConfig> & { telemetryOptIn?: unknown; installId?: unknown; lastHeartbeatAt?: unknown };
    const { telemetryOptIn: _legacyTelemetryOptIn, installId: _legacyInstallId, lastHeartbeatAt: _legacyHeartbeatAt, ...value } = parsed;
    const language: AppLanguage = value.language === "ar" ? "ar" : "en";
    const scope = value.readableDriveCopies;
    return {
      ...fallback,
      ...value,
      version: 1,
      language,
      textDirection: getTextDirection(language),
      storageMode: value.storageMode === "drive" ? "drive" : "local",
      localStoragePath: typeof value.localStoragePath === "string" ? value.localStoragePath : null,
      driveSyncEnabled: value.driveSyncEnabled === true,
      readableDriveCopies: {
        books: scope?.books !== false,
        notes: scope?.notes !== false,
        studyNotes: scope?.studyNotes !== false
      }
    };
  } catch {
    return fallback;
  }
}

export function saveStartupConfig(next: StartupConfig): StartupConfig {
  const language = next.language === "ar" ? "ar" : "en";
  const safe: StartupConfig = {
    ...next,
    version: 1,
    language,
    textDirection: getTextDirection(language),
  };
  try {
    globalThis.localStorage?.setItem(CONFIG_KEY, JSON.stringify(safe));
  } catch (error) {
    console.error("Could not persist Shihab startup settings.", error);
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGED_EVENT));
  return safe;
}

export function updateStartupConfig(patch: Partial<StartupConfig>): StartupConfig {
  return saveStartupConfig({ ...loadStartupConfig(), ...patch });
}

export function useStartupConfig(): [StartupConfig, (patch: Partial<StartupConfig>) => StartupConfig] {
  const [config, setConfig] = useState<StartupConfig>(() => loadStartupConfig());
  useEffect(() => {
    const refresh = () => setConfig(loadStartupConfig());
    window.addEventListener(CHANGED_EVENT, refresh);
    return () => window.removeEventListener(CHANGED_EVENT, refresh);
  }, []);
  return [config, patch => {
    const next = updateStartupConfig(patch);
    setConfig(next);
    return next;
  }];
}
