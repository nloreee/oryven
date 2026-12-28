import {
  type CommunityMemberSummary,
  type DiscoverItem,
  isAdminRole,
  type LibraryEntry,
  type UserProfile,
} from "@oryven/shared";
import { Avatar, Badge, Button, cn, Dialog, Input, Skeleton, useToast } from "@oryven/ui";
import {
  BarChart3,
  Bell,
  BookmarkPlus,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  CornerDownLeft,
  Film,
  FolderHeart,
  Globe,
  Home,
  Keyboard,
  Library,
  Lock,
  Plus,
  Puzzle,
  Search,
  Settings,
  Shield,
  Star,
  Tv,
  User,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../contexts/AuthContext.tsx";
import { type SupportedLocale, useI18n } from "../../i18n/I18nContext.tsx";
import { apiClient } from "../../lib/api.ts";
import { formatReleaseYear, LIBRARY_STATUS_I18N_KEY, mediaDetailPath } from "../../lib/media.ts";
import {
  applyStoreOverlayToEntries,
  getCachedMemberRelation,
  hydrateLibraryEntries,
  hydrateMemberRelations,
  patchLibraryEntryOptimistic,
  patchMemberRelationOptimistic,
  upsertLibraryEntry,
  useMediaStoreVersion,
} from "../../lib/mediaStore.ts";
import { getQuickAddStatusPreset, quickAddPresetToPayload } from "../../lib/uxPrefs.ts";
import { MediaPoster } from "../media/MediaPoster.tsx";

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  user?: UserProfile | null;
  onOpenQuickAdd: (initialQuery?: string) => void;
  onOpenShortcuts?: () => void;
}

