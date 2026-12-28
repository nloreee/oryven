import { describe, expect, it } from "vitest";
import {
  defaultPwaGuideTab,
  detectPwaPlatform,
  isMobilePwaPlatform,
  isRunningAsInstalledPwa,
  type PwaEnvSnapshot,
} from "../pwaInstall.ts";

function makeEnv(overrides: Partial<PwaEnvSnapshot> = {}): PwaEnvSnapshot {
  return {
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0 Safari/537.36",
    platform: "Win32",
    maxTouchPoints: 0,
    standalone: undefined,
    referrer: "",
    matchMedia: () => ({ matches: false }),
    ...overrides,
  };
}

describe("pwaInstall platform & standalone detection", () => {
  it("detects installed PWA mode via display-mode, iOS standalone, or Android TWA referrer", () => {
    expect(isRunningAsInstalledPwa(makeEnv())).toBe(false);
    expect(isRunningAsInstalledPwa(makeEnv({ standalone: true }))).toBe(true);
    expect(isRunningAsInstalledPwa(makeEnv({ referrer: "android-app://com.android.chrome" }))).toBe(
      true,
    );
    expect(
      isRunningAsInstalledPwa(
        makeEnv({
          matchMedia: (q) => ({ matches: q === "(display-mode: standalone)" }),
        }),
      ),
    ).toBe(true);
    expect(
      isRunningAsInstalledPwa(
        makeEnv({
          matchMedia: (q) => ({ matches: q === "(display-mode: fullscreen)" }),
        }),
      ),
    ).toBe(true);
  });

  it("auto-detects iPhone Safari, iPadOS Safari, Chrome on iOS, Android, and Desktop", () => {
    expect(
      detectPwaPlatform(
        makeEnv({
          userAgent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
          platform: "iPhone",
          maxTouchPoints: 5,
        }),
      ),
    ).toBe("ios-safari");

    // iPadOS reports Macintosh in UA with maxTouchPoints > 1
    expect(
      detectPwaPlatform(
        makeEnv({
          userAgent:
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
          platform: "MacIntel",
          maxTouchPoints: 5,
        }),
      ),
    ).toBe("ios-safari");

    expect(
      detectPwaPlatform(
        makeEnv({
          userAgent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.0.0 Mobile/15E148 Safari/604.1",
          platform: "iPhone",
          maxTouchPoints: 5,
        }),
      ),
    ).toBe("ios-other");

    expect(
      detectPwaPlatform(
        makeEnv({
          userAgent:
            "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
          platform: "Linux armv8l",
          maxTouchPoints: 5,
        }),
      ),
    ).toBe("android");

    expect(detectPwaPlatform(makeEnv())).toBe("desktop");
  });

  it("maps detected platforms to default guide tab and mobile visibility", () => {
    expect(defaultPwaGuideTab("ios-safari")).toBe("ios");
    expect(defaultPwaGuideTab("ios-other")).toBe("ios");
    expect(defaultPwaGuideTab("android")).toBe("android");
    expect(defaultPwaGuideTab("desktop")).toBe("android");

    expect(isMobilePwaPlatform("ios-safari")).toBe(true);
    expect(isMobilePwaPlatform("ios-other")).toBe(true);
    expect(isMobilePwaPlatform("android")).toBe(true);
    expect(isMobilePwaPlatform("desktop")).toBe(false);
  });
});
