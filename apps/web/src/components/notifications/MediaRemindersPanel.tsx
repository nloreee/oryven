import type { MediaReminderDto } from "@oryven/shared";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ContextMenu,
  cn,
  DateTimePicker,
  EmptyState,
  Input,
  Select,
  Skeleton,
  Tabs,
  useToast,
} from "@oryven/ui";
import {
  Archive,
  Bell,
  BellOff,
  CalendarClock,
  Clock,
  ExternalLink,
  Film,
  Layers,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  Tv,
  X,
} from "lucide-react";
import { AnimatePresence, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { invalidateActiveReminders } from "../../hooks/useActiveReminders.ts";
import { useI18n } from "../../i18n/I18nContext.tsx";
import { mediaDetailPath } from "../../lib/media.ts";
import { CreateReminderModal } from "./CreateReminderModal.tsx";

type ReminderBucket = "upcoming" | "needs_scheduling" | "history";
type MediaTypeFilter = "all" | "tv_show" | "movie";
type ReminderSort = "next_release" | "title" | "recent";

interface BucketCounts {
  upcoming: number;
  needsScheduling: number;
  history: number;
}

function diffCalendarDays(isoDate: string): number {
  const [y, mth, d] = isoDate.split("-").map(Number);
  if (!y || !mth || !d) return Number.POSITIVE_INFINITY;
  const target = new Date(y, mth - 1, d);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
}

function formatShortReleaseDate(isoDate: string, locale: string): string {
  const [y, mth, d] = isoDate.split("-").map(Number);
  if (!y || !mth || !d) return isoDate;
  const date = new Date(y, mth - 1, d);
  const currentYear = new Date().getFullYear();
  return date.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    ...(y !== currentYear ? { year: "numeric" } : {}),
  });
}

function getEffectiveReleaseDate(rem: MediaReminderDto): string | null {
  if (rem.nextRelease?.date) return rem.nextRelease.date;
  if (rem.remindAt) return rem.remindAt.slice(0, 10);
  return null;
}

