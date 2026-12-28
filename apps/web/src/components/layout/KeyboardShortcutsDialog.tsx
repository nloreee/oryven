import { Dialog } from "@oryven/ui";
import { useI18n } from "../../i18n/I18nContext.tsx";

export interface KeyboardShortcutsDialogProps {
  open: boolean;
  onClose: () => void;
}

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="inline-flex min-w-6 items-center justify-center rounded-md border border-ink/[0.14] bg-canvas-subtle px-1.5 py-0.5 font-sans text-[11px] font-medium text-ink shadow-[inset_0_-1px_0_rgba(255,255,255,0.06)]">
      {children}
    </kbd>
  );
}

export function KeyboardShortcutsDialog({ open, onClose }: KeyboardShortcutsDialogProps) {
  const { t } = useI18n();

  const globalShortcuts = [
    { label: t("shortcuts.openSearch"), keys: ["⌘/Ctrl", "K"] },
    { label: t("shortcuts.openSearch"), keys: ["/"] },
    { label: t("shortcuts.openQuickAdd"), keys: ["A"] },
    { label: t("shortcuts.openHelp"), keys: ["?"] },
  ];

  const navigationShortcuts = [
    { label: t("shortcuts.goHome"), keys: ["G", "H"] },
    { label: t("shortcuts.goDiscover"), keys: ["G", "D"] },
    { label: t("shortcuts.goLibrary"), keys: ["G", "L"] },
    { label: t("shortcuts.goCollections"), keys: ["G", "C"] },
    { label: t("shortcuts.goCalendar"), keys: ["G", "K"] },
    { label: t("shortcuts.goSettings"), keys: ["G", "S"] },
  ];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("shortcuts.title")}
      description={t("shortcuts.subtitle")}
    >
      <div className="space-y-5">
        <section className="space-y-2">
          <h3 className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
            {t("shortcuts.sectionGlobal")}
          </h3>
          <ul className="divide-y divide-ink/[0.06] rounded-xl border border-ink/[0.08] bg-canvas-subtle">
            {globalShortcuts.map((item) => (
              <li
                key={`${item.label}-${item.keys.join("+")}`}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
              >
                <span className="text-ink-subtle">{item.label}</span>
                <span className="inline-flex shrink-0 items-center gap-1">
                  {item.keys.map((key, idx) => (
                    <span key={key} className="inline-flex items-center gap-1">
                      {idx > 0 && <span className="text-ink-muted">+</span>}
                      <Kbd>{key}</Kbd>
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-2">
          <h3 className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
            {t("shortcuts.sectionNavigation")}
          </h3>
          <ul className="divide-y divide-ink/[0.06] rounded-xl border border-ink/[0.08] bg-canvas-subtle">
            {navigationShortcuts.map((item) => (
              <li
                key={item.keys.join("-")}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
              >
                <span className="text-ink-subtle">{item.label}</span>
                <span className="inline-flex shrink-0 items-center gap-1">
                  {item.keys.map((key, idx) => (
                    <span key={key} className="inline-flex items-center gap-1">
                      {idx > 0 && <span className="text-ink-muted">→</span>}
                      <Kbd>{key}</Kbd>
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <p className="text-[11px] text-ink-muted">{t("shortcuts.hint")}</p>
      </div>
    </Dialog>
  );
}
