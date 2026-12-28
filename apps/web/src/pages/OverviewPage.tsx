import { OryvenApiError } from "@oryven/api-client";
import {
  type ActivityEntry,
  type DiscoverItem,
  isDateInFuture,
  type LibraryEntry,
  type LibraryStatus,
  type NextUpItem,
  type PlaybackProgressEntry,
  type StatisticsOverviewResponse,
} from "@oryven/shared";
import {
  AnimatedNumber,
  Badge,
  Button,
  buttonVariants,
  ContextMenu,
  type ContextMenuAction,
  EmptyState,
  Input,
  PosterSkeleton,
  ProgressBar,
  Skeleton,
  useToast,
} from "@oryven/ui";
import {
  ArrowRight,
  Ban,
  Bell,
  BellRing,
  Bookmark,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Copy,
  Download,
  ExternalLink,
  Film,
  Library,
  MonitorPlay,
  PauseCircle,
  PlayCircle,
  Plus,
  Repeat,
  Search,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ActivityHeatmapCard } from "../components/home/ActivityHeatmapCard.tsx";
import { MediaCard } from "../components/media/MediaCard.tsx";
import { MediaPoster } from "../components/media/MediaPoster.tsx";
import { formatPlaybackTimestamp } from "../components/media/PlaybackProgressControl.tsx";
import { QuickAddModal } from "../components/media/QuickAddModal.tsx";
import {
  CreateReminderModal,
  type ReminderEpisodeOption,
} from "../components/notifications/CreateReminderModal.tsx";
import { InstallPwaDialog } from "../components/pwa/InstallPwaGuide.tsx";
import { useAuth } from "../contexts/AuthContext.tsx";
import { useActiveReminders } from "../hooks/useActiveReminders.ts";
import { usePwaInstall } from "../hooks/usePwaInstall.ts";
import { useI18n } from "../i18n/I18nContext.tsx";
import { apiClient } from "../lib/api.ts";
import {
  extractActivitySource,
  formatDisplayDate,
  formatDisplayDateTime,
  formatEpisodeCode,
  formatReleaseYear,
  formatRuntime,
  LIBRARY_STATUS_I18N_KEY,
  mediaDetailPath,
  normalizeDisplayMediaType,
} from "../lib/media.ts";
import {
  applyStoreOverlayToEntries,
  hydrateLibraryEntries,
  patchLibraryEntryOptimistic,
  useMediaStoreVersion,
} from "../lib/mediaStore.ts";
import { isMobilePwaPlatform } from "../lib/pwaInstall.ts";
import { type RealtimeBatch, useRealtimeRefresh } from "../realtime/RealtimeContext.tsx";

function getTrendingGridColumns(width: number): number {
  if (width >= 1536) return 7;
  if (width >= 1280) return 6;
  if (width >= 1024) return 5;
  if (width >= 768) return 4;
  if (width >= 640) return 3;
  return 2;
}

function getGreetingKey():
  | "home.greetingMorning"
  | "home.greetingAfternoon"
  | "home.greetingEvening" {
  const hour = new Date().getHours();
  if (hour < 12) return "home.greetingMorning";
  if (hour < 18) return "home.greetingAfternoon";
  return "home.greetingEvening";
}

function ProgrammeSectionHeader({
  title,
  subtitle,
  actionTo,
  actionLabel,
}: {
  title: string;
  subtitle?: string;
  actionTo?: string;
  actionLabel?: string;
}) {
  return (
    <div className="flex items-end justify-between gap-4 border-b border-ink/[0.08] pb-3">
      <div className="min-w-0">
        <h2 className="text-base font-semibold tracking-tight text-ink sm:text-lg">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-ink-secondary">{subtitle}</p>}
      </div>
      {actionTo && actionLabel && (
        <Link
          to={actionTo}
          className="inline-flex min-h-9 shrink-0 items-center gap-1 text-xs font-medium text-ink transition-colors hover:text-accent-hover"
        >
          <span>{actionLabel}</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      )}
    </div>
  );
}

