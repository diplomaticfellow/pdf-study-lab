import React, { useCallback, useEffect, useState } from "react";
import { Check, Cloud, FolderOpen, HardDrive, LoaderCircle } from "lucide-react";
import { WorkspaceApp } from "./App";
import { LanguageSwitcher } from "./components/LanguageSwitcher";
import {
  chooseNativeLibraryFolder,
  connectNativeGoogleDrive,
  getNativeDefaultLibraryPath,
  getNativeLibraryRoot,
  getNativeStorageSettings,
  isNativeDesktop,
  setNativeLibraryRoot,
} from "./utils/nativeLibrary";
import { getTextDirection, savePreferredLanguage, type AppLanguage } from "./utils/preferences";
import { loadStartupConfig, saveStartupConfig, useStartupConfig, type StartupConfig } from "./utils/startupConfig";

type StartupScreen = "onboarding" | "splash" | "workspace";

const copy = {
  en: {
    tagline: "A quiet place to read, annotate and connect ideas.",
    welcome: "A workspace for serious study.",
    intro: "Your library belongs to you. Start locally, then connect Google Drive only if you want your own backup and multi-device sync.",
    language: "Language",
    storage: "YOUR LIBRARY",
    local: "Local storage",
    localDesc: "Recommended. Your PDFs, annotations and notes stay in a folder on this computer. No account or sign-in is required.",
    folder: "Library folder",
    browse: "Choose folder",
    defaultPath: "Use default location",
    drive: "OPTIONAL · BACKUP & SYNC",
    driveDesc: "Connect your own Google Drive to back up your PDFs, annotations, notes and revision history (commits) across devices. This is not a Shihab account and is never required.",
    connect: "Connect Google Drive",
    connected: "Google Drive connected",
    driveReady: "Your Drive connection is ready. You can start sync from Settings after entering the workspace.",
    driveSkip: "Continue with local storage only",
    finish: "Enter Workspace",
    finishing: "Saving setup…",
    pathRequired: "Choose or enter a library folder before continuing.",
    driveError: "Google Drive could not be connected. You can retry or continue with local storage.",
    loading: "Preparing your workspace",
    loadingSub: "Restoring your library and study state",
    arabic: "شهاب",
    localOnly: "Local-first · No account required",
    optional: "Optional",
    driveNotConfigured: "Google Drive is not configured in this build. Local storage works normally.",
    resetInfo: "Your setup is saved on this device. You can change these choices later in Settings."
  },
  ar: {
    tagline: "مساحة هادئة للقراءة والتعليق وربط الأفكار.",
    welcome: "مساحة عمل للدراسة الجادة.",
    intro: "مكتبتك ملك لك. ابدأ بالتخزين المحلي، ثم اربط Google Drive فقط إن رغبت في النسخ الاحتياطي والمزامنة بين أجهزتك.",
    language: "اللغة",
    storage: "مكتبتك",
    local: "التخزين المحلي",
    localDesc: "الخيار الموصى به. تبقى ملفات PDF وتعليقاتك وملاحظاتك في مجلد على هذا الكمبيوتر. لا تحتاج إلى حساب أو تسجيل دخول.",
    folder: "مجلد المكتبة",
    browse: "اختيار مجلد",
    defaultPath: "استخدام الموقع الافتراضي",
    drive: "اختياري · النسخ الاحتياطي والمزامنة",
    driveDesc: "اربط Google Drive الخاص بك لنسخ ملفات PDF والتعليقات والملاحظات وسجل المراجعات (commits) احتياطيًا ومزامنتها بين أجهزتك. هذا ليس حسابًا في شهاب، ولا يلزم استخدامه مطلقًا.",
    connect: "ربط Google Drive",
    connected: "تم ربط Google Drive",
    driveReady: "اتصال Drive جاهز. يمكنك بدء المزامنة من الإعدادات بعد دخول مساحة العمل.",
    driveSkip: "المتابعة بالتخزين المحلي فقط",
    finish: "الدخول إلى مساحة العمل",
    finishing: "جارٍ حفظ الإعداد…",
    pathRequired: "اختر مجلد المكتبة أو أدخل مساره قبل المتابعة.",
    driveError: "تعذّر ربط Google Drive. يمكنك إعادة المحاولة أو المتابعة بالتخزين المحلي.",
    loading: "جارٍ تجهيز مساحة العمل",
    loadingSub: "استعادة المكتبة وحالة الدراسة",
    arabic: "شهاب",
    localOnly: "محلية أولًا · لا حاجة إلى حساب",
    optional: "اختياري",
    driveNotConfigured: "لم يتم إعداد Google Drive في هذا الإصدار. يعمل التخزين المحلي بصورة طبيعية.",
    resetInfo: "تُحفظ إعداداتك على هذا الجهاز، ويمكنك تغييرها لاحقًا من الإعدادات."
  }
} as const;

