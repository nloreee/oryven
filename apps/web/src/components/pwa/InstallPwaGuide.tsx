import { Badge, Button, Dialog, Tabs, useToast } from "@oryven/ui";
import { CheckCircle2, Download, MoreVertical, PlusSquare, Share, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { usePwaInstall } from "../../hooks/usePwaInstall.ts";
import { useI18n } from "../../i18n/I18nContext.tsx";
import { defaultPwaGuideTab, type PwaGuideTab } from "../../lib/pwaInstall.ts";

export interface InstallPwaGuideContentProps {
  onInstalled?: () => void;
}

export function InstallPwaGuideContent({ onInstalled }: InstallPwaGuideContentProps) {
  const { t } = useI18n();
  const { notify } = useToast();
  const { isInstalled, platform, canNativeInstall, triggerNativeInstall } = usePwaInstall();
  const [selectedTab, setSelectedTab] = useState<PwaGuideTab>(() => defaultPwaGuideTab(platform));
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    setSelectedTab(defaultPwaGuideTab(platform));
  }, [platform]);

  if (isInstalled) {
    return null;
  }

  const detectedLabel =
    platform === "ios-safari"
      ? t("pwaInstall.detectedBadgeIosSafari")
      : platform === "ios-other"
        ? t("pwaInstall.detectedBadgeIosOther")
        : platform === "android"
          ? t("pwaInstall.detectedBadgeAndroid")
          : t("pwaInstall.detectedBadgeDesktop");

  const handleNativeInstall = async () => {
    setInstalling(true);
    try {
      const outcome = await triggerNativeInstall();
      if (outcome === "accepted") {
        notify(t("pwaInstall.installedToast"), "success");
        onInstalled?.();
      }
    } finally {
      setInstalling(false);
    }
  };

  const iosSteps = [
    { icon: Share, text: t("pwaInstall.iosStep1") },
    { icon: PlusSquare, text: t("pwaInstall.iosStep2") },
    { icon: CheckCircle2, text: t("pwaInstall.iosStep3") },
  ];

  const androidSteps = [
    { icon: MoreVertical, text: t("pwaInstall.androidStep1") },
    { icon: PlusSquare, text: t("pwaInstall.androidStep2") },
    { icon: CheckCircle2, text: t("pwaInstall.androidStep3") },
  ];

  const activeSteps = selectedTab === "ios" ? iosSteps : androidSteps;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge variant="accent">
          <Smartphone className="h-3 w-3" />
          {detectedLabel}
        </Badge>

        <Tabs
          ariaLabel={t("pwaInstall.platformTabsAria")}
          value={selectedTab}
          onChange={setSelectedTab}
          items={[
            { value: "android", label: t("pwaInstall.tabAndroid") },
            { value: "ios", label: t("pwaInstall.tabIos") },
          ]}
        />
      </div>

      {canNativeInstall && selectedTab === "android" && (
        <div className="flex flex-col gap-2.5 rounded-xl border border-accent/35 bg-accent/10 p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-ink">{t("pwaInstall.nativeInstallHint")}</p>
          <Button
            type="button"
            size="sm"
            disabled={installing}
            onClick={() => void handleNativeInstall()}
            className="shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            {t("pwaInstall.nativeInstallBtn")}
          </Button>
        </div>
      )}

      {selectedTab === "ios" && platform === "ios-other" && (
        <p className="rounded-xl border border-state-amber/35 bg-state-amber/10 px-3.5 py-2.5 text-xs leading-relaxed text-ink">
          {t("pwaInstall.iosOtherBrowserHint")}
        </p>
      )}

      <ol className="space-y-2.5">
        {activeSteps.map((step, idx) => {
          const Icon = step.icon;
          return (
            <li
              key={step.text}
              className="flex items-start gap-3 rounded-xl border border-ink/[0.08] bg-canvas-subtle p-3"
            >
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-xs font-semibold text-accent-hover tabular-nums">
                {idx + 1}
              </span>
              <div className="flex min-w-0 flex-1 items-start justify-between gap-2.5 pt-0.5">
                <p className="text-xs leading-relaxed text-ink sm:text-sm">{step.text}</p>
                <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-ink-secondary" />
              </div>
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap gap-x-4 gap-y-1.5 border-t border-ink/[0.08] pt-3 text-[11px] text-ink-secondary">
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-state-emerald" />
          {t("pwaInstall.benefitFullscreen")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-state-emerald" />
          {t("pwaInstall.benefitQuickLaunch")}
        </span>
      </div>
    </div>
  );
}

export interface InstallPwaDialogProps {
  open: boolean;
  onClose: () => void;
}

export function InstallPwaDialog({ open, onClose }: InstallPwaDialogProps) {
  const { t } = useI18n();
  const { isInstalled } = usePwaInstall();

  if (isInstalled) {
    return null;
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("pwaInstall.title")}
      description={t("pwaInstall.subtitle")}
    >
      <InstallPwaGuideContent onInstalled={onClose} />
    </Dialog>
  );
}