interface PaletteOption {
  id: string;
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onClose,
  user,
  onOpenQuickAdd,
  onOpenShortcuts,
}: CommandPaletteProps) {
  const navigate = useNavigate();
  const { setUserProfile } = useAuth();
  const { t, locale, availableLocales, setLocale, formatNumber, formatApiError } = useI18n();
  const { notify } = useToast();
  const mediaStoreVersion = useMediaStoreVersion();

  const [query, setQuery] = useState("");
  const [libraryMatches, setLibraryMatches] = useState<LibraryEntry[]>([]);
  const [searchingLibrary, setSearchingLibrary] = useState(false);
  const [tmdbMatches, setTmdbMatches] = useState<DiscoverItem[]>([]);
  const [searchingTmdb, setSearchingTmdb] = useState(false);
  const [memberMatches, setMemberMatches] = useState<CommunityMemberSummary[]>([]);
  const [searchingMembers, setSearchingMembers] = useState(false);
  const [busyTmdbKey, setBusyTmdbKey] = useState<string | null>(null);
  const [addedTmdbKeys, setAddedTmdbKeys] = useState<Record<string, boolean>>({});
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const localSeqRef = useRef(0);
  const tmdbSeqRef = useRef(0);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setLibraryMatches([]);
      setTmdbMatches([]);
      setMemberMatches([]);
      setAddedTmdbKeys({});
      setActiveIndex(0);
    }
  }, [open]);

  const navDestinations = useMemo(() => {
    const base = [
      { to: "/", label: t("nav.home"), icon: Home },
      { to: "/discover", label: t("nav.discover"), icon: Compass },
      { to: "/library", label: t("nav.library"), icon: Library },
      { to: "/collections", label: t("nav.collections"), icon: FolderHeart },
      { to: "/history", label: t("nav.history"), icon: Clock },
      { to: "/calendar", label: t("nav.calendar"), icon: Calendar },
      { to: "/statistics", label: t("nav.statistics"), icon: BarChart3 },
      { to: "/community", label: t("nav.community"), icon: Users },
      { to: "/plugins", label: t("nav.plugins"), icon: Puzzle },
      { to: "/profile", label: t("nav.profile"), icon: User },
      { to: "/settings", label: t("nav.settings"), icon: Settings },
    ];
    if (user && isAdminRole(user.role)) {
      base.push({ to: "/admin", label: t("nav.admin"), icon: Shield });
    }
    return base;
  }, [t, user]);

  const jumpTo = useCallback(
    (path: string) => {
      onClose();
      navigate(path);
    },
    [navigate, onClose],
  );

  const quickPreferences = useMemo(() => {
    const items: Array<{
      id: string;
      label: string;
      icon: typeof Globe;
      onSelect: () => void;
    }> = [];

    for (const loc of availableLocales) {
      if (loc.code === locale) continue;
      items.push({
        id: `pref-lang-${loc.code}`,
        label: t("commandPalette.switchLanguageTo", { language: loc.label }),
        icon: Globe,
        onSelect: () => {
          const nextLocale = loc.code as SupportedLocale;
          setLocale(nextLocale);
          notify(t("settings.languageUpdated", { language: loc.label }), "success");
          void apiClient
            .updateMyProfile({ locale: nextLocale })
            .then((updated) => setUserProfile(updated))
            .catch(() => undefined);
          onClose();
        },
      });
    }

    items.push(
      {
        id: "pref-notifications",
        label: t("commandPalette.openNotificationSettings"),
        icon: Bell,
        onSelect: () => jumpTo("/settings?tab=notifications"),
      },
      {
        id: "pref-privacy",
        label: t("commandPalette.openPrivacySettings"),
        icon: Lock,
        onSelect: () => jumpTo("/settings?tab=privacy"),
      },
    );

    if (onOpenShortcuts) {
      items.push({
        id: "pref-shortcuts",
        label: t("commandPalette.keyboardShortcuts"),
        icon: Keyboard,
        onSelect: () => {
          onClose();
          onOpenShortcuts();
        },
      });
    }

    return items;
  }, [
    availableLocales,
    locale,
    t,
    setLocale,
    notify,
    setUserProfile,
    onClose,
    jumpTo,
    onOpenShortcuts,
  ]);

  const filteredNav = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return navDestinations;
    return navDestinations.filter((item) => item.label.toLowerCase().includes(q));
  }, [navDestinations, query]);

  const filteredPrefs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return quickPreferences;
    return quickPreferences.filter((item) => item.label.toLowerCase().includes(q));
  }, [quickPreferences, query]);

  // Fast local search: Library + Community Members (180ms debounce)
  const searchLocalAndMembers = useCallback(async (q: string) => {
    const seq = ++localSeqRef.current;
    const trimmed = q.trim();
    if (trimmed.length < 2) {
      setLibraryMatches([]);
      setMemberMatches([]);
      setSearchingLibrary(false);
      setSearchingMembers(false);
      return;
    }
    setSearchingLibrary(true);
    setSearchingMembers(true);
    try {
      const [libRes, memRes] = await Promise.all([
        apiClient.listLibrary({ q: trimmed, pageSize: 5 }).catch(() => ({ items: [] })),
        apiClient.listCommunityMembers(trimmed).catch(() => ({ items: [] })),
      ]);
      if (seq !== localSeqRef.current) return;
      hydrateLibraryEntries(libRes.items);
      const topMembers = memRes.items.slice(0, 3);
      hydrateMemberRelations(topMembers);
      setLibraryMatches(libRes.items);
      setMemberMatches(topMembers);
      if (libRes.items.length > 0) {
        setActiveIndex(0);
      }
    } finally {
      if (seq === localSeqRef.current) {
        setSearchingLibrary(false);
        setSearchingMembers(false);
      }
    }
  }, []);

  // Slightly longer debounce (320ms) for TMDB catalog search to protect rate limits
  const searchTmdb = useCallback(async (q: string) => {
    const seq = ++tmdbSeqRef.current;
    const trimmed = q.trim();
    if (trimmed.length < 2) {
      setTmdbMatches([]);
      setSearchingTmdb(false);
      return;
    }
    setSearchingTmdb(true);
    try {
      const res = await apiClient.searchDiscover({ q: trimmed, type: "all", page: 1 });
      if (seq !== tmdbSeqRef.current) return;
      setTmdbMatches(res.items.slice(0, 6));
    } catch {
      if (seq !== tmdbSeqRef.current) return;
      setTmdbMatches([]);
    } finally {
      if (seq === tmdbSeqRef.current) {
        setSearchingTmdb(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const localTimer = window.setTimeout(() => {
      void searchLocalAndMembers(query);
    }, 180);
    const tmdbTimer = window.setTimeout(() => {
      void searchTmdb(query);
    }, 320);
    return () => {
      window.clearTimeout(localTimer);
      window.clearTimeout(tmdbTimer);
    };
  }, [open, query, searchLocalAndMembers, searchTmdb]);

  const reconciledLibrary = useMemo(() => {
    void mediaStoreVersion;
    return applyStoreOverlayToEntries(libraryMatches);
  }, [libraryMatches, mediaStoreVersion]);

  const libraryMediaIds = useMemo(
    () => new Set(reconciledLibrary.map((entry) => entry.mediaItemId)),
    [reconciledLibrary],
  );

  // Deduplicate TMDB matches against titles already displayed in "In Your Library"
  const visibleTmdbMatches = useMemo(
    () =>
      tmdbMatches
        .filter((item) => !item.localMediaItemId || !libraryMediaIds.has(item.localMediaItemId))
        .slice(0, 4),
    [tmdbMatches, libraryMediaIds],
  );

  const reconciledMembers = useMemo(() => {
    void mediaStoreVersion;
    return memberMatches.map((m) => {
      const cached = getCachedMemberRelation(m.id);
      return cached ? { ...m, ...cached } : m;
    });
  }, [memberMatches, mediaStoreVersion]);

  const handleQuickCompleteLibrary = async (entry: LibraryEntry) => {
    const title = entry.mediaItem?.title ?? t("common.untitled");
    const rollback = patchLibraryEntryOptimistic(entry, {
      status: "completed",
      inWatchlist: false,
    });
    try {
      const updated = await apiClient.updateLibraryEntry(entry.id, {
        status: "completed",
        inWatchlist: false,
      });
      upsertLibraryEntry(updated);
      notify(t("home.titleMarkedCompletedToast", { title }), "success");
    } catch (err) {
      rollback();
      notify(formatApiError(err, t("errors.INTERNAL_ERROR")), "error");
    }
  };

  const handleQuickAddTmdb = async (item: DiscoverItem) => {
    const key = `${item.mediaType}:${item.tmdbId}`;
    setBusyTmdbKey(key);
    try {
      let mediaItemId = item.localMediaItemId;
      if (!mediaItemId) {
        const imported =
          item.mediaType === "tv_show"
            ? await apiClient.importTmdbTvShow(item.tmdbId)
            : await apiClient.importTmdbMovie(item.tmdbId);
        mediaItemId = imported.item.id;
      }
      const preset = getQuickAddStatusPreset();
      const payload = quickAddPresetToPayload(preset);
      const entry = await apiClient.addLibraryEntry({
        mediaItemId,
        status: payload.status,
        inWatchlist: payload.inWatchlist,
      });
      upsertLibraryEntry(entry);
      setAddedTmdbKeys((prev) => ({ ...prev, [key]: true }));
      notify(
        preset === "watchlist"
          ? t("quickAdd.addedToWatchlistTitleToast", { title: item.title })
          : t("quickAdd.addedWithStatusToast", {
              title: item.title,
              status: t(LIBRARY_STATUS_I18N_KEY[payload.status]),
            }),
        "success",
      );
    } catch (err) {
      notify(formatApiError(err, t("quickAdd.addTitleFailed")), "error");
    } finally {
      setBusyTmdbKey(null);
    }
  };

  const handleQuickToggleFollow = async (member: CommunityMemberSummary) => {
    const isUnfollowing = Boolean(member.isFollowing || member.followPending);
    const rollback = patchMemberRelationOptimistic(
      member.id,
      {
        isFollowing: member.isFollowing,
        followPending: Boolean(member.followPending),
        isFriend: member.isFriend,
      },
      {
        isFollowing: !isUnfollowing,
        followPending: false,
        isFriend: !isUnfollowing && member.isFollowedBy,
      },
    );
    setBusyMemberId(member.id);
    try {
      if (isUnfollowing) {
        await apiClient.unfollowUser(member.id);
      } else {
        await apiClient.followUser(member.id);
      }
    } catch (err) {
      rollback();
      notify(formatApiError(err, t("profile.actionFailed")), "error");
    } finally {
      setBusyMemberId(null);
    }
  };

  const hasQuery = query.trim().length >= 2;
  const hasAnySearchResults =
    reconciledLibrary.length > 0 || visibleTmdbMatches.length > 0 || reconciledMembers.length > 0;

  const flatOptions = useMemo<PaletteOption[]>(() => {
    const opts: PaletteOption[] = [];
    const quickAddOpt: PaletteOption = {
      id: "quick-add",
      onSelect: () => {
        const q = query.trim();
        onClose();
        onOpenQuickAdd(q);
      },
    };

    if (hasQuery) {
      for (const entry of reconciledLibrary) {
        opts.push({
          id: `lib-${entry.id}`,
          onSelect: () => jumpTo(mediaDetailPath(entry.mediaItemId, entry.mediaItem?.mediaType)),
        });
      }
      for (const item of visibleTmdbMatches) {
        const targetHref =
          item.mediaType === "tv_show"
            ? item.localMediaItemId
              ? `/tv/${item.localMediaItemId}`
              : `/tv/tmdb/${item.tmdbId}`
            : item.localMediaItemId
              ? `/movies/${item.localMediaItemId}`
              : `/movies/tmdb/${item.tmdbId}`;
        opts.push({
          id: `tmdb-${item.mediaType}-${item.tmdbId}`,
          onSelect: () => jumpTo(targetHref),
        });
      }
      for (const member of reconciledMembers) {
        opts.push({
          id: `member-${member.id}`,
          onSelect: () => jumpTo(`/u/${encodeURIComponent(member.username)}`),
        });
      }
      opts.push(quickAddOpt);
    } else {
      opts.push(quickAddOpt);
    }

    for (const pref of filteredPrefs) {
      opts.push({
        id: pref.id,
        onSelect: pref.onSelect,
      });
    }

    for (const item of filteredNav) {
      opts.push({
        id: `nav-${item.to}`,
        onSelect: () => jumpTo(item.to),
      });
    }
    return opts;
  }, [
    filteredNav,
    filteredPrefs,
    hasQuery,
    jumpTo,
    onClose,
    onOpenQuickAdd,
    query,
    reconciledLibrary,
    reconciledMembers,
    visibleTmdbMatches,
  ]);

  const optionIndexById = useMemo(() => {
    const map = new Map<string, number>();
    for (let idx = 0; idx < flatOptions.length; idx += 1) {
      const opt = flatOptions[idx];
      if (opt) map.set(opt.id, idx);
    }
    return map;
  }, [flatOptions]);

  const safeActiveIndex =
    flatOptions.length > 0 ? Math.min(activeIndex, flatOptions.length - 1) : 0;

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (flatOptions.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % flatOptions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatOptions.length) % flatOptions.length);
    } else if (event.key === "Enter") {
      const target = flatOptions[safeActiveIndex];
      if (target) {
        event.preventDefault();
        target.onSelect();
      }
    }
  };

  const activeId = flatOptions[safeActiveIndex]?.id ?? "";
  const activePreset = getQuickAddStatusPreset();
  const quickAddPresetLabel =
    activePreset === "watchlist"
      ? t("quickAdd.addToWatchlist")
      : t(LIBRARY_STATUS_I18N_KEY[quickAddPresetToPayload(activePreset).status]);

  return (
    <Dialog open={open} onClose={onClose} title={t("commandPalette.title")}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Keyboard navigation container for command palette */}
      <div className="space-y-4" onKeyDown={handleKeyDown}>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <Input
            data-autofocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder={t("commandPalette.placeholder")}
            aria-label={t("commandPalette.placeholder")}
            className="pl-10"
          />
        </div>

        <div className="max-h-[56vh] space-y-4 overflow-y-auto overscroll-contain pr-1">
          {/* 1. Local Library Results (always first when searching!) */}
          {hasQuery && (searchingLibrary || reconciledLibrary.length > 0) && (
            <div className="space-y-1.5">
              <div className="px-2 text-[11px] font-medium text-ink-muted">
                {t("commandPalette.inYourLibrary")}
              </div>
              {searchingLibrary && reconciledLibrary.length === 0 ? (
                <div className="space-y-1.5 px-1">
                  <Skeleton className="h-12 w-full rounded-xl" />
                  <Skeleton className="h-12 w-full rounded-xl" />
                </div>
              ) : (
                reconciledLibrary.map((entry) => {
                  const optionId = `lib-${entry.id}`;
                  const optionIndex = optionIndexById.get(optionId) ?? 0;
                  const isSelected = activeId === optionId;
                  return (
                    <div
                      key={entry.id}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-colors",
                        isSelected
                          ? "bg-accent/14 text-ink ring-1 ring-inset ring-accent/35"
                          : "hover:bg-surface-hover",
                      )}
                    >
                      <button
                        type="button"
                        onMouseEnter={() => setActiveIndex(optionIndex)}
                        onClick={() =>
                          jumpTo(mediaDetailPath(entry.mediaItemId, entry.mediaItem?.mediaType))
                        }
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left focus-visible:outline-none"
                      >
                        <div className="w-8 shrink-0">
                          <MediaPoster
                            src={entry.mediaItem?.posterUrl}
                            alt={entry.mediaItem?.title ?? "Poster"}
                            size="compact"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-ink">
                            {entry.mediaItem?.title ?? t("common.untitled")}
                          </div>
                          <div className="flex items-center gap-2 text-xs text-ink-muted">
                            <span>
                              {entry.mediaItem?.mediaType === "tv_show"
                                ? t("common.tvShow")
                                : entry.mediaItem?.mediaType === "movie"
                                  ? t("common.movie")
                                  : ""}
                            </span>
                            {entry.rating !== null && (
                              <span className="inline-flex items-center gap-0.5 font-medium text-ink-subtle tabular-nums">
                                <Star className="h-3 w-3 fill-state-amber text-state-amber" />
                                {formatNumber(entry.rating, {
                                  minimumFractionDigits: 1,
                                  maximumFractionDigits: 1,
                                })}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {entry.status !== "completed" && (
                          <button
                            type="button"
                            title={t("discover.markCompleted")}
                            aria-label={`${t("discover.markCompleted")} ${entry.mediaItem?.title ?? ""}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleQuickCompleteLibrary(entry);
                            }}
                            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-ink/[0.1] bg-canvas-subtle px-2 text-[11px] font-medium text-ink-secondary transition-colors hover:border-state-emerald/40 hover:text-state-emerald"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            <span className="hidden sm:inline">
                              {t("commandPalette.markCompletedQuick")}
                            </span>
                          </button>
                        )}
                        <Badge variant="neutral">
                          {LIBRARY_STATUS_I18N_KEY[entry.status]
                            ? t(LIBRARY_STATUS_I18N_KEY[entry.status])
                            : entry.status}
                        </Badge>
                        {isSelected && (
                          <CornerDownLeft className="hidden h-3.5 w-3.5 text-accent-hover sm:block" />
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* 2. Unified Inline TMDB Catalog Results (1-click Add without a second modal!) */}
          {hasQuery && (searchingTmdb || visibleTmdbMatches.length > 0) && (
            <div className="space-y-1.5">
              <div className="px-2 text-[11px] font-medium text-ink-muted">
                {t("commandPalette.tmdbCatalog")}
              </div>
              {searchingTmdb && visibleTmdbMatches.length === 0 ? (
                <div className="space-y-1.5 px-1">
                  <Skeleton className="h-12 w-full rounded-xl" />
                </div>
              ) : (
                visibleTmdbMatches.map((item) => {
                  const key = `${item.mediaType}:${item.tmdbId}`;
                  const optionId = `tmdb-${item.mediaType}-${item.tmdbId}`;
                  const optionIndex = optionIndexById.get(optionId) ?? 0;
                  const isSelected = activeId === optionId;
                  const isAdded = Boolean(addedTmdbKeys[key]);
                  const isBusy = busyTmdbKey === key;
                  const year = formatReleaseYear(item.releaseDate);
                  const targetHref =
                    item.mediaType === "tv_show"
                      ? item.localMediaItemId
                        ? `/tv/${item.localMediaItemId}`
                        : `/tv/tmdb/${item.tmdbId}`
                      : item.localMediaItemId
                        ? `/movies/${item.localMediaItemId}`
                        : `/movies/tmdb/${item.tmdbId}`;

                  return (
                    <div
                      key={key}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-colors",
                        isSelected
                          ? "bg-accent/14 text-ink ring-1 ring-inset ring-accent/35"
                          : "hover:bg-surface-hover",
                      )}
                    >
                      <button
                        type="button"
                        onMouseEnter={() => setActiveIndex(optionIndex)}
                        onClick={() => jumpTo(targetHref)}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left focus-visible:outline-none"
                      >
                        <div className="w-8 shrink-0">
                          <MediaPoster
                            src={item.posterUrl}
                            alt={item.title}
                            mediaType={item.mediaType}
                            size="compact"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-ink">{item.title}</div>
                          <div className="flex items-center gap-1.5 text-xs text-ink-muted tabular-nums">
                            {item.mediaType === "tv_show" ? (
                              <Tv className="h-3 w-3 shrink-0" />
                            ) : (
                              <Film className="h-3 w-3 shrink-0" />
                            )}
                            <span>
                              {item.mediaType === "tv_show"
                                ? t("common.tvShow")
                                : t("common.movie")}
                            </span>
                            {year && <span>· {year}</span>}
                          </div>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {isAdded ? (
                          <Badge variant="success">
                            <Check className="h-3 w-3" />
                            {t("quickAdd.added")}
                          </Badge>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={isBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleQuickAddTmdb(item);
                            }}
                            className="min-h-8 px-2.5 text-xs sm:min-h-7"
                          >
                            <BookmarkPlus className="h-3.5 w-3.5" />
                            <span>{quickAddPresetLabel}</span>
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* 3. Community Members Search Results (with 1-click Follow/Unfollow) */}
          {hasQuery && !searchingMembers && reconciledMembers.length > 0 && (
            <div className="space-y-1.5">
              <div className="px-2 text-[11px] font-medium text-ink-muted">
                {t("commandPalette.communityMembers")}
              </div>
              {reconciledMembers.map((member) => {
                const optionId = `member-${member.id}`;
                const optionIndex = optionIndexById.get(optionId) ?? 0;
                const isSelected = activeId === optionId;
                const isSelf = user?.id === member.id;
                return (
                  <div
                    key={member.id}
                    className={cn(
                      "flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-colors",
                      isSelected
                        ? "bg-accent/14 text-ink ring-1 ring-inset ring-accent/35"
                        : "hover:bg-surface-hover",
                    )}
                  >
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIndex(optionIndex)}
                      onClick={() => jumpTo(`/u/${encodeURIComponent(member.username)}`)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left focus-visible:outline-none"
                    >
                      <Avatar
                        src={member.avatarUrl}
                        name={member.displayName ?? member.username}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-ink">
                          {member.displayName ?? member.username}
                        </div>
                        <div className="truncate text-xs text-ink-muted">@{member.username}</div>
                      </div>
                    </button>
                    {!isSelf && (
                      <Button
                        type="button"
                        size="sm"
                        variant={member.isFollowing ? "subtle" : "secondary"}
                        disabled={busyMemberId === member.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleQuickToggleFollow(member);
                        }}
                        className="min-h-8 px-2.5 text-xs sm:min-h-7"
                      >
                        {member.isFollowing ? (
                          <>
                            <UserCheck className="h-3.5 w-3.5" />
                            {t("profile.followingBtn")}
                          </>
                        ) : (
                          <>
                            <UserPlus className="h-3.5 w-3.5" />
                            {member.followPending
                              ? t("profile.requestedBtn")
                              : t("profile.followBtn")}
                          </>
                        )}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Quick Add Action (primary when empty query, compact "More results" link when inline results exist) */}
          <div className="space-y-1.5">
            {!hasQuery && (
              <div className="px-2 text-[11px] font-medium text-ink-muted">
                {t("commandPalette.actions")}
              </div>
            )}
            <button
              type="button"
              onMouseEnter={() => setActiveIndex(optionIndexById.get("quick-add") ?? 0)}
              onClick={() => {
                const q = query.trim();
                onClose();
                onOpenQuickAdd(q);
              }}
              className={cn(
                "flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left text-sm font-medium transition-colors",
                activeId === "quick-add"
                  ? "border-accent/45 bg-accent/16 text-ink"
                  : "border-accent/20 bg-accent/8 text-ink-subtle hover:bg-accent/14 hover:text-ink",
              )}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Plus className="h-4 w-4 shrink-0 text-accent-hover" />
                <span className="truncate">
                  {hasQuery
                    ? hasAnySearchResults
                      ? t("commandPalette.seeAllInQuickAdd")
                      : `${t("commandPalette.searchProvidersFor")} “${query.trim()}”`
                    : t("quickAdd.title")}
                </span>
              </span>
              {activeId === "quick-add" && (
                <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-accent-hover" />
              )}
            </button>
          </div>

          {/* Quick Preferences (Language, Notifications, Privacy, Shortcuts) */}
          {filteredPrefs.length > 0 && (
            <div className="space-y-1.5">
              <div className="px-2 text-[11px] font-medium text-ink-muted">
                {t("commandPalette.preferences")}
              </div>
              <div className="grid gap-1 sm:grid-cols-2">
                {filteredPrefs.map((pref) => {
                  const Icon = pref.icon;
                  const optionIndex = optionIndexById.get(pref.id) ?? 0;
                  const isSelected = activeId === pref.id;
                  return (
                    <button
                      key={pref.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(optionIndex)}
                      onClick={pref.onSelect}
                      className={cn(
                        "flex cursor-pointer items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors",
                        isSelected
                          ? "bg-accent/14 text-ink ring-1 ring-inset ring-accent/35"
                          : "text-ink-secondary hover:bg-surface-hover hover:text-ink",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon
                          className={cn(
                            "h-4 w-4 shrink-0",
                            isSelected ? "text-accent-hover" : "text-ink-muted",
                          )}
                        />
                        <span className="truncate">{pref.label}</span>
                      </span>
                      {isSelected && (
                        <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-accent-hover" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Go To Navigation */}
          {filteredNav.length > 0 && (
            <div className="space-y-1.5">
              <div className="px-2 text-[11px] font-medium text-ink-muted">
                {t("commandPalette.goTo")}
              </div>
              <div className="grid gap-1 sm:grid-cols-2">
                {filteredNav.map((item) => {
                  const Icon = item.icon;
                  const optionId = `nav-${item.to}`;
                  const optionIndex = optionIndexById.get(optionId) ?? 0;
                  const isSelected = activeId === optionId;
                  return (
                    <button
                      key={item.to}
                      type="button"
                      onMouseEnter={() => setActiveIndex(optionIndex)}
                      onClick={() => jumpTo(item.to)}
                      className={cn(
                        "flex cursor-pointer items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors",
                        isSelected
                          ? "bg-accent/14 text-ink ring-1 ring-inset ring-accent/35"
                          : "text-ink-secondary hover:bg-surface-hover hover:text-ink",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon
                          className={cn(
                            "h-4 w-4 shrink-0",
                            isSelected ? "text-accent-hover" : "text-ink-muted",
                          )}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {isSelected && (
                        <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-accent-hover" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="hidden items-center justify-between border-t border-ink/[0.08] pt-3 text-[11px] text-ink-muted sm:flex">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-ink/[0.12] bg-canvas-subtle px-1.5 py-0.5 font-sans text-[10px] text-ink-secondary">
                ↑↓
              </kbd>
              {t("commandPalette.navigateHint")}
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-ink/[0.12] bg-canvas-subtle px-1.5 py-0.5 font-sans text-[10px] text-ink-secondary">
                ↵
              </kbd>
              {t("commandPalette.openHint")}
            </span>
          </div>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-ink/[0.12] bg-canvas-subtle px-1.5 py-0.5 font-sans text-[10px] text-ink-secondary">
              Esc
            </kbd>
            {t("commandPalette.closeHint")}
          </span>
        </div>
      </div>
    </Dialog>
  );
}
