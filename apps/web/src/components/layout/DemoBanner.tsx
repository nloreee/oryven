import { ArrowUpRight, FlaskConical, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useAuth } from "../../contexts/AuthContext.tsx";
import { useI18n } from "../../i18n/I18nContext.tsx";

const SELF_HOST_DOCS_URL = "https://github.com/nloreee/oryven#quick-start";

/**
 * Discreet top bar shown only when the backend runs with DEMO_MODE=true.
 * Communicates periodic reset, lets visitors switch demo personas, and links to self-hosting docs.
 */
export function DemoBanner() {
  const { demoMode, user, loginDemo } = useAuth();
  const { t } = useI18n();
  const [switching, setSwitching] = useState(false);

  if (!demoMode) return null;

  const isMaya = user?.username.includes("_maya_") ?? false;
  const targetPersona = isMaya ? "alex" : "maya";
  const targetLabel = isMaya ? "Alex" : "Maya (Admin)";

  const handleSwitch = async () => {
    if (switching) return;
    setSwitching(true);
    try {
      await loginDemo(targetPersona);
    } finally {
      setSwitching(false);
    }
  };

  return (
    <div
      role="status"
      aria-label={t("demo.badge")}
      className="flex flex-wrap items-center justify-between gap-2 border-b border-accent/25 bg-accent/[0.08] px-4 py-1.5 text-xs text-ink lg:px-10"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-accent/35 bg-accent/15 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-accent-hover uppercase">
          <FlaskConical className="h-3 w-3" />
          {t("demo.badge")}
        </span>
        <span className="hidden truncate text-ink-secondary sm:inline">{t("demo.bannerText")}</span>
        <span className="truncate text-ink-secondary sm:hidden">{t("demo.bannerTextShort")}</span>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {user && (
          <button
            type="button"
            disabled={switching}
            onClick={() => void handleSwitch()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-ink/15 bg-surface/80 px-2 py-0.5 text-[11px] font-medium text-ink-secondary transition-colors hover:border-accent/40 hover:text-ink disabled:opacity-60"
          >
            <RefreshCw className={`h-3 w-3 ${switching ? "animate-spin" : ""}`} />
            <span>
              {switching ? t("demo.switching") : t("demo.switchPersona", { name: targetLabel })}
            </span>
          </button>
        )}
        <a
          href={SELF_HOST_DOCS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-0.5 text-[11px] font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
        >
          <span>{t("demo.selfHostCta")}</span>
          <ArrowUpRight className="h-3 w-3" />
        </a>
      </div>
    </div>
  );
}
