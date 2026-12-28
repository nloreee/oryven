import type { DiscoverItem } from "@oryven/shared";
import { Button, cn, Dialog, Input, Skeleton, Tabs, useToast } from "@oryven/ui";
import {
  Bookmark,
  BookmarkPlus,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Film,
  PlayCircle,
  Search,
  Star,
  Tv,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useI18n } from "../../i18n/I18nContext.tsx";
import { apiClient } from "../../lib/api.ts";
import { formatReleaseYear, mediaDetailPath } from "../../lib/media.ts";
import { patchLibraryEntryOptimistic, upsertLibraryEntry } from "../../lib/mediaStore.ts";
import {
  getQuickAddStatusPreset,
  type QuickAddStatusPreset,
  quickAddPresetToPayload,
  setQuickAddStatusPreset,
} from "../../lib/uxPrefs.ts";
import { MediaPoster } from "./MediaPoster.tsx";

export interface QuickAddModalProps {
  open: boolean;
  onClose: () => void;
  initialQuery?: string;
  onAdded?: () => void;
}

type QuickAddFilter = "all" | "movie" | "tv_show";

interface AddedTitleState {
  id: string;
  entryId: string;
  mediaType: "movie" | "tv_show";
  rating: number | null;
}

export function QuickAddModal({ open, onClose, initialQuery = "", onAdded }: QuickAddModalProps) {
  const navigate = useNavigate();
  const { notify } = useToast();
  const { t, formatApiError } = useI18n();

  const [query, setQuery] = useState(initialQuery);
  const [filter, setFilter] = useState<QuickAddFilter>("all");
  const [statusPreset, setStatusPreset] = useState<QuickAddStatusPreset>(() =>
    getQuickAddStatusPreset(),
  );
  const [results, setResults] = useState<DiscoverItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [ratingBusyKey, setRatingBusyKey] = useState<string | null>(null);
  const [addedKeys, setAddedKeys] = useState<Record<string, AddedTitleState>>({});
  const searchSeqRef = useRef(0);

  useEffect(() => {
    if (open) {
      setQuery(initialQuery);
      setSearchError(null);
      setStatusPreset(getQuickAddStatusPreset());
    }
  }, [open, initialQuery]);

  const handleSelectPreset = (next: QuickAddStatusPreset) => {
    setStatusPreset(next);
    setQuickAddStatusPreset(next);
  };

  const presetLabel = (preset: QuickAddStatusPreset): string => {
    switch (preset) {
      case "watchlist":
        return t("quickAdd.addToWatchlist");
      case "in_progress":
        return t("common.inProgress");
      case "completed":
        return t("common.completed");
      case "planned":
        return t("common.planned");
    }
  };

  const runSearch = useCallback(
    async (q: string, type: QuickAddFilter) => {
      const seq = ++searchSeqRef.current;
      const trimmed = q.trim();
      if (trimmed.length < 2) {
        setResults([]);
        setSearchError(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      setSearchError(null);
      try {
        const res = await apiClient.searchDiscover({
          q: trimmed,
          type,
          page: 1,
        });
        if (seq !== searchSeqRef.current) return;
        setResults(res.items.slice(0, 12));
      } catch (err) {
        if (seq !== searchSeqRef.current) return;
        setResults([]);
        setSearchError(formatApiError(err, t("quickAdd.searchFailed")));
      } finally {
        if (seq === searchSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [t, formatApiError],
  );

  useEffect(() => {
    if (!open) return;
    const handle = window.setTimeout(() => {
      void runSearch(query, filter);
    }, 240);
    return () => window.clearTimeout(handle);
  }, [open, query, filter, runSearch]);

  const handleQuickAdd = async (item: DiscoverItem) => {
    const key = `${item.mediaType}:${item.tmdbId}`;
    setBusyKey(key);
    try {
      let mediaItemId = item.localMediaItemId;
      if (!mediaItemId) {
        if (item.mediaType === "tv_show") {
          const imported = await apiClient.importTmdbTvShow(item.tmdbId);
          mediaItemId = imported.item.id;
        } else {
          const imported = await apiClient.importTmdbMovie(item.tmdbId);
          mediaItemId = imported.item.id;
        }
      }
      const payload = quickAddPresetToPayload(statusPreset);
      const entry = await apiClient.addLibraryEntry({
        mediaItemId,
        status: payload.status,
        inWatchlist: payload.inWatchlist,
      });
      upsertLibraryEntry(entry);
      setAddedKeys((prev) => ({
        ...prev,
        [key]: {
          id: mediaItemId,
          entryId: entry.id,
          mediaType: item.mediaType,
          rating: entry.rating ?? null,
        },
      }));
      notify(
        statusPreset === "watchlist"
          ? t("quickAdd.addedToWatchlistTitleToast", { title: item.title })
          : t("quickAdd.addedWithStatusToast", {
              title: item.title,
              status: presetLabel(statusPreset),
            }),
        "success",
      );
      onAdded?.();
    } catch (err) {
      notify(formatApiError(err, t("quickAdd.addTitleFailed")), "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleQuickRate = async (item: DiscoverItem, value: number) => {
    const key = `${item.mediaType}:${item.tmdbId}`;
    const added = addedKeys[key];
    if (!added) return;
    const nextRating = added.rating === value ? null : value;
    const prevRating = added.rating;
    const rollbackStore = patchLibraryEntryOptimistic(added.entryId, { rating: nextRating });
    setAddedKeys((prev) => ({
      ...prev,
      [key]: { ...added, rating: nextRating },
    }));
    setRatingBusyKey(key);
    try {
      await apiClient.updateLibraryEntry(added.entryId, { rating: nextRating });
      notify(
        nextRating !== null
          ? t("quickAdd.ratingSavedToast", { title: item.title, rating: nextRating })
          : t("detail.ratingClearedToast"),
        "success",
      );
      onAdded?.();
    } catch (err) {
      rollbackStore();
      setAddedKeys((prev) => ({
        ...prev,
        [key]: { ...added, rating: prevRating },
      }));
      notify(formatApiError(err, t("detail.saveRatingFailed")), "error");
    } finally {
      setRatingBusyKey(null);
    }
  };

  const handleOpenDetail = (item: DiscoverItem) => {
    const key = `${item.mediaType}:${item.tmdbId}`;
    const existing = addedKeys[key];
    if (existing) {
      onClose();
      navigate(mediaDetailPath(existing.id, existing.mediaType));
      return;
    }
    if (item.localMediaItemId) {
      onClose();
      navigate(mediaDetailPath(item.localMediaItemId, item.mediaType));
      return;
    }
    const targetPath =
      item.mediaType === "tv_show" ? `/tv/tmdb/${item.tmdbId}` : `/movies/tmdb/${item.tmdbId}`;
    onClose();
    navigate(targetPath);
  };

  const presetOptions: Array<{
    value: QuickAddStatusPreset;
    label: string;
    icon: typeof Bookmark;
  }> = [
    { value: "watchlist", label: t("quickAdd.addToWatchlist"), icon: Bookmark },
    { value: "in_progress", label: t("common.inProgress"), icon: PlayCircle },
    { value: "completed", label: t("common.completed"), icon: CheckCircle2 },
    { value: "planned", label: t("common.planned"), icon: Clock },
  ];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("quickAdd.title")}
      description={t("quickAdd.subtitle")}
    >
      <div className="space-y-3.5">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
          />
          <Input
            data-autofocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("quickAdd.searchPlaceholder")}
            aria-label={t("quickAdd.searchPlaceholder")}
            className="pr-11 pl-9"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={t("common.clearSearch")}
              className="absolute top-1/2 right-1 inline-flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-ink/[0.07] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Tabs
            ariaLabel={t("quickAdd.filterMediaTypeAria")}
            value={filter}
            onChange={setFilter}
            items={[
              { value: "all", label: t("common.all") },
              { value: "movie", label: t("common.movies") },
              { value: "tv_show", label: t("common.tvShows") },
            ]}
          />
        </div>

        {/* Smart Default Status Preset Picker (remembers last chosen status) */}
        <fieldset
          aria-label={t("quickAdd.statusPresetAria")}
          className="flex flex-wrap items-center gap-1.5 border-0 p-0"
        >
          {presetOptions.map(({ value, label, icon: Icon }) => {
            const active = statusPreset === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectPreset(value)}
                className={cn(
                  "inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:min-h-7",
                  active
                    ? "border-accent/55 bg-accent/16 text-accent-hover"
                    : "border-ink/[0.09] bg-canvas-subtle text-ink-secondary hover:border-ink/[0.18] hover:text-ink",
                )}
              >
                <Icon aria-hidden="true" className="h-3 w-3 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </fieldset>

        <div aria-live="polite" className="max-h-[48vh] space-y-2 overflow-y-auto pr-1">
          {loading ? (
            <div className="space-y-2">
              {["qa1", "qa2", "qa3", "qa4"].map((sk) => (
                <Skeleton key={sk} className="h-16 w-full rounded-xl" />
              ))}
            </div>
          ) : searchError ? (
            <div
              role="alert"
              className="flex flex-col items-center gap-2 rounded-xl border border-state-crimson/35 bg-state-crimson/10 px-4 py-6 text-center text-xs text-state-crimson-pale"
            >
              <span>{searchError}</span>
              <Button size="sm" variant="secondary" onClick={() => void runSearch(query, filter)}>
                {t("common.retry")}
              </Button>
            </div>
          ) : query.trim().length < 2 ? (
            <div className="rounded-xl border border-dashed border-ink/[0.12] px-4 py-8 text-center text-xs text-ink-muted">
              {t("quickAdd.emptyHint")}
            </div>
          ) : results.length === 0 ? (
            <div className="rounded-xl border border-dashed border-ink/[0.12] px-4 py-8 text-center text-xs text-ink-muted">
              {t("quickAdd.noResults")}
            </div>
          ) : (
            results.map((item) => {
              const key = `${item.mediaType}:${item.tmdbId}`;
              const added = addedKeys[key];
              const isAdded = Boolean(added);
              const isBusy = busyKey === key;
              const isRatingBusy = ratingBusyKey === key;
              const year = formatReleaseYear(item.releaseDate);
              return (
                <div
                  key={key}
                  className="space-y-2 rounded-xl border border-ink/[0.08] bg-canvas-subtle p-2.5 transition-colors hover:border-ink/[0.16]"
                >
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => handleOpenDetail(item)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <div className="w-10 shrink-0">
                        <MediaPoster
                          src={item.posterUrl}
                          alt={item.title}
                          mediaType={item.mediaType}
                          size="compact"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-ink">{item.title}</div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-muted">
                          {item.mediaType === "tv_show" ? (
                            <Tv aria-hidden="true" className="h-3 w-3 shrink-0" />
                          ) : (
                            <Film aria-hidden="true" className="h-3 w-3 shrink-0" />
                          )}
                          <span>
                            {item.mediaType === "tv_show" ? t("common.tvShow") : t("common.movie")}
                          </span>
                          {year && <span className="tabular-nums">· {year}</span>}
                          {item.localMediaItemId && !isAdded && (
                            <span className="text-[11px] text-ink-secondary">
                              · {t("detail.catalogBadge")}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {isAdded ? (
                        <Button size="sm" variant="subtle" onClick={() => handleOpenDetail(item)}>
                          <Check aria-hidden="true" className="h-3.5 w-3.5 text-state-emerald" />
                          {t("quickAdd.added")}
                        </Button>
                      ) : (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={isBusy}
                            onClick={() => void handleQuickAdd(item)}
                          >
                            <BookmarkPlus aria-hidden="true" className="h-3.5 w-3.5" />
                            {presetLabel(statusPreset)}
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            disabled={isBusy}
                            onClick={() => handleOpenDetail(item)}
                            aria-label={t("quickAdd.openDetail")}
                            title={t("quickAdd.openDetail")}
                          >
                            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Inline 1-tap rating strip immediately after adding */}
                  {added && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink/[0.06] pt-2">
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-secondary">
                        <Star
                          aria-hidden="true"
                          className={cn(
                            "h-3 w-3",
                            added.rating !== null
                              ? "fill-state-amber text-state-amber"
                              : "text-ink-muted",
                          )}
                        />
                        {t("quickAdd.rateQuickly")}
                      </span>
                      <div className="flex flex-wrap items-center gap-1">
                        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((val) => {
                          const active = added.rating !== null && Math.round(added.rating) === val;
                          return (
                            <button
                              key={val}
                              type="button"
                              disabled={isRatingBusy}
                              aria-label={`${val} / 10`}
                              aria-pressed={active}
                              onClick={() => void handleQuickRate(item, val)}
                              className={cn(
                                "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border text-[11px] font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:h-6 sm:w-6",
                                active
                                  ? "border-state-amber/60 bg-state-amber/20 text-ink"
                                  : "border-ink/[0.09] bg-surface text-ink-secondary hover:border-ink/25 hover:text-ink",
                              )}
                            >
                              {val}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </Dialog>
  );
}
