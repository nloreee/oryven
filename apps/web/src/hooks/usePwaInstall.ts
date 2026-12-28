import { useCallback, useEffect, useState } from "react";
import { detectPwaPlatform, isRunningAsInstalledPwa, type PwaPlatform } from "../lib/pwaInstall.ts";

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt: () => Promise<void>;
}

const DISMISS_BANNER_STORAGE_KEY = "oryven.pwa.installBannerDismissed";

let capturedDeferredPrompt: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<() => void>();

function notifyPromptListeners(): void {
  for (const listener of promptListeners) {
    listener();
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    capturedDeferredPrompt = event as BeforeInstallPromptEvent;
    notifyPromptListeners();
  });
  window.addEventListener("appinstalled", () => {
    capturedDeferredPrompt = null;
    notifyPromptListeners();
  });
}

function readBannerDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_BANNER_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function usePwaInstall() {
  const [isInstalled, setIsInstalled] = useState<boolean>(() => isRunningAsInstalledPwa());
  const [platform] = useState<PwaPlatform>(() => detectPwaPlatform());
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => capturedDeferredPrompt,
  );
  const [bannerDismissed, setBannerDismissed] = useState<boolean>(() => readBannerDismissed());

  useEffect(() => {
    const syncPrompt = () => {
      setDeferredPrompt(capturedDeferredPrompt);
      if (isRunningAsInstalledPwa()) {
        setIsInstalled(true);
      }
    };
    promptListeners.add(syncPrompt);

    const onAppInstalled = () => {
      capturedDeferredPrompt = null;
      setDeferredPrompt(null);
      setIsInstalled(true);
    };
    window.addEventListener("appinstalled", onAppInstalled);

    const mql = window.matchMedia?.("(display-mode: standalone)");
    const onDisplayModeChange = () => {
      if (isRunningAsInstalledPwa()) {
        setIsInstalled(true);
      }
    };
    mql?.addEventListener?.("change", onDisplayModeChange);

    return () => {
      promptListeners.delete(syncPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
      mql?.removeEventListener?.("change", onDisplayModeChange);
    };
  }, []);

  const triggerNativeInstall = useCallback(async (): Promise<
    "accepted" | "dismissed" | "unavailable"
  > => {
    const promptEvent = deferredPrompt ?? capturedDeferredPrompt;
    if (!promptEvent) {
      return "unavailable";
    }
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      capturedDeferredPrompt = null;
      setDeferredPrompt(null);
      if (choice.outcome === "accepted") {
        setIsInstalled(true);
      }
      return choice.outcome;
    } catch {
      return "unavailable";
    }
  }, [deferredPrompt]);

  const dismissBanner = useCallback(() => {
    setBannerDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_BANNER_STORAGE_KEY, "true");
    } catch {
      // ignore storage restrictions
    }
  }, []);

  return {
    isInstalled,
    platform,
    canNativeInstall: Boolean(deferredPrompt) && !isInstalled,
    triggerNativeInstall,
    bannerDismissed,
    dismissBanner,
  };
}
