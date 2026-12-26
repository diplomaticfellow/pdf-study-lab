import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("new users are routed to onboarding and completing it shows the splash before the library", async () => {
  const startup = await read("src/StartupRouter.tsx");
  const config = await read("src/utils/startupConfig.ts");
  assert.match(config, /onboardingCompleted: false/);
  assert.match(startup, /loadStartupConfig\(\)\.onboardingCompleted \? "splash" : "onboarding"/);
  assert.match(startup, /if \(!isNativeDesktop\(\) \|\| !config\.onboardingCompleted\)/);
  assert.match(startup, /getNativeLibraryRoot\(\)[\s\S]*if \(!root\) setScreen\("onboarding"\)/);
  assert.match(startup, /if \(!startupStorageChecked\)[\s\S]*return <SplashScreen language=\{config\.language\}\/>/);
  assert.match(startup, /const completeOnboarding = \(next: StartupConfig\) => \{[\s\S]*setScreen\("splash"\);/);
  assert.match(startup, /screen === "splash" && <SplashScreen language=\{config\.language\}\/>/);
});

test("existing users can replay onboarding without deleting their library", async () => {
  const app = await read("src/App.tsx");
  const startup = await read("src/StartupRouter.tsx");
  assert.match(app, /setStartupConfig\(\{ onboardingCompleted: false \}\)/);
  assert.match(startup, /if \(!config\.onboardingCompleted && screen !== "onboarding"\) setScreen\("onboarding"\)/);
});

test("the splash screen displays the real Shihab logo", async () => {
  const startup = await read("src/StartupRouter.tsx");
  assert.match(startup, /<img src="\/favicon\/logo\.png" alt="" draggable=\{false\}\/>/);
  assert.doesNotMatch(startup, /<span className="startup-brand-mark"[^>]*>\s*ش\s*<\/span>/);
});