export function OverviewPage() {
  const { user, markSessionExpired } = useAuth();
  const { t, formatApiError } = useI18n();
  const navigate = useNavigate();
  const { notify } = useToast();
  const { hasReminderForMedia, hasEpisodeReminder } = useActiveReminders();
  const mediaStoreVersion = useMediaStoreVersion();
  const {
    isInstalled: isPwaInstalled,
    platform: pwaPlatform,
    canNativeInstall,
    triggerNativeInstall,
    bannerDismissed,
    dismissBanner,
  } = usePwaInstall();
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const [trendingColumns, setTrendingColumns] = useState(() =>
    getTrendingGridColumns(window.innerWidth),
  );
  const [reminderTarget, setReminderTarget] = useState<{
    mediaItemId: string | null;
    mediaType: "movie" | "tv_show";
    title: string;
    defaultScope?: "media" | "season" | "episode";
    defaultSeasonNumber?: number | null;
    defaultEpisode?: ReminderEpisodeOption | null;
    ensureLocalMediaItemId?: () => Promise<string>;
  } | null>(null);

  const [quickQuery, setQuickQuery] = useState("");
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [inProgressItems, setInProgressItems] = useState<LibraryEntry[]>([]);
  const [nextUpItems, setNextUpItems] = useState<NextUpItem[]>([]);
  const [upcomingNextUp, setUpcomingNextUp] = useState<NextUpItem[]>([]);
  const [loggingNextUpId, setLoggingNextUpId] = useState<string | null>(null);
  const [watchlistItems, setWatchlistItems] = useState<LibraryEntry[]>([]);
  const [recentWatches, setRecentWatches] = useState<ActivityEntry[]>([]);
  const [allActivities, setAllActivities] = useState<ActivityEntry[]>([]);
  const [playbackProgressItems, setPlaybackProgressItems] = useState<PlaybackProgressEntry[]>([]);
  const [yearStats, setYearStats] = useState<StatisticsOverviewResponse | null>(null);
  const [trendingItems, setTrendingItems] = useState<DiscoverItem[]>([]);
  const [trendingLoading, setTrendingLoading] = useState(true);
  const [counts, setCounts] = useState({
    total: 0,
    completed: 0,
    inProgress: 0,
    watchlist: 0,
  });

  const loadHome = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
      }
      setHomeError(null);
      try {
        const [
          allLib,
          inProgressRes,
          nextUpRes,
          completedRes,
          watchlistRes,
          activityRes,
          statsRes,
          progressRes,
        ] = await Promise.all([
          apiClient.listLibrary({ page: 1, pageSize: 1 }),
          apiClient.listLibrary({
            page: 1,
            pageSize: 24,
            status: "in_progress",
            sort: "updated_desc",
          }),
          apiClient.getNextUp(),
          apiClient.listLibrary({ page: 1, pageSize: 1, status: "completed" }),
          apiClient.listLibrary({ page: 1, pageSize: 6, inWatchlist: true, sort: "updated_desc" }),
          apiClient.listActivities({ page: 1, pageSize: 12 }),
          apiClient.getStatistics({ range: "365d" }).catch(() => null),
          apiClient.listPlaybackProgress().catch(() => ({ items: [] })),
        ]);

        hydrateLibraryEntries([...inProgressRes.items, ...watchlistRes.items]);
        setInProgressItems(inProgressRes.items);
        setNextUpItems(nextUpRes.items);
        setUpcomingNextUp(nextUpRes.upcoming ?? []);
        setWatchlistItems(watchlistRes.items.filter((item) => item.status !== "dropped"));
        setAllActivities(activityRes.items);
        setRecentWatches(activityRes.items.slice(0, 6));
        setYearStats(statsRes);
        setPlaybackProgressItems(progressRes.items);
        setCounts({
          total: allLib.pagination.totalItems,
          completed: completedRes.pagination.totalItems,
          inProgress: inProgressRes.pagination.totalItems,
          watchlist: watchlistRes.pagination.totalItems,
        });
      } catch (err) {
        if (err instanceof OryvenApiError && err.status === 401) {
          markSessionExpired();
          return;
        }
        setHomeError(formatApiError(err, t("home.dashboardLoadFailed")));
      } finally {
        setLoading(false);
      }
    },
    [markSessionExpired, t, formatApiError],
  );

  const loadTrending = useCallback(async () => {
    setTrendingLoading(true);
    try {
      const res = await apiClient.getTrendingDiscover({ type: "all", page: 1 });
      setTrendingItems(res.items);
    } catch {
      setTrendingItems([]);
    } finally {
      setTrendingLoading(false);
    }
  }, []);

  useEffect(() => {
    const updateColumns = () => setTrendingColumns(getTrendingGridColumns(window.innerWidth));
    window.addEventListener("resize", updateColumns);
    return () => window.removeEventListener("resize", updateColumns);
  }, []);

  useEffect(() => {
    if (user) {
      void loadHome();
      void loadTrending();
    }
  }, [user, loadHome, loadTrending]);

  const refreshHomeTargeted = useCallback(
    async (batch: RealtimeBatch) => {
      if (batch.resyncRequired) {
        await loadHome(true);
        return;
      }

      const hasActivity = batch.resources.has("activity");
      const hasLibrary = batch.resources.has("library");
      const hasUpcoming = batch.resources.has("upcoming");
      const hasStatistics = batch.resources.has("statistics");
      const hasPlayback = batch.resources.has("playback");

      const tasks: Array<Promise<void>> = [];

      if (hasPlayback && !hasActivity && !hasLibrary && !hasStatistics) {
        tasks.push(
          apiClient
            .listPlaybackProgress()
            .then((res) => setPlaybackProgressItems(res.items))
            .catch(() => {}),
          apiClient
            .getNextUp()
            .then((res) => {
              setNextUpItems(res.items);
              setUpcomingNextUp(res.upcoming ?? []);
            })
            .catch(() => {}),
        );
      } else {
        if (hasUpcoming || hasActivity || hasLibrary) {
          tasks.push(
            apiClient
              .getNextUp()
              .then((res) => {
                setNextUpItems(res.items);
                setUpcomingNextUp(res.upcoming ?? []);
              })
              .catch(() => {}),
          );
        }
        if (hasLibrary || hasActivity) {
          tasks.push(
            Promise.all([
              apiClient.listLibrary({ page: 1, pageSize: 1 }),
              apiClient.listLibrary({
                page: 1,
                pageSize: 24,
                status: "in_progress",
                sort: "updated_desc",
              }),
              apiClient.listLibrary({ page: 1, pageSize: 1, status: "completed" }),
              apiClient.listLibrary({
                page: 1,
                pageSize: 6,
                inWatchlist: true,
                sort: "updated_desc",
              }),
            ])
              .then(([allLib, inProgressRes, completedRes, watchlistRes]) => {
                hydrateLibraryEntries([...inProgressRes.items, ...watchlistRes.items]);
                setInProgressItems(inProgressRes.items);
                setWatchlistItems(watchlistRes.items.filter((item) => item.status !== "dropped"));
                setCounts({
                  total: allLib.pagination.totalItems,
                  completed: completedRes.pagination.totalItems,
                  inProgress: inProgressRes.pagination.totalItems,
                  watchlist: watchlistRes.pagination.totalItems,
                });
              })
              .catch(() => {}),
          );
        }
        if (hasActivity) {
          tasks.push(
            apiClient
              .listActivities({ page: 1, pageSize: 12 })
              .then((res) => {
                setAllActivities(res.items);
                setRecentWatches(res.items.slice(0, 6));
              })
              .catch(() => {}),
          );
        }
        if (hasStatistics || hasActivity) {
          tasks.push(
            apiClient
              .getStatistics({ range: "365d" })
              .then((res) => setYearStats(res))
              .catch(() => {}),
          );
        }
        if (hasPlayback || hasActivity) {
          tasks.push(
            apiClient
              .listPlaybackProgress()
              .then((res) => setPlaybackProgressItems(res.items))
              .catch(() => {}),
          );
        }
      }

      await Promise.all(tasks);
    },
    [loadHome],
  );

  useRealtimeRefresh(
    ["activity", "library", "upcoming", "statistics", "playback"],
    refreshHomeTargeted,
    Boolean(user),
  );

  const handleQuickSearch = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = quickQuery.trim();
    if (!trimmed) {
      navigate("/discover");
      return;
    }
    navigate(`/discover?q=${encodeURIComponent(trimmed)}`);
  };

  const handleQuickLogNextEpisode = async (item: NextUpItem) => {
    const prevNextUp = nextUpItems;
    const prevCounts = counts;
    setLoggingNextUpId(item.nextEpisode.id);
    // Optimistically remove the logged episode card so the user sees instant feedback without a full-page reload
    setNextUpItems((prev) => prev.filter((entry) => entry.mediaItemId !== item.mediaItemId));
    try {
      await apiClient.logActivity({
        mediaItemId: item.mediaItemId,
        tvEpisodeId: item.nextEpisode.id,
      });
      notify(
        t("home.loggedToast", {
          title: item.title,
          season: String(item.nextEpisode.seasonNumber).padStart(2, "0"),
          episode: String(item.nextEpisode.episodeNumber).padStart(2, "0"),
        }),
        "success",
      );
      // Silent targeted refresh so the next episode advances smoothly without replacing the dashboard with skeletons
      void Promise.all([
        apiClient
          .getNextUp()
          .then((res) => {
            setNextUpItems(res.items);
            setUpcomingNextUp(res.upcoming ?? []);
          })
          .catch(() => {}),
        apiClient
          .listActivities({ page: 1, pageSize: 12 })
          .then((res) => {
            setAllActivities(res.items);
            setRecentWatches(res.items.slice(0, 6));
          })
          .catch(() => {}),
        apiClient
          .listLibrary({ page: 1, pageSize: 24, status: "in_progress", sort: "updated_desc" })
          .then((res) => {
            setInProgressItems(res.items);
            setCounts((prev) => ({ ...prev, inProgress: res.pagination.totalItems }));
          })
          .catch(() => {}),
      ]);
    } catch (err) {
      setNextUpItems(prevNextUp);
      setCounts(prevCounts);
      if (err instanceof OryvenApiError && err.status === 401) {
        markSessionExpired();
        return;
      }
      notify(formatApiError(err, t("detail.logEpisodeFailed")), "error");
    } finally {
      setLoggingNextUpId(null);
    }
  };

  const handleOptimisticCardPatch = (
    entry: LibraryEntry,
    patch: { status?: LibraryStatus; inWatchlist?: boolean },
    toastMessage: string,
  ) => {
    const prevInProgress = inProgressItems;
    const prevWatchlist = watchlistItems;
    const prevCounts = counts;
    const rollbackStore = patchLibraryEntryOptimistic(entry, patch);

    const applyPatch = (item: LibraryEntry): LibraryEntry =>
      item.id === entry.id
        ? {
            ...item,
            ...(patch.status !== undefined ? { status: patch.status } : {}),
            ...(patch.inWatchlist !== undefined ? { inWatchlist: patch.inWatchlist } : {}),
          }
        : item;

    setInProgressItems((prev) =>
      prev.map(applyPatch).filter((item) => item.status === "in_progress"),
    );
    setWatchlistItems((prev) =>
      prev.map(applyPatch).filter((item) => item.inWatchlist && item.status !== "dropped"),
    );
    setCounts((prev) => ({
      ...prev,
      inProgress:
        patch.status !== undefined && patch.status !== entry.status
          ? Math.max(
              0,
              prev.inProgress +
                (patch.status === "in_progress" ? 1 : 0) -
                (entry.status === "in_progress" ? 1 : 0),
            )
          : prev.inProgress,
      completed:
        patch.status !== undefined && patch.status !== entry.status
          ? Math.max(
              0,
              prev.completed +
                (patch.status === "completed" ? 1 : 0) -
                (entry.status === "completed" ? 1 : 0),
            )
          : prev.completed,
      watchlist:
        patch.inWatchlist !== undefined && patch.inWatchlist !== entry.inWatchlist
          ? Math.max(0, prev.watchlist + (patch.inWatchlist ? 1 : -1))
          : prev.watchlist,
    }));

    void apiClient
      .updateLibraryEntry(entry.id, patch)
      .then(() => {
        notify(toastMessage, "success");
        void loadHome(true);
      })
      .catch((err) => {
        rollbackStore();
        setInProgressItems(prevInProgress);
        setWatchlistItems(prevWatchlist);
        setCounts(prevCounts);
        if (err instanceof OryvenApiError && err.status === 401) {
          markSessionExpired();
          return;
        }
        notify(formatApiError(err, t("errors.INTERNAL_ERROR")), "error");
      });
  };

  const displayName = user?.displayName ?? user?.username ?? "there";
  const isLibraryCompletelyEmpty =
    !loading && !homeError && counts.total === 0 && recentWatches.length === 0;

  const buildCardContextActions = (
    href: string,
    title: string,
    entry?: LibraryEntry | null,
    reminderMedia?: {
      mediaItemId: string | null;
      mediaType: "movie" | "tv_show";
      ensureLocalMediaItemId?: () => Promise<string>;
    },
    nextUpItem?: NextUpItem | null,
  ): ContextMenuAction[] => {
    const actions: ContextMenuAction[] = [
      {
        id: "open",
        label: t("common.openDetails"),
        icon: <ExternalLink className="h-3.5 w-3.5" />,
        onSelect: () => navigate(href),
      },
    ];
    if (nextUpItem) {
      const epCode = formatEpisodeCode(
        nextUpItem.nextEpisode.seasonNumber,
        nextUpItem.nextEpisode.episodeNumber,
      );
      actions.push({
        id: "watch-next",
        label: `${t("common.markWatched")} (${epCode})`,
        icon: <Check className="h-3.5 w-3.5" />,
        disabled: loggingNextUpId === nextUpItem.nextEpisode.id,
        onSelect: () => void handleQuickLogNextEpisode(nextUpItem),
      });
    }
    const resolvedReminderMedia =
      reminderMedia ??
      (entry
        ? {
            mediaItemId: entry.mediaItemId,
            mediaType: (entry.mediaItem?.mediaType === "tv_show" ? "tv_show" : "movie") as
              | "movie"
              | "tv_show",
          }
        : undefined);
    if (resolvedReminderMedia) {
      const hasReminder = hasReminderForMedia(resolvedReminderMedia.mediaItemId);
      actions.push({
        id: "reminder",
        label: hasReminder ? t("reminders.editReminderMenu") : t("reminders.setReminderMenu"),
        icon: hasReminder ? (
          <BellRing className="h-3.5 w-3.5 text-accent" />
        ) : (
          <Bell className="h-3.5 w-3.5" />
        ),
        onSelect: () =>
          setReminderTarget({
            mediaItemId: resolvedReminderMedia.mediaItemId,
            mediaType: resolvedReminderMedia.mediaType,
            title,
            defaultScope: "media",
            ensureLocalMediaItemId: resolvedReminderMedia.ensureLocalMediaItemId,
          }),
      });
    }
    if (entry) {
      actions.push(
        {
          id: "in-progress",
          label: t("discover.markInProgress"),
          icon: <PlayCircle className="h-3.5 w-3.5" />,
          disabled: entry.status === "in_progress",
          separatorBefore: true,
          onSelect: () =>
            handleOptimisticCardPatch(
              entry,
              { status: "in_progress" },
              t("library.statusUpdatedToast", {
                title,
                status: t(LIBRARY_STATUS_I18N_KEY.in_progress),
              }),
            ),
        },
        {
          id: "mark-completed",
          label: t("discover.markCompleted"),
          icon: <CheckCircle2 className="h-3.5 w-3.5" />,
          disabled: entry.status === "completed",
          onSelect: () =>
            handleOptimisticCardPatch(
              entry,
              { status: "completed", inWatchlist: false },
              t("home.titleMarkedCompletedToast", { title }),
            ),
        },
        {
          id: "paused",
          label: t("library.markOnHold"),
          icon: <PauseCircle className="h-3.5 w-3.5" />,
          disabled: entry.status === "paused",
          onSelect: () =>
            handleOptimisticCardPatch(
              entry,
              { status: "paused" },
              t("library.statusUpdatedToast", {
                title,
                status: t(LIBRARY_STATUS_I18N_KEY.paused),
              }),
            ),
        },
        {
          id: "planned",
          label: t("library.markPlanned"),
          icon: <Clock className="h-3.5 w-3.5" />,
          disabled: entry.status === "planned",
          onSelect: () =>
            handleOptimisticCardPatch(
              entry,
              { status: "planned" },
              t("library.statusUpdatedToast", {
                title,
                status: t(LIBRARY_STATUS_I18N_KEY.planned),
              }),
            ),
        },
        {
          id: "dropped",
          label: t("library.markDropped"),
          icon: <Ban className="h-3.5 w-3.5" />,
          disabled: entry.status === "dropped",
          onSelect: () =>
            handleOptimisticCardPatch(
              entry,
              { status: "dropped", inWatchlist: false },
              t("library.markedDroppedToast"),
            ),
        },
        {
          id: "toggle-watchlist",
          label: entry.inWatchlist ? t("library.removeFromWatchlist") : t("detail.addToWatchlist"),
          icon: <Bookmark className="h-3.5 w-3.5" />,
          separatorBefore: true,
          onSelect: () =>
            handleOptimisticCardPatch(
              entry,
              { inWatchlist: !entry.inWatchlist },
              entry.inWatchlist
                ? t("library.removedFromWatchlistToast")
                : t("library.addedToWatchlistToast"),
            ),
        },
      );
    }
    actions.push({
      id: "copy-link",
      label: t("common.copyLink"),
      icon: <Copy className="h-3.5 w-3.5" />,
      separatorBefore: true,
      onSelect: () => {
        const fullUrl = `${window.location.origin}${href}`;
        void navigator.clipboard?.writeText(fullUrl);
        notify(t("common.linkCopied"), "info");
      },
    });
    return actions;
  };

  void mediaStoreVersion;
  const reconciledInProgress = applyStoreOverlayToEntries(inProgressItems);
  const reconciledWatchlist = applyStoreOverlayToEntries(watchlistItems).filter(
    (item) => item.inWatchlist && item.status !== "dropped",
  );
  const nextUpByMediaId = new Map(nextUpItems.map((item) => [item.mediaItemId, item]));
  const movieProgressByMediaId = new Map<string, PlaybackProgressEntry>();
  for (const p of playbackProgressItems) {
    if (!p.tvEpisodeId) {
      movieProgressByMediaId.set(p.mediaItemId, p);
    }
  }
  const MAX_CONTINUE_WATCHING = 8;
  const inProgressMediaIds = new Set(reconciledInProgress.map((entry) => entry.mediaItemId));
  const continuableInProgress = reconciledInProgress
    .filter((entry) => {
      if (entry.status !== "in_progress") return false;
      if (isDateInFuture(entry.mediaItem?.releaseDate)) return false;
      if (entry.mediaItem?.mediaType === "tv_show") {
        return nextUpByMediaId.has(entry.mediaItemId);
      }
      return true;
    })
    .slice(0, MAX_CONTINUE_WATCHING);
  const seenProgressMediaIds = new Set<string>();
  const remainingContinueSlots = Math.max(0, MAX_CONTINUE_WATCHING - continuableInProgress.length);
  const rewatchingItems = playbackProgressItems
    .filter(
      (
        p,
      ): p is PlaybackProgressEntry & {
        mediaItem: NonNullable<PlaybackProgressEntry["mediaItem"]>;
      } => {
        if (p.positionSeconds <= 0 || !p.mediaItem) return false;
        if (p.libraryStatus === "dropped") return false;
        if (isDateInFuture(p.mediaItem.releaseDate)) return false;
        if (inProgressMediaIds.has(p.mediaItemId)) return false;
        if (p.mediaItem.mediaType === "movie" && p.tvEpisodeId) return false;
        if (p.mediaItem.mediaType === "tv_show" && !p.tvEpisodeId) return false;
        if (p.mediaItem.mediaType !== "movie" && p.mediaItem.mediaType !== "tv_show") return false;
        if (seenProgressMediaIds.has(p.mediaItemId)) return false;
        seenProgressMediaIds.add(p.mediaItemId);
        return true;
      },
    )
    .slice(0, remainingContinueSlots);
  const hasContinueWatching = rewatchingItems.length > 0 || continuableInProgress.length > 0;
  const upcomingTrackedMedia = [
    ...inProgressItems.filter((entry) => isDateInFuture(entry.mediaItem?.releaseDate)),
    ...watchlistItems.filter(
      (entry) =>
        entry.status !== "dropped" &&
        isDateInFuture(entry.mediaItem?.releaseDate) &&
        !inProgressItems.some((ip) => ip.mediaItemId === entry.mediaItemId),
    ),
  ];

  const archiveStats = [
    {
      label: t("home.inLibraryStat"),
      value: counts.total,
      to: "/library",
      icon: Library,
      tone: "text-ink",
    },
    {
      label: t("common.completed"),
      value: counts.completed,
      to: "/library?status=completed",
      icon: CheckCircle2,
      tone: "text-state-emerald",
    },
    {
      label: t("common.inProgress"),
      value: counts.inProgress,
      to: "/library?status=in_progress",
      icon: PlayCircle,
      tone: "text-state-sky",
    },
    {
      label: t("common.watchlist"),
      value: counts.watchlist,
      to: "/library?watchlist=true",
      icon: Bookmark,
      tone: "text-ink",
    },
  ];

  return (
    <div className="min-w-0 space-y-8">
      {/* Top Personal Command Band + Inline Archive Summary */}
      <header className="space-y-5 border-b border-ink/[0.09] pb-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
              {t(getGreetingKey())}, {displayName}
            </h1>
            <p className="text-sm text-ink-secondary">
              {t("app.tagline")} {t("home.subtitle")}
            </p>
          </div>

          <div className="flex w-full flex-wrap items-center gap-2 md:w-auto md:flex-nowrap">
            <form onSubmit={handleQuickSearch} className="flex w-full flex-1 gap-2 md:w-80 lg:w-96">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                <Input
                  type="search"
                  aria-label={t("nav.searchAria")}
                  value={quickQuery}
                  onChange={(e) => setQuickQuery(e.target.value)}
                  placeholder={t("home.quickSearchPlaceholder")}
                  className="pl-10"
                />
              </div>
              <Button type="submit" variant="secondary" className="shrink-0">
                {t("common.search")}
              </Button>
            </form>
            <Button type="button" onClick={() => setQuickAddOpen(true)} className="lg:hidden">
              <Plus className="h-4 w-4" />
              {t("quickAdd.button")}
            </Button>
          </div>
        </div>

        {/* Inline Archive Summary Strip */}
        <section
          aria-label={t("home.yourArchive")}
          className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
        >
          {archiveStats.map((stat) => {
            const Icon = stat.icon;
            return (
              <Link
                key={stat.label}
                to={stat.to}
                className="group flex items-center justify-between rounded-xl border border-ink/[0.08] bg-canvas-subtle px-3.5 py-2.5 transition-[border-color,background-color] duration-150 hover:border-accent/35 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <div className="min-w-0">
                  <div className="truncate text-[11px] font-medium text-ink-secondary">
                    {stat.label}
                  </div>
                  <div className="mt-0.5 text-lg font-semibold tracking-tight text-ink tabular-nums">
                    {loading ? "—" : <AnimatedNumber value={stat.value} />}
                  </div>
                </div>
                <Icon
                  className={`h-4 w-4 shrink-0 ${stat.tone} opacity-75 transition-opacity group-hover:opacity-100`}
                />
              </Link>
            );
          })}
        </section>
      </header>

      {/* Subtle Mobile Browser PWA Install Banner (never shown on desktop or inside installed PWA) */}
      {!isPwaInstalled && !bannerDismissed && isMobilePwaPlatform(pwaPlatform) && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-accent/30 bg-accent/10 px-3.5 py-2.5 lg:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent/20 text-accent-hover">
              <Smartphone className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-ink">
                {t("pwaInstall.bannerTitle")}
              </div>
              <p className="truncate text-[11px] text-ink-secondary">
                {t("pwaInstall.bannerSubtitle")}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {canNativeInstall ? (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  void triggerNativeInstall().then((outcome) => {
                    if (outcome === "accepted") {
                      notify(t("pwaInstall.installedToast"), "success");
                    } else if (outcome === "unavailable") {
                      setInstallGuideOpen(true);
                    }
                  });
                }}
              >
                <Download className="h-3.5 w-3.5" />
                {t("pwaInstall.bannerActionInstall")}
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setInstallGuideOpen(true)}
              >
                {t("pwaInstall.bannerActionGuide")}
              </Button>
            )}
            <button
              type="button"
              aria-label={t("pwaInstall.dismissBannerAria")}
              onClick={dismissBanner}
              className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-ink/[0.08] hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Error banner with retry */}
      {homeError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-state-crimson/35 bg-state-crimson/10 px-4 py-3 text-sm text-state-crimson-pale"
        >
          <span>{homeError}</span>
          <Button size="sm" variant="secondary" onClick={() => void loadHome()}>
            {t("common.retry")}
          </Button>
        </div>
      )}

      {/* First-time Personal Welcome Empty State */}
      {isLibraryCompletelyEmpty && (
        <EmptyState
          icon={<Film className="h-5 w-5" />}
          title={t("home.onboardingTitle")}
          description={t("home.onboardingDesc")}
          action={
            <Link to="/discover" className={buttonVariants()}>
              <Compass className="h-4 w-4" />
              {t("home.exploreDiscover")}
            </Link>
          }
        />
      )}

      {/* Primary Two-Column Personal Media Workspace */}
      {!isLibraryCompletelyEmpty && (
        <div className="grid gap-8 xl:grid-cols-12 xl:items-start">
          {/* Left Primary Stage: Active Queue & Shelves */}
          <div className="min-w-0 space-y-8 xl:col-span-8">
            {/* Next Up Episodes — Compact Horizontal Cinema Queue */}
            {(loading || nextUpItems.length > 0) && (
              <section aria-label={t("home.nextUp")} className="space-y-3.5">
                <ProgrammeSectionHeader
                  title={t("home.nextUp")}
                  subtitle={t("home.nextUpSubtitle")}
                  actionTo="/library?type=tv_show&status=in_progress"
                  actionLabel={t("home.allTvInProgress")}
                />

                {loading ? (
                  <div className="space-y-2.5">
                    {["nu1", "nu2", "nu3"].map((key) => (
                      <Skeleton key={key} className="h-24 w-full rounded-xl" />
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {nextUpItems.map((item) => {
                      const episodeCode = formatEpisodeCode(
                        item.nextEpisode.seasonNumber,
                        item.nextEpisode.episodeNumber,
                      );
                      const hasEpReminder =
                        hasEpisodeReminder(item.mediaItemId, item.nextEpisode.id) ||
                        hasReminderForMedia(item.mediaItemId);
                      const nextUpActions: ContextMenuAction[] = [
                        {
                          id: "open",
                          label: t("common.openDetails"),
                          icon: <ExternalLink className="h-3.5 w-3.5" />,
                          onSelect: () => navigate(`/tv/${item.mediaItemId}`),
                        },
                        {
                          id: "watch",
                          label: `${t("common.markWatched")} (${episodeCode})`,
                          icon: <Check className="h-3.5 w-3.5" />,
                          disabled: loggingNextUpId === item.nextEpisode.id,
                          onSelect: () => void handleQuickLogNextEpisode(item),
                        },
                        {
                          id: "reminder",
                          label: hasEpReminder
                            ? t("reminders.editReminderMenu")
                            : t("reminders.setReminderMenu"),
                          icon: hasEpReminder ? (
                            <BellRing className="h-3.5 w-3.5 text-accent" />
                          ) : (
                            <Bell className="h-3.5 w-3.5" />
                          ),
                          onSelect: () =>
                            setReminderTarget({
                              mediaItemId: item.mediaItemId,
                              mediaType: "tv_show",
                              title: item.title,
                              defaultScope: "episode",
                              defaultSeasonNumber: item.nextEpisode.seasonNumber,
                              defaultEpisode: {
                                id: item.nextEpisode.id,
                                seasonNumber: item.nextEpisode.seasonNumber,
                                episodeNumber: item.nextEpisode.episodeNumber,
                                name: item.nextEpisode.name,
                                airDate: item.nextEpisode.airDate,
                              },
                            }),
                        },
                        {
                          id: "copy",
                          label: t("common.copyLink"),
                          icon: <Copy className="h-3.5 w-3.5" />,
                          separatorBefore: true,
                          onSelect: () => {
                            const url = `${window.location.origin}/tv/${item.mediaItemId}`;
                            void navigator.clipboard?.writeText(url);
                            notify(t("common.linkCopied"), "success");
                          },
                        },
                      ];
                      return (
                        <ContextMenu
                          key={item.mediaItemId}
                          title={`${item.title} · ${episodeCode}`}
                          cancelLabel={t("common.cancel")}
                          items={nextUpActions}
                        >
                          <div className="group flex flex-col gap-3 rounded-xl border border-ink/[0.09] bg-surface p-3 shadow-[inset_0_1px_0_rgba(244,244,245,0.04)] transition-[border-color,background-color] duration-150 hover:border-accent/35 hover:bg-surface-elevated sm:flex-row sm:items-center sm:gap-4">
                            <div className="flex min-w-0 flex-1 items-center gap-3.5">
                              <Link
                                to={`/tv/${item.mediaItemId}`}
                                className="w-12 shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                              >
                                <MediaPoster
                                  src={item.posterUrl}
                                  alt={item.title}
                                  mediaType="tv_show"
                                  size="compact"
                                  priority
                                />
                              </Link>

                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Link
                                    to={`/tv/${item.mediaItemId}`}
                                    className="truncate text-sm font-semibold text-ink hover:text-accent-hover"
                                  >
                                    {item.title}
                                  </Link>
                                  <Badge variant="accent">{episodeCode}</Badge>
                                  <span className="text-[11px] text-ink-muted tabular-nums">
                                    {item.watchedRegularEpisodes}/{item.totalRegularEpisodes}
                                  </span>
                                </div>
                                <p className="truncate text-xs text-ink-secondary">
                                  {item.nextEpisode.name}
                                </p>

                                {item.nextEpisode.playbackProgress &&
                                  item.nextEpisode.playbackProgress.positionSeconds > 0 && (
                                    <div className="max-w-xs space-y-1 pt-1">
                                      <div className="flex items-center justify-between text-[11px] text-ink-secondary tabular-nums">
                                        <span>
                                          {t("detail.playbackResumeAt", {
                                            time: formatPlaybackTimestamp(
                                              item.nextEpisode.playbackProgress.positionSeconds,
                                            ),
                                          })}
                                        </span>
                                        {item.nextEpisode.playbackProgress.progressPercent > 0 && (
                                          <span>
                                            {item.nextEpisode.playbackProgress.progressPercent}%
                                          </span>
                                        )}
                                      </div>
                                      {item.nextEpisode.playbackProgress.progressPercent > 0 && (
                                        <ProgressBar
                                          value={item.nextEpisode.playbackProgress.progressPercent}
                                        />
                                      )}
                                    </div>
                                  )}
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center justify-end">
                              <Button
                                variant="primary"
                                size="sm"
                                className="w-full sm:w-auto"
                                disabled={loggingNextUpId === item.nextEpisode.id}
                                onClick={() => void handleQuickLogNextEpisode(item)}
                              >
                                <Check className="h-3.5 w-3.5" />
                                {loggingNextUpId === item.nextEpisode.id
                                  ? t("home.logging")
                                  : t("common.markWatched")}
                              </Button>
                            </div>
                          </div>
                        </ContextMenu>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* Continue Watching */}
            {(loading || hasContinueWatching) && (
              <section aria-label={t("home.continueWatching")} className="space-y-4">
                <ProgrammeSectionHeader
                  title={t("home.continueWatching")}
                  subtitle={t("home.continueWatchingSubtitle")}
                  actionTo="/library?status=in_progress"
                  actionLabel={t("home.allInProgress")}
                />

                {loading ? (
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
                    {["cw1", "cw2", "cw3", "cw4"].map((key) => (
                      <PosterSkeleton key={key} />
                    ))}
                  </div>
                ) : (
                  <div className="stagger-grid grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
                    {rewatchingItems.map((progress) => {
                      const media = progress.mediaItem;
                      const year = formatReleaseYear(media.releaseDate);
                      const cardHref = mediaDetailPath(progress.mediaItemId, media.mediaType);
                      const cardTitle = media.title || t("home.untitled");
                      const epCode = progress.episode
                        ? formatEpisodeCode(
                            progress.episode.seasonNumber,
                            progress.episode.episodeNumber,
                          )
                        : null;
                      const isCompletedRewatch = progress.libraryStatus === "completed";
                      const progressText =
                        progress.progressPercent > 0 ? `${progress.progressPercent}%` : null;
                      const subtitle = [
                        epCode ?? year,
                        isCompletedRewatch
                          ? progressText
                            ? `${t("history.rewatch")} · ${progressText}`
                            : t("history.rewatch")
                          : progressText,
                      ]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <ContextMenu
                          key={`rewatch-${progress.id}`}
                          title={cardTitle}
                          items={buildCardContextActions(cardHref, cardTitle, null, {
                            mediaItemId: progress.mediaItemId,
                            mediaType: media.mediaType === "tv_show" ? "tv_show" : "movie",
                          })}
                        >
                          <MediaCard
                            to={cardHref}
                            title={cardTitle}
                            subtitle={subtitle}
                            posterUrl={media.posterUrl}
                            mediaType={normalizeDisplayMediaType(media.mediaType)}
                            progressPercent={
                              progress.progressPercent > 0 ? progress.progressPercent : undefined
                            }
                          />
                        </ContextMenu>
                      );
                    })}
                    {continuableInProgress.map((entry) => {
                      const media = entry.mediaItem;
                      const year = formatReleaseYear(media?.releaseDate);
                      const nextUpMatch = nextUpByMediaId.get(entry.mediaItemId);
                      const epProgressPct =
                        nextUpMatch?.nextEpisode.playbackProgress?.progressPercent ?? 0;
                      const movieProgressPct =
                        movieProgressByMediaId.get(entry.mediaItemId)?.progressPercent ?? 0;
                      const cardProgressPercent =
                        media?.mediaType === "tv_show"
                          ? epProgressPct > 0
                            ? epProgressPct
                            : (entry.progress?.completionPercentage ?? undefined)
                          : movieProgressPct > 0
                            ? movieProgressPct
                            : undefined;
                      const subtitle =
                        media?.mediaType === "tv_show" && entry.progress
                          ? epProgressPct > 0
                            ? `${formatEpisodeCode(
                                nextUpMatch?.nextEpisode.seasonNumber ?? 1,
                                nextUpMatch?.nextEpisode.episodeNumber ?? 1,
                              )} · ${epProgressPct}%`
                            : t("home.epsShort", {
                                watched: entry.progress.watchedEpisodes,
                                total: entry.progress.totalEpisodes,
                              })
                          : [year, formatRuntime(media?.runtimeMinutes)]
                              .filter(Boolean)
                              .join(" · ") || t("common.inProgress");
                      const cardHref = mediaDetailPath(entry.mediaItemId, media?.mediaType);
                      const cardTitle = media?.title ?? t("home.untitled");
                      return (
                        <ContextMenu
                          key={entry.id}
                          title={cardTitle}
                          items={buildCardContextActions(
                            cardHref,
                            cardTitle,
                            entry,
                            undefined,
                            nextUpMatch ?? null,
                          )}
                        >
                          <MediaCard
                            to={cardHref}
                            title={cardTitle}
                            subtitle={subtitle}
                            posterUrl={media?.posterUrl}
                            mediaType={normalizeDisplayMediaType(media?.mediaType)}
                            rating={entry.rating}
                            status={entry.status}
                            inWatchlist={entry.inWatchlist}
                            progressPercent={cardProgressPercent}
                          />
                        </ContextMenu>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* Upcoming Releases & Future Episodes (#70) */}
            {!loading && (upcomingNextUp.length > 0 || upcomingTrackedMedia.length > 0) && (
              <section aria-label={t("home.upcomingTitle")} className="space-y-4">
                <ProgrammeSectionHeader
                  title={t("home.upcomingTitle")}
                  subtitle={t("home.upcomingSubtitle")}
                  actionTo="/calendar"
                  actionLabel={t("home.releaseCalendarLink")}
                />

                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
                  {upcomingNextUp.map((item) => (
                    <ContextMenu
                      key={`upcoming-tv-${item.mediaItemId}`}
                      title={item.title}
                      items={buildCardContextActions(`/tv/${item.mediaItemId}`, item.title, null, {
                        mediaItemId: item.mediaItemId,
                        mediaType: "tv_show",
                      })}
                    >
                      <MediaCard
                        to={`/tv/${item.mediaItemId}`}
                        title={item.title}
                        subtitle={`${formatEpisodeCode(item.nextEpisode.seasonNumber, item.nextEpisode.episodeNumber)}${
                          item.nextEpisode.airDate
                            ? ` · ${formatDisplayDate(item.nextEpisode.airDate)}`
                            : ""
                        }`}
                        posterUrl={item.posterUrl}
                        mediaType="tv_show"
                      />
                    </ContextMenu>
                  ))}
                  {upcomingTrackedMedia.map((entry) => {
                    const media = entry.mediaItem;
                    const cardHref = mediaDetailPath(entry.mediaItemId, media?.mediaType);
                    const cardTitle = media?.title ?? t("home.untitled");
                    return (
                      <ContextMenu
                        key={`upcoming-media-${entry.id}`}
                        title={cardTitle}
                        items={buildCardContextActions(cardHref, cardTitle, entry)}
                      >
                        <MediaCard
                          to={cardHref}
                          title={cardTitle}
                          subtitle={
                            media?.releaseDate
                              ? t("home.releasesOn", {
                                  date: formatDisplayDate(media.releaseDate),
                                })
                              : t("home.upcomingTitle")
                          }
                          posterUrl={media?.posterUrl}
                          mediaType={normalizeDisplayMediaType(media?.mediaType)}
                          status={entry.status}
                          inWatchlist={entry.inWatchlist}
                        />
                      </ContextMenu>
                    );
                  })}
                </div>
              </section>
            )}

            {/* From Your Watchlist */}
            <section aria-label={t("home.fromWatchlist")} className="space-y-4">
              <ProgrammeSectionHeader
                title={t("home.fromWatchlist")}
                subtitle={t("home.fromWatchlistSubtitle")}
                actionTo="/library?watchlist=true"
                actionLabel={t("home.allWatchlist")}
              />

              {loading ? (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
                  {["wl1", "wl2", "wl3", "wl4"].map((key) => (
                    <PosterSkeleton key={key} />
                  ))}
                </div>
              ) : reconciledWatchlist.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Bookmark className="h-5 w-5" />}
                  title={t("home.watchlistEmptyTitle")}
                  description={t("home.watchlistEmptyDesc")}
                  action={
                    <Link
                      to="/discover"
                      className={buttonVariants({ variant: "secondary", size: "sm" })}
                    >
                      {t("home.browseDiscover")}
                    </Link>
                  }
                />
              ) : (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
                  {reconciledWatchlist.map((entry) => {
                    const media = entry.mediaItem;
                    const year = formatReleaseYear(media?.releaseDate);
                    const runtime = formatRuntime(media?.runtimeMinutes);
                    const cardHref = mediaDetailPath(entry.mediaItemId, media?.mediaType);
                    const cardTitle = media?.title ?? t("home.untitled");
                    return (
                      <ContextMenu
                        key={entry.id}
                        title={cardTitle}
                        items={buildCardContextActions(cardHref, cardTitle, entry)}
                      >
                        <MediaCard
                          to={cardHref}
                          title={cardTitle}
                          subtitle={
                            [year, runtime].filter(Boolean).join(" · ") || t("common.watchlist")
                          }
                          posterUrl={media?.posterUrl}
                          mediaType={normalizeDisplayMediaType(media?.mediaType)}
                          rating={entry.rating}
                          inWatchlist
                        />
                      </ContextMenu>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Right Personal Pulse Rail: Recently Watched Diary */}
          <aside
            aria-label={t("home.recentlyWatched")}
            className="min-w-0 xl:sticky xl:top-20 xl:col-span-4"
          >
            <div className="space-y-4 rounded-2xl border border-ink/[0.08] bg-canvas-subtle p-4 sm:p-5">
              <ProgrammeSectionHeader
                title={t("home.recentlyWatched")}
                subtitle={t("home.recentlyWatchedSubtitle")}
                actionTo="/history"
                actionLabel={t("home.fullHistory")}
              />

              {loading ? (
                <div className="space-y-2.5">
                  {["rw1", "rw2", "rw3", "rw4"].map((key) => (
                    <Skeleton key={key} className="h-20 w-full rounded-xl" />
                  ))}
                </div>
              ) : recentWatches.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Clock className="h-5 w-5" />}
                  title={t("home.noWatchesTitle")}
                  description={t("home.noWatchesDesc")}
                  action={
                    <Link
                      to="/library"
                      className={buttonVariants({ variant: "secondary", size: "sm" })}
                    >
                      {t("home.openLibrary")}
                    </Link>
                  }
                />
              ) : (
                <div className="space-y-2.5">
                  {recentWatches.map((entry) => {
                    const { source, cleanNotes } = extractActivitySource(entry);
                    const watchHref = mediaDetailPath(
                      entry.mediaItemId,
                      entry.mediaItem?.mediaType,
                    );
                    const watchTitle = entry.mediaItem?.title ?? t("home.untitled");
                    return (
                      <ContextMenu
                        key={entry.id}
                        title={watchTitle}
                        cancelLabel={t("common.cancel")}
                        items={buildCardContextActions(watchHref, watchTitle, null, {
                          mediaItemId: entry.mediaItemId,
                          mediaType: entry.mediaItem?.mediaType === "tv_show" ? "tv_show" : "movie",
                        })}
                      >
                        <Link
                          to={watchHref}
                          className="group flex items-center gap-3 rounded-xl border border-ink/[0.07] bg-surface p-2.5 transition-[border-color,background-color] duration-150 hover:border-accent/35 hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          <div className="w-10 shrink-0">
                            <MediaPoster
                              src={entry.mediaItem?.posterUrl}
                              alt={watchTitle}
                              mediaType={normalizeDisplayMediaType(entry.mediaItem?.mediaType)}
                              size="compact"
                            />
                          </div>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="truncate text-sm font-medium text-ink group-hover:text-accent-hover">
                                {watchTitle}
                              </h3>
                              {entry.episode && (
                                <Badge variant="info">
                                  {formatEpisodeCode(
                                    entry.episode.seasonNumber,
                                    entry.episode.episodeNumber,
                                  )}
                                </Badge>
                              )}
                              {source && (
                                <Badge variant="neutral">
                                  <MonitorPlay className="h-2.5 w-2.5" />
                                  {source}
                                </Badge>
                              )}
                              {entry.isRewatch && (
                                <Badge variant="accent">
                                  <Repeat className="h-2.5 w-2.5" />
                                  {t("history.rewatch")}
                                </Badge>
                              )}
                            </div>
                            <p className="text-[11px] text-ink-secondary tabular-nums">
                              {formatDisplayDateTime(entry.watchedAt, entry.watchedTimeKnown)}
                            </p>
                            {cleanNotes && (
                              <p className="truncate text-xs text-ink-muted">{cleanNotes}</p>
                            )}
                          </div>
                        </Link>
                      </ContextMenu>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Your Activity — 52-Week Heatmap & Streak */}
      {!isLibraryCompletelyEmpty && (
        <section aria-label={t("home.yourActivity")} className="min-w-0">
          <ActivityHeatmapCard
            activities={allActivities}
            dailyActivity={yearStats?.dailyActivity ?? null}
            completedCount={counts.completed}
            serverStats={
              yearStats
                ? {
                    totalMinutes: yearStats.watchTime.totalMinutes,
                    currentStreakDays: yearStats.streaks.currentStreakDays,
                    longestStreakDays: yearStats.streaks.longestStreakDays,
                    activeDays: yearStats.streaks.activeDays,
                  }
                : null
            }
            loading={loading}
          />
        </section>
      )}

      {/* Discover — Trending from TMDB */}
      <section aria-label={t("discover.title")} className="space-y-4">
        <ProgrammeSectionHeader
          title={t("home.trendingOnTmdb")}
          subtitle={t("home.trendingOnTmdbSubtitle")}
          actionTo="/discover"
          actionLabel={t("home.exploreAll")}
        />

        {trendingLoading ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7">
            {Array.from({ length: trendingColumns }, (_, i) => `tr-${i}`).map((key) => (
              <PosterSkeleton key={key} />
            ))}
          </div>
        ) : trendingItems.length > 0 ? (
          <div className="stagger-grid grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7">
            {trendingItems.slice(0, Math.max(6, trendingColumns * 2)).map((item, idx) => {
              const year = formatReleaseYear(item.releaseDate);
              const href =
                item.mediaType === "tv_show"
                  ? item.localMediaItemId
                    ? `/tv/${item.localMediaItemId}`
                    : `/tv/tmdb/${item.tmdbId}`
                  : item.localMediaItemId
                    ? `/movies/${item.localMediaItemId}`
                    : `/movies/tmdb/${item.tmdbId}`;
              return (
                <ContextMenu
                  key={`${item.mediaType}-${item.tmdbId}`}
                  title={item.title}
                  items={buildCardContextActions(href, item.title, null, {
                    mediaItemId: item.localMediaItemId ?? null,
                    mediaType: item.mediaType === "tv_show" ? "tv_show" : "movie",
                    ensureLocalMediaItemId: async () => {
                      const imported =
                        item.mediaType === "tv_show"
                          ? await apiClient.importTmdbTvShow(item.tmdbId)
                          : await apiClient.importTmdbMovie(item.tmdbId);
                      return imported.item.id;
                    },
                  })}
                >
                  <div className="relative">
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-2 right-2 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-canvas/85 text-[11px] font-bold text-ink ring-1 ring-ink/15 backdrop-blur-sm tabular-nums"
                    >
                      {idx + 1}
                    </span>
                    <MediaCard
                      to={href}
                      title={item.title}
                      subtitle={
                        year ??
                        (item.mediaType === "tv_show" ? t("common.tvShow") : t("common.movie"))
                      }
                      posterUrl={item.posterUrl}
                      mediaType={item.mediaType}
                      rating={item.voteAverage}
                      ratingSource="catalog"
                      isLocal={Boolean(item.localMediaItemId)}
                    />
                  </div>
                </ContextMenu>
              );
            })}
          </div>
        ) : (
          <EmptyState
            compact
            icon={<Sparkles className="h-5 w-5" />}
            title={t("home.searchCatalogTitle")}
            description={t("home.searchCatalogDesc")}
            action={
              <Link to="/discover" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                <Compass className="h-4 w-4" />
                {t("home.exploreDiscover")}
              </Link>
            }
          />
        )}
      </section>

      <QuickAddModal
        open={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
        onAdded={() => void loadHome()}
      />

      {reminderTarget && (
        <CreateReminderModal
          open={Boolean(reminderTarget)}
          onClose={() => setReminderTarget(null)}
          mediaType={reminderTarget.mediaType}
          title={reminderTarget.title}
          mediaItemId={reminderTarget.mediaItemId}
          defaultScope={reminderTarget.defaultScope}
          defaultSeasonNumber={reminderTarget.defaultSeasonNumber}
          defaultEpisode={reminderTarget.defaultEpisode}
          ensureLocalMediaItemId={reminderTarget.ensureLocalMediaItemId}
        />
      )}
      <InstallPwaDialog open={installGuideOpen} onClose={() => setInstallGuideOpen(false)} />
    </div>
  );
}
