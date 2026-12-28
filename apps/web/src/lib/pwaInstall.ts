export type PwaPlatform = "ios-safari" | "ios-other" | "android" | "desktop";
export type PwaGuideTab = "ios" | "android";

export interface PwaEnvSnapshot {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  standalone?: boolean;
  referrer: string;
  matchMedia?: (query: string) => { matches: boolean };
}

function getBrowserEnvSnapshot(): PwaEnvSnapshot {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      userAgent: "",
      platform: "",
      maxTouchPoints: 0,
      referrer: "",
    };
  }
  const nav = navigator as Navigator & { standalone?: boolean };
  return {
    userAgent: nav.userAgent ?? "",
    platform: nav.platform ?? "",
    maxTouchPoints: typeof nav.maxTouchPoints === "number" ? nav.maxTouchPoints : 0,
    standalone: nav.standalone,
    referrer: typeof document !== "undefined" ? (document.referrer ?? "") : "",
    matchMedia:
      typeof window.matchMedia === "function" ? window.matchMedia.bind(window) : undefined,
  };
}

/**
 * Returns true when Oryven is already running as an installed PWA
 * (iOS Safari standalone, Android TWA/standalone, or desktop installed window).
 */
export function isRunningAsInstalledPwa(env: PwaEnvSnapshot = getBrowserEnvSnapshot()): boolean {
  if (env.standalone === true) {
    return true;
  }
  if (env.referrer.startsWith("android-app://")) {
    return true;
  }
  if (env.matchMedia) {
    if (
      env.matchMedia("(display-mode: standalone)").matches ||
      env.matchMedia("(display-mode: fullscreen)").matches ||
      env.matchMedia("(display-mode: minimal-ui)").matches
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Auto-detects the current mobile/desktop browser platform to tailor
 * "Add to Home Screen" instructions.
 */
export function detectPwaPlatform(env: PwaEnvSnapshot = getBrowserEnvSnapshot()): PwaPlatform {
  const ua = env.userAgent;
  const isIosDevice =
    /iPhone|iPad|iPod/i.test(ua) ||
    (/Macintosh|MacIntel/i.test(env.platform || ua) && env.maxTouchPoints > 1);

  if (isIosDevice) {
    const isNonSafariIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua);
    return isNonSafariIosBrowser ? "ios-other" : "ios-safari";
  }

  if (/Android/i.test(ua)) {
    return "android";
  }

  return "desktop";
}

export function isMobilePwaPlatform(platform: PwaPlatform): boolean {
  return platform === "ios-safari" || platform === "ios-other" || platform === "android";
}

export function defaultPwaGuideTab(platform: PwaPlatform): PwaGuideTab {
  return platform === "ios-safari" || platform === "ios-other" ? "ios" : "android";
}