function BrandLockup({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? "startup-brand startup-brand-compact" : "startup-brand"} aria-label="Shihab">
      <span className="startup-brand-mark" aria-hidden="true">
        <img src="/favicon/logo.png" alt="" draggable={false}/>
      </span>
      <span className="startup-brand-copy">
        <strong>Shihab</strong>
        <small>شهاب</small>
      </span>
    </div>
  );
}

function Onboarding({
  config,
  onFinish
}: {
  config: StartupConfig;
  onFinish: (next: StartupConfig) => void;
}) {
  const [language, setLanguage] = useState<AppLanguage>(config.language);
  const [libraryPath, setLibraryPath] = useState(config.localStoragePath || "");
  const [pathBusy, setPathBusy] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveConnected, setDriveConnected] = useState(false);
  const [driveConfigured, setDriveConfigured] = useState(false);
  const [driveEnabled, setDriveEnabled] = useState(config.driveSyncEnabled);
  const [error, setError] = useState("");
  const [driveMessage, setDriveMessage] = useState("");
  const [finishing, setFinishing] = useState(false);
  const t = copy[language];
  const dir = getTextDirection(language);

  useEffect(() => {
    let cancelled = false;
    if (!isNativeDesktop()) return;
    Promise.all([
      getNativeLibraryRoot().catch(() => null),
      getNativeDefaultLibraryPath().catch(() => ""),
      getNativeStorageSettings().catch(() => null)
    ]).then(([root, fallback, storage]) => {
      if (cancelled) return;
      setLibraryPath(current => current || root || fallback);
      setDriveConnected(storage?.driveConnected ?? false);
      setDriveConfigured(storage?.driveConfigured ?? false);
      if (storage?.mode === "drive" && storage.driveConnected) setDriveEnabled(true);
    });
    return () => { cancelled = true; };
  }, []);

  const chooseFolder = async () => {
    setError("");
    try {
      setPathBusy(true);
      const selected = await chooseNativeLibraryFolder(t.browse);
      if (selected) setLibraryPath(selected);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPathBusy(false);
    }
  };

  const useDefaultFolder = async () => {
    if (!isNativeDesktop()) return;
    try {
      setLibraryPath(await getNativeDefaultLibraryPath());
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const connectDrive = async () => {
    if (!isNativeDesktop() || driveBusy || !driveConfigured) return;
    if (!libraryPath.trim()) {
      setError(t.pathRequired);
      return;
    }
    setDriveBusy(true);
    setError("");
    setDriveMessage("");
    try {
      await setNativeLibraryRoot(libraryPath.trim());
      const connected = await connectNativeGoogleDrive();
      setDriveConnected(connected.driveConnected);
      setDriveEnabled(true);
      setDriveMessage(t.driveReady);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t.driveError);
    } finally {
      setDriveBusy(false);
    }
  };

  const finish = async (localOnly = false) => {
    if (finishing) return;
    if (isNativeDesktop() && !libraryPath.trim()) {
      setError(t.pathRequired);
      return;
    }
    setFinishing(true);
    setError("");
    try {
      let path = libraryPath.trim() || null;
      if (isNativeDesktop() && path) path = await setNativeLibraryRoot(path);
      const next = saveStartupConfig({
        ...config,
        onboardingCompleted: true,
        language,
        textDirection: dir,
        storageMode: !localOnly && driveEnabled && driveConnected ? "drive" : "local",
        localStoragePath: path,
        driveSyncEnabled: !localOnly && driveEnabled && driveConnected
      });
      savePreferredLanguage(language);
      onFinish(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setFinishing(false);
    }
  };

  return (
    <main className="startup-gate onboarding-screen" dir={dir} lang={language}>
      <div className="startup-glow startup-glow-left"/>
      <div className="startup-glow startup-glow-right"/>
      <div className="onboarding-layout">
        <header className="onboarding-topbar">
          <BrandLockup/>
          <div className="onboarding-language">
            <span>{t.language}</span>
            <LanguageSwitcher language={language} onChange={next => {
              setLanguage(next);
              savePreferredLanguage(next);
            }}/>
          </div>
        </header>

        <section className="onboarding-heading">
          <span className="startup-eyebrow">{t.localOnly}</span>
          <h1>{t.welcome}</h1>
          <p>{t.intro}</p>
        </section>

        <section className="onboarding-card">
          <div className="startup-section-heading">
            <span className="startup-section-icon"><HardDrive size={17}/></span>
            <div>
              <span className="startup-eyebrow">{t.storage}</span>
              <h2>{t.local}</h2>
            </div>
            <span className="startup-recommended"><Check size={12}/>{language === "en" ? "Default" : "افتراضي"}</span>
          </div>
          <p className="startup-card-description">{t.localDesc}</p>
          <label className="startup-field-label" htmlFor="shihab-library-path">{t.folder}</label>
          <div className="startup-path-row">
            <input id="shihab-library-path" value={libraryPath} onChange={event => setLibraryPath(event.target.value)} placeholder={language === "en" ? "Choose a folder on this computer" : "اختر مجلدًا على هذا الكمبيوتر"} spellCheck={false}/>
            <button type="button" className="startup-secondary-button" onClick={() => void chooseFolder()} disabled={pathBusy}>
              {pathBusy ? <LoaderCircle size={15} className="startup-spin"/> : <FolderOpen size={15}/>}
              {t.browse}
            </button>
          </div>
          {isNativeDesktop() && <button type="button" className="startup-text-button" onClick={() => void useDefaultFolder()}>{t.defaultPath}</button>}
        </section>

        <section className="onboarding-card onboarding-drive-card">
          <div className="startup-section-heading">
            <span className="startup-section-icon"><Cloud size={17}/></span>
            <div>
              <span className="startup-eyebrow">{t.drive}</span>
              <h2>Google Drive</h2>
            </div>
            <span className="startup-optional">{t.optional}</span>
          </div>
          <p className="startup-card-description">{t.driveDesc}</p>
          {!driveConfigured && isNativeDesktop() ? (
            <p className="startup-inline-note">{t.driveNotConfigured}</p>
          ) : driveConnected ? (
            <div className="startup-drive-connected">
              <span><Check size={15}/>{t.connected}</span>
              <p>{driveMessage || t.driveReady}</p>
              <label className="startup-checkbox">
                <input type="checkbox" checked={driveEnabled} onChange={event => setDriveEnabled(event.target.checked)}/>
                <span>{language === "en" ? "Enable backup and sync after setup" : "تفعيل النسخ الاحتياطي والمزامنة بعد الإعداد"}</span>
              </label>
            </div>
          ) : (
            <button type="button" className="startup-secondary-button startup-drive-button" onClick={() => void connectDrive()} disabled={driveBusy || !isNativeDesktop() || !driveConfigured}>
              {driveBusy ? <LoaderCircle size={15} className="startup-spin"/> : <Cloud size={15}/>}
              {driveBusy ? (language === "en" ? "Connecting…" : "جارٍ الاتصال…") : t.connect}
            </button>
          )}
          <button
            type="button"
            className="startup-secondary-button startup-local-only-button"
            onClick={() => void finish(true)}
            disabled={finishing}
          >{t.driveSkip}</button>
        </section>

        {error && <p className="startup-error" role="alert">{error}</p>}
        <footer className="onboarding-footer">
          <p>{t.resetInfo}</p>
          <button type="button" className="primary-button startup-finish-button" onClick={() => void finish()} disabled={finishing}>
            {finishing ? <LoaderCircle size={16} className="startup-spin"/> : null}
            {finishing ? t.finishing : t.finish}
          </button>
        </footer>
      </div>
    </main>
  );
}

function SplashScreen({ language }: { language: AppLanguage }) {
  const t = copy[language];
  return (
    <div className="startup-splash" dir={getTextDirection(language)} lang={language} aria-label={t.loading}>
      <div className="startup-glow startup-glow-left"/>
      <div className="startup-glow startup-glow-right"/>
      <div className="startup-splash-content">
        <BrandLockup compact/>
        <div className="startup-progress-track"><span/></div>
        <p>{t.loading}</p>
        <small>{t.loadingSub}</small>
      </div>
    </div>
  );
}

export default function StartupRouter() {
  const [config, setConfig] = useStartupConfig();
  const [screen, setScreen] = useState<StartupScreen>(() => loadStartupConfig().onboardingCompleted ? "splash" : "onboarding");
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [minimumSplashElapsed, setMinimumSplashElapsed] = useState(false);
  const [startupStorageChecked, setStartupStorageChecked] = useState(!isNativeDesktop());
  const onWorkspaceReady = useCallback(() => setWorkspaceReady(true), []);

  useEffect(() => {
    if (!isNativeDesktop() || !config.onboardingCompleted) {
      setStartupStorageChecked(true);
      return;
    }
    let cancelled = false;
    setStartupStorageChecked(false);
    void getNativeLibraryRoot()
      .then(root => {
        if (cancelled) return;
        // A completed onboarding flag without a native library root is an
        // incomplete setup. Route through the full onboarding UI, not the
        // separate legacy local-folder-only setup panel in WorkspaceApp.
        if (!root) setScreen("onboarding");
        setStartupStorageChecked(true);
      })
      .catch(() => {
        if (cancelled) return;
        setScreen("onboarding");
        setStartupStorageChecked(true);
      });
    return () => { cancelled = true; };
  }, [config.onboardingCompleted]);

  useEffect(() => {
    if (!config.onboardingCompleted && screen !== "onboarding") setScreen("onboarding");
  }, [config.onboardingCompleted, screen]);

  useEffect(() => {
    const handlePreview = (event: Event) => {
      const detail = (event as CustomEvent<{ screen?: string }>).detail;
      if (detail?.screen === "onboarding") setScreen("onboarding");
      if (detail?.screen === "splash") {
        setWorkspaceReady(false);
        setMinimumSplashElapsed(false);
        setScreen("splash");
      }
    };
    window.addEventListener("shihab:preview-startup", handlePreview);
    return () => window.removeEventListener("shihab:preview-startup", handlePreview);
  }, []);

  useEffect(() => {
    if (screen !== "splash") return;
    setWorkspaceReady(false);
    setMinimumSplashElapsed(false);
    const minTimer = window.setTimeout(() => setMinimumSplashElapsed(true), 2050);
    const hardCapTimer = window.setTimeout(() => setScreen("workspace"), 2800);
    return () => {
      window.clearTimeout(minTimer);
      window.clearTimeout(hardCapTimer);
    };
  }, [screen]);

  useEffect(() => {
    if (screen === "splash" && minimumSplashElapsed && workspaceReady) {
      setScreen("workspace");
    }
  }, [minimumSplashElapsed, screen, workspaceReady]);

  const completeOnboarding = (next: StartupConfig) => {
    setConfig(next);
    setWorkspaceReady(false);
    setMinimumSplashElapsed(false);
    setScreen("splash");
  };

  if (screen === "onboarding") {
    return <Onboarding config={config} onFinish={completeOnboarding}/>;
  }

  // Do not mount the legacy workspace setup route while a persisted first-run
  // state is being checked against the native library root.
  if (!startupStorageChecked) {
    return <SplashScreen language={config.language}/>;
  }

  return (
    <div className="startup-app-host">
      {(screen === "workspace" || screen === "splash") && (
        <div className={screen === "splash" ? "startup-workspace startup-workspace-hidden" : "startup-workspace"}>
          <WorkspaceApp onReady={onWorkspaceReady}/>
        </div>
      )}
      {screen === "splash" && <SplashScreen language={config.language}/>}
    </div>
  );
}