export function MediaRemindersPanel() {
  const { notify } = useToast();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const reducedMotion = useReducedMotion();

  const [bucket, setBucket] = useState<ReminderBucket>("upcoming");
  const [reminders, setReminders] = useState<MediaReminderDto[]>([]);
  const [counts, setCounts] = useState<BucketCounts>({
    upcoming: 0,
    needsScheduling: 0,
    history: 0,
  });
  const [loading, setLoading] = useState(true);
  const [scheduleInputs, setScheduleInputs] = useState<Record<string, string>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [mediaFilter, setMediaFilter] = useState<MediaTypeFilter>("all");
  const [sortBy, setSortBy] = useState<ReminderSort>("next_release");
  const [editingReminder, setEditingReminder] = useState<MediaReminderDto | null>(null);

  const loadReminders = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/reminders?bucket=${bucket}`, {
        credentials: "include",
      });
      if (res.ok) {
        const data = (await res.json()) as {
          items?: MediaReminderDto[];
          counts?: BucketCounts;
        };
        const items = data.items ?? [];
        setReminders(items);
        if (data.counts) {
          setCounts(data.counts);
        } else {
          setCounts((prev) => ({
            ...prev,
            ...(bucket === "upcoming"
              ? { upcoming: items.length }
              : bucket === "needs_scheduling"
                ? { needsScheduling: items.length }
                : { history: items.length }),
          }));
        }
      }
    } finally {
      setLoading(false);
    }
  }, [bucket]);

  useEffect(() => {
    void loadReminders();
  }, [loadReminders]);

  const handleSchedule = async (reminderId: string) => {
    const raw = scheduleInputs[reminderId];
    if (!raw) return;
    const iso = new Date(raw).toISOString();
    const res = await fetch(`/api/v1/reminders/${encodeURIComponent(reminderId)}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ remindAt: iso, status: "upcoming" }),
    });
    if (res.ok) {
      notify(t("reminders.scheduledToast"), "success");
      invalidateActiveReminders();
      await loadReminders();
    } else {
      notify(t("reminders.scheduleFailed"), "error");
    }
  };

  const handleDismiss = async (reminderId: string) => {
    const res = await fetch(`/api/v1/reminders/${encodeURIComponent(reminderId)}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "dismissed" }),
    });
    if (res.ok) {
      notify(t("reminders.dismissedToast"), "info");
      setReminders((prev) => prev.filter((item) => item.id !== reminderId));
      setCounts((prev) => ({
        ...prev,
        upcoming: Math.max(0, prev.upcoming - 1),
        history: prev.history + 1,
      }));
      invalidateActiveReminders();
    }
  };

  const handleRestore = async (reminderId: string) => {
    const res = await fetch(`/api/v1/reminders/${encodeURIComponent(reminderId)}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "upcoming" }),
    });
    if (res.ok) {
      notify(t("reminders.restoredToast"), "success");
      setReminders((prev) => prev.filter((item) => item.id !== reminderId));
      setCounts((prev) => ({
        ...prev,
        upcoming: prev.upcoming + 1,
        history: Math.max(0, prev.history - 1),
      }));
      invalidateActiveReminders();
    } else if (res.status === 409) {
      notify(t("reminders.restoreConflictToast"), "error");
    }
  };

  const handleDelete = async (reminderId: string) => {
    const res = await fetch(`/api/v1/reminders/${encodeURIComponent(reminderId)}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (res.ok) {
      notify(t("reminders.deletedToast"), "info");
      setReminders((prev) => prev.filter((item) => item.id !== reminderId));
      setCounts((prev) => ({
        ...prev,
        ...(bucket === "upcoming"
          ? { upcoming: Math.max(0, prev.upcoming - 1) }
          : bucket === "needs_scheduling"
            ? { needsScheduling: Math.max(0, prev.needsScheduling - 1) }
            : { history: Math.max(0, prev.history - 1) }),
      }));
      invalidateActiveReminders();
    }
  };

  const hasBothMediaTypes = useMemo(() => {
    let hasTv = false;
    let hasMovie = false;
    for (const rem of reminders) {
      if (rem.mediaItem.mediaType === "tv_show") hasTv = true;
      else hasMovie = true;
      if (hasTv && hasMovie) return true;
    }
    return false;
  }, [reminders]);

  useEffect(() => {
    if (!hasBothMediaTypes && mediaFilter !== "all") {
      setMediaFilter("all");
    }
  }, [hasBothMediaTypes, mediaFilter]);

  const filteredReminders = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    const matched = reminders.filter((rem) => {
      if (mediaFilter !== "all" && rem.mediaItem.mediaType !== mediaFilter) {
        return false;
      }
      if (!needle) return true;
      const inTitle = rem.mediaItem.title.toLowerCase().includes(needle);
      const inNote = rem.note?.toLowerCase().includes(needle) ?? false;
      const inEp = rem.episode?.name?.toLowerCase().includes(needle) ?? false;
      return inTitle || inNote || inEp;
    });

    if (bucket !== "upcoming") {
      return matched;
    }

    return [...matched].sort((a, b) => {
      if (sortBy === "title") {
        return a.mediaItem.title.localeCompare(b.mediaItem.title, locale);
      }
      if (sortBy === "recent") {
        return b.createdAt.localeCompare(a.createdAt);
      }
      // next_release: known upcoming dates first (soonest -> latest), then A-Z
      const dateA = getEffectiveReleaseDate(a);
      const dateB = getEffectiveReleaseDate(b);
      if (dateA && dateB) {
        const cmp = dateA.localeCompare(dateB);
        return cmp !== 0 ? cmp : a.mediaItem.title.localeCompare(b.mediaItem.title, locale);
      }
      if (dateA) return -1;
      if (dateB) return 1;
      return a.mediaItem.title.localeCompare(b.mediaItem.title, locale);
    });
  }, [reminders, searchQuery, mediaFilter, bucket, sortBy, locale]);

  const { scheduledGroup, monitoringGroup, showGroupedSections } = useMemo(() => {
    if (bucket !== "upcoming" || sortBy !== "next_release") {
      return {
        scheduledGroup: filteredReminders,
        monitoringGroup: [] as MediaReminderDto[],
        showGroupedSections: false,
      };
    }
    const scheduled: MediaReminderDto[] = [];
    const monitoring: MediaReminderDto[] = [];
    for (const rem of filteredReminders) {
      if (getEffectiveReleaseDate(rem)) scheduled.push(rem);
      else monitoring.push(rem);
    }
    return {
      scheduledGroup: scheduled,
      monitoringGroup: monitoring,
      showGroupedSections: scheduled.length > 0 && monitoring.length > 0,
    };
  }, [bucket, sortBy, filteredReminders]);

  const hasActiveFilters = searchQuery.trim().length > 0 || mediaFilter !== "all";

  const tabItems = useMemo(
    () => [
      {
        value: "upcoming" as const,
        label: t("reminders.tabUpcoming"),
        count: counts.upcoming > 0 ? counts.upcoming : undefined,
      },
      ...(counts.needsScheduling > 0 || bucket === "needs_scheduling"
        ? [
            {
              value: "needs_scheduling" as const,
              label: t("reminders.tabNeedsScheduling"),
              count: counts.needsScheduling > 0 ? counts.needsScheduling : undefined,
            },
          ]
        : []),
      {
        value: "history" as const,
        label: t("reminders.tabHistory"),
        count: counts.history > 0 ? counts.history : undefined,
      },
    ],
    [t, counts, bucket],
  );

  const formatOffsetLabel = (offsetDays: number) =>
    offsetDays === -1
      ? t("reminders.offsetDayBefore")
      : offsetDays === -3
        ? t("reminders.offsetThreeDaysBefore")
        : offsetDays === -7
          ? t("reminders.offsetWeekBefore")
          : offsetDays === 1
            ? t("reminders.offsetDayAfter")
            : t("reminders.offsetOnRelease");

  const formatScopeLabel = (rem: MediaReminderDto): string => {
    if (rem.scope === "episode" && rem.episode) {
      return `S${String(rem.episode.seasonNumber).padStart(2, "0")}E${String(rem.episode.episodeNumber).padStart(2, "0")}`;
    }
    if (rem.scope === "season" && rem.seasonNumber !== null) {
      return t("reminders.scopeSeasonLabel", { season: rem.seasonNumber });
    }
    if (rem.mediaItem.mediaType === "tv_show") {
      return t("reminders.scopeWholeSeriesBadge");
    }
    return t("common.movie");
  };

  const renderReminderCard = (rem: MediaReminderDto) => {
    const isTv = rem.mediaItem.mediaType === "tv_show";
    const detailHref = mediaDetailPath(rem.mediaItemId, isTv ? "tv_show" : "movie");
    const nextRel = rem.nextRelease ?? null;
    const daysUntil = nextRel ? diffCalendarDays(nextRel.date) : null;
    const isImminent = rem.status === "upcoming" && daysUntil !== null && daysUntil <= 7;
    const isMultiEpisodeDrop = (nextRel?.episodeCount ?? 0) > 1;

    let releaseCountdownLabel: string | null = null;
    if (nextRel && daysUntil !== null) {
      const shortDate = formatShortReleaseDate(nextRel.date, locale);
      if (daysUntil <= 0) {
        releaseCountdownLabel = `${t("reminders.releasingToday")} · ${shortDate}`;
      } else if (daysUntil === 1) {
        releaseCountdownLabel = `${t("reminders.releasingTomorrow")} · ${shortDate}`;
      } else if (daysUntil <= 7) {
        releaseCountdownLabel = `${t("reminders.releasingInDays", { days: daysUntil })} · ${shortDate}`;
      } else {
        releaseCountdownLabel = shortDate;
      }
    }

    const triggerSummary = t("reminders.triggerSummary", {
      offset: formatOffsetLabel(rem.offsetDays),
      time: rem.notifyTime ?? "09:00",
    });

    const contextItems = [
      {
        id: "open",
        label: t("common.openDetails"),
        icon: <ExternalLink className="h-3.5 w-3.5" />,
        onSelect: () => navigate(detailHref),
      },
      ...(rem.status === "upcoming"
        ? [
            {
              id: "edit",
              label: t("reminders.editReminderMenu"),
              icon: <Pencil className="h-3.5 w-3.5" />,
              onSelect: () => setEditingReminder(rem),
            },
            {
              id: "dismiss",
              label: t("reminders.dismissBtn"),
              icon: <Archive className="h-3.5 w-3.5" />,
              onSelect: () => void handleDismiss(rem.id),
            },
          ]
        : []),
      ...(rem.status === "dismissed"
        ? [
            {
              id: "restore",
              label: t("reminders.restoreBtn"),
              icon: <RotateCcw className="h-3.5 w-3.5" />,
              onSelect: () => void handleRestore(rem.id),
            },
          ]
        : []),
      {
        id: "delete",
        label: t("reminders.removeShortBtn"),
        icon: <Trash2 className="h-3.5 w-3.5 text-state-crimson-soft" />,
        separatorBefore: true,
        onSelect: () => void handleDelete(rem.id),
      },
    ];

    return (
      <ContextMenu
        key={rem.id}
        title={rem.mediaItem.title}
        cancelLabel={t("common.cancel")}
        items={contextItems}
      >
        <m.article
          layout={!reducedMotion}
          initial={reducedMotion ? false : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
          transition={reducedMotion ? { duration: 0.01 } : { duration: 0.16, ease: "easeOut" }}
          className={cn(
            "group relative flex items-start gap-3 rounded-xl border p-3 transition-[border-color,background-color] duration-150",
            isImminent
              ? "border-accent/30 bg-accent/[0.04] hover:border-accent/50 hover:bg-accent/[0.07]"
              : "border-ink/[0.08] bg-canvas-subtle hover:border-ink/[0.18] hover:bg-surface-elevated/70",
          )}
        >
          {/* Poster thumbnail */}
          <Link
            to={detailHref}
            aria-label={rem.mediaItem.title}
            className="relative h-16 w-11 shrink-0 overflow-hidden rounded-lg bg-surface-elevated ring-1 ring-inset ring-ink/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {rem.mediaItem.posterUrl ? (
              <img
                src={rem.mediaItem.posterUrl}
                alt={rem.mediaItem.title}
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-ink-muted">
                {isTv ? <Tv className="h-4 w-4" /> : <Film className="h-4 w-4" />}
              </div>
            )}
          </Link>

          {/* Content */}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <Link
                  to={detailHref}
                  className="block truncate text-sm font-semibold leading-snug text-ink transition-colors hover:text-accent-hover focus-visible:outline-none focus-visible:text-accent-hover"
                >
                  {rem.mediaItem.title}
                </Link>
              </div>

              {/* Actions */}
              {rem.status !== "needs_scheduling" && (
                <div className="flex shrink-0 items-center gap-0.5">
                  {rem.status === "upcoming" && (
                    <>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("reminders.editAria", { title: rem.mediaItem.title })}
                        title={t("reminders.editReminderMenu")}
                        onClick={() => setEditingReminder(rem)}
                        className="text-ink-muted hover:text-ink"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("reminders.dismissAria", { title: rem.mediaItem.title })}
                        title={t("reminders.dismissBtn")}
                        onClick={() => void handleDismiss(rem.id)}
                        className="text-ink-muted hover:text-ink"
                      >
                        <Archive className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  )}
                  {rem.status === "dismissed" && (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("reminders.restoreAria", { title: rem.mediaItem.title })}
                      title={t("reminders.restoreBtn")}
                      onClick={() => void handleRestore(rem.id)}
                      className="text-ink-muted hover:text-accent-hover"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("reminders.deleteAria", { title: rem.mediaItem.title })}
                    title={t("reminders.removeShortBtn")}
                    onClick={() => void handleDelete(rem.id)}
                    className="text-ink-muted hover:bg-state-crimson/12 hover:text-state-crimson-soft"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </div>

            {/* Primary status / next release row */}
            {rem.status === "upcoming" && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                {releaseCountdownLabel ? (
                  <>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 font-medium",
                        isImminent ? "text-accent-hover" : "text-ink-subtle",
                      )}
                    >
                      <CalendarClock className="h-3 w-3 shrink-0" />
                      {releaseCountdownLabel}
                    </span>
                    {nextRel?.episodeCode && (
                      <Badge variant={isImminent ? "accent" : "neutral"}>
                        {nextRel.episodeCode}
                      </Badge>
                    )}
                    {isMultiEpisodeDrop && nextRel && (
                      <Badge
                        variant="accent"
                        title={t("reminders.singleNotificationHint")}
                        className="gap-1"
                      >
                        <Layers className="h-2.5 w-2.5" />
                        {t("reminders.episodeCountBadge", { count: nextRel.episodeCount })}
                      </Badge>
                    )}
                  </>
                ) : rem.remindAt ? (
                  <span className="inline-flex items-center gap-1 font-medium text-ink-subtle">
                    <CalendarClock className="h-3 w-3 shrink-0 text-accent" />
                    {new Date(rem.remindAt).toLocaleString(locale, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </span>
                ) : (
                  <span className="text-[11px] text-ink-muted">
                    {t("reminders.awaitingRelease")}
                  </span>
                )}
              </div>
            )}

            {rem.status === "sent" || rem.status === "dismissed" ? (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                <Badge variant={rem.status === "sent" ? "success" : "neutral"}>
                  {rem.status === "sent"
                    ? t("reminders.statusSent")
                    : t("reminders.statusDismissed")}
                </Badge>
                {rem.sentAt && (
                  <span className="text-ink-muted">
                    {t("reminders.sentAtLabel", {
                      date: new Date(rem.sentAt).toLocaleString(locale, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }),
                    })}
                  </span>
                )}
              </div>
            ) : null}

            {/* Quiet metadata line: scope + schedule + optional channel */}
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-ink-muted tabular-nums">
              <span className="inline-flex items-center gap-1">
                {isTv ? <Tv className="h-3 w-3 shrink-0" /> : <Film className="h-3 w-3 shrink-0" />}
                {formatScopeLabel(rem)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3 shrink-0" />
                {triggerSummary}
              </span>
              {rem.channelName && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{rem.channelName}</span>
                </>
              )}
            </div>

            {rem.note && (
              <p className="truncate text-[11px] italic text-ink-secondary" title={rem.note}>
                “{rem.note}”
              </p>
            )}

            {/* Inline scheduling controls for legacy needs_scheduling items */}
            {rem.status === "needs_scheduling" && (
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <DateTimePicker
                  aria-label={t("reminders.scheduleAria", { title: rem.mediaItem.title })}
                  value={scheduleInputs[rem.id] ?? ""}
                  locale={locale}
                  onChange={(val) => setScheduleInputs((prev) => ({ ...prev, [rem.id]: val }))}
                />
                <Button
                  type="button"
                  size="sm"
                  disabled={!scheduleInputs[rem.id]}
                  onClick={() => void handleSchedule(rem.id)}
                >
                  <CalendarClock className="h-3.5 w-3.5" />
                  {t("reminders.scheduleBtn")}
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  className="text-ink-muted hover:bg-state-crimson/12 hover:text-state-crimson-soft"
                  aria-label={t("reminders.deleteAria", { title: rem.mediaItem.title })}
                  onClick={() => void handleDelete(rem.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}
          </div>
        </m.article>
      </ContextMenu>
    );
  };

  const gridClass =
    bucket === "needs_scheduling"
      ? "grid grid-cols-1 gap-2.5"
      : "grid grid-cols-1 gap-2.5 md:grid-cols-2";

  return (
    <>
      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-accent" />
                {t("reminders.title")}
              </CardTitle>
              <CardDescription>
                {t("reminders.descPrefix")}{" "}
                <Link to="/settings" className="text-accent hover:underline">
                  {t("nav.settings")}
                </Link>
                .
              </CardDescription>
            </div>
            <Tabs
              items={tabItems}
              value={bucket}
              onChange={(next) => {
                setBucket(next);
                setSearchQuery("");
                setMediaFilter("all");
              }}
              ariaLabel={t("reminders.tabsAria")}
            />
          </div>

          {/* Search, type filter & sort toolbar */}
          {!loading && reminders.length > 0 && (
            <div className="flex flex-col gap-2 border-t border-ink/[0.07] pt-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 sm:max-w-xs">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                />
                <Input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t("reminders.searchPlaceholder")}
                  aria-label={t("reminders.searchPlaceholder")}
                  className="min-h-9 py-1.5 pr-8 pl-8 text-xs sm:min-h-8"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label={t("reminders.clearSearch")}
                    onClick={() => setSearchQuery("")}
                    className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-1 text-ink-muted transition-colors hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {hasBothMediaTypes && (
                  <fieldset
                    aria-label={t("reminders.filterAll")}
                    className="inline-flex items-center gap-0.5 rounded-lg border border-ink/[0.09] bg-canvas-subtle p-0.5"
                  >
                    {(
                      [
                        { value: "all", label: t("reminders.filterAll") },
                        { value: "tv_show", label: t("reminders.filterTv") },
                        { value: "movie", label: t("reminders.filterMovies") },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={mediaFilter === opt.value}
                        onClick={() => setMediaFilter(opt.value)}
                        className={cn(
                          "cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors",
                          mediaFilter === opt.value
                            ? "bg-accent/18 text-accent-hover"
                            : "text-ink-secondary hover:text-ink",
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </fieldset>
                )}

                {bucket === "upcoming" && reminders.length > 1 && (
                  <Select
                    aria-label={t("reminders.sortAria")}
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as ReminderSort)}
                    className="min-h-9 w-auto py-1 pr-7 pl-2.5 text-xs sm:min-h-8"
                  >
                    <option value="next_release">{t("reminders.sortNextRelease")}</option>
                    <option value="title">{t("reminders.sortAlphabetical")}</option>
                    <option value="recent">{t("reminders.sortRecent")}</option>
                  </Select>
                )}
              </div>
            </div>
          )}
        </CardHeader>

        <CardContent>
          <AnimatePresence mode="wait" initial={false}>
            <m.div
              key={bucket}
              initial={reducedMotion ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={reducedMotion ? { duration: 0.01 } : { duration: 0.16, ease: "easeOut" }}
            >
              {loading ? (
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-3 rounded-xl border border-ink/[0.06] bg-canvas-subtle p-3"
                    >
                      <Skeleton className="h-16 w-11 shrink-0 rounded-lg" />
                      <div className="flex-1 space-y-2">
                        <Skeleton className="h-4 w-3/5 rounded" />
                        <Skeleton className="h-3 w-2/5 rounded" />
                        <Skeleton className="h-3 w-4/5 rounded" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : reminders.length === 0 ? (
                <EmptyState
                  icon={<BellOff className="h-5 w-5" />}
                  title={
                    bucket === "upcoming"
                      ? t("reminders.emptyUpcomingTitle")
                      : bucket === "needs_scheduling"
                        ? t("reminders.emptyNeedsSchedulingTitle")
                        : t("reminders.emptyHistoryTitle")
                  }
                  description={
                    bucket === "upcoming"
                      ? t("reminders.emptyUpcoming")
                      : bucket === "needs_scheduling"
                        ? t("reminders.emptyNeedsScheduling")
                        : t("reminders.emptyHistory")
                  }
                />
              ) : filteredReminders.length === 0 ? (
                <EmptyState
                  icon={<Search className="h-5 w-5" />}
                  title={t("reminders.emptyFilterTitle")}
                  description={t("reminders.emptyFilterDesc")}
                  action={
                    hasActiveFilters ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setSearchQuery("");
                          setMediaFilter("all");
                        }}
                      >
                        {t("reminders.resetFilters")}
                      </Button>
                    ) : undefined
                  }
                />
              ) : showGroupedSections ? (
                <div className="space-y-5">
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between border-b border-ink/[0.08] pb-1.5">
                      <h4 className="text-xs font-semibold text-ink">
                        {t("reminders.sectionScheduled")}
                      </h4>
                      <span className="text-[11px] font-medium text-accent-hover tabular-nums">
                        {scheduledGroup.length}
                      </span>
                    </div>
                    <div className={gridClass}>
                      <AnimatePresence initial={false} mode="popLayout">
                        {scheduledGroup.map(renderReminderCard)}
                      </AnimatePresence>
                    </div>
                  </section>

                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between border-b border-ink/[0.08] pb-1.5">
                      <h4 className="text-xs font-semibold text-ink-secondary">
                        {t("reminders.sectionMonitoring")}
                      </h4>
                      <span className="text-[11px] text-ink-muted tabular-nums">
                        {monitoringGroup.length}
                      </span>
                    </div>
                    <div className={gridClass}>
                      <AnimatePresence initial={false} mode="popLayout">
                        {monitoringGroup.map(renderReminderCard)}
                      </AnimatePresence>
                    </div>
                  </section>
                </div>
              ) : (
                <div className={gridClass}>
                  <AnimatePresence initial={false} mode="popLayout">
                    {filteredReminders.map(renderReminderCard)}
                  </AnimatePresence>
                </div>
              )}
            </m.div>
          </AnimatePresence>
        </CardContent>
      </Card>

      {editingReminder && (
        <CreateReminderModal
          open={Boolean(editingReminder)}
          onClose={() => setEditingReminder(null)}
          mediaType={editingReminder.mediaItem.mediaType === "tv_show" ? "tv_show" : "movie"}
          title={editingReminder.mediaItem.title}
          mediaItemId={editingReminder.mediaItemId}
          defaultScope={editingReminder.scope}
          defaultSeasonNumber={editingReminder.seasonNumber}
          defaultEpisode={editingReminder.episode ?? null}
          seasons={
            editingReminder.seasonNumber !== null
              ? [{ seasonNumber: editingReminder.seasonNumber }]
              : []
          }
          onCreated={() => void loadReminders()}
        />
      )}
    </>
  );
}
