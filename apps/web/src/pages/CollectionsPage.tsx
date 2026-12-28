import { OryvenApiError } from "@oryven/api-client";
import type { CollectionSummary, LibraryEntry } from "@oryven/shared";
import {
  Badge,
  Button,
  buttonVariants,
  Checkbox,
  ContextMenu,
  Dialog,
  EmptyState,
  Input,
  Select,
  Skeleton,
  Textarea,
  useToast,
} from "@oryven/ui";
import {
  AlertCircle,
  Compass,
  Copy,
  ExternalLink,
  FolderHeart,
  Lock,
  Plus,
  Search,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MediaPoster } from "../components/media/MediaPoster.tsx";
import { useAuth } from "../contexts/AuthContext.tsx";
import { useI18n } from "../i18n/I18nContext.tsx";
import { apiClient } from "../lib/api.ts";
import { formatDisplayDate, normalizeDisplayMediaType } from "../lib/media.ts";
import { useRealtimeRefresh } from "../realtime/RealtimeContext.tsx";

export function CollectionsPage() {
  const { markSessionExpired } = useAuth();
  const { t, formatApiError } = useI18n();
  const { notify } = useToast();
  const navigate = useNavigate();

  const [items, setItems] = useState<CollectionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<"private" | "friends" | "community">("private");
  const [creating, setCreating] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerItems, setPickerItems] = useState<LibraryEntry[]>([]);
  const [loadingPicker, setLoadingPicker] = useState(false);
  const [selectedMediaIds, setSelectedMediaIds] = useState<string[]>([]);

  const loadCollections = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
      }
      setError(null);
      try {
        const response = await apiClient.listCollections();
        setItems(response.items);
      } catch (err) {
        if (err instanceof OryvenApiError && err.status === 401) {
          markSessionExpired();
          return;
        }
        setError(formatApiError(err, t("detail.loadCollectionsFailed")));
      } finally {
        setLoading(false);
      }
    },
    [markSessionExpired, t, formatApiError],
  );

  useEffect(() => {
    void loadCollections();
  }, [loadCollections]);

  useEffect(() => {
    if (!createOpen) {
      setPickerQuery("");
      setSelectedMediaIds([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoadingPicker(true);
      void apiClient
        .listLibrary({
          q: pickerQuery.trim() || undefined,
          pageSize: 16,
          sort: "updated_desc",
        })
        .then((res) => {
          if (!cancelled) setPickerItems(res.items);
        })
        .catch(() => {
          if (!cancelled) setPickerItems([]);
        })
        .finally(() => {
          if (!cancelled) setLoadingPicker(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [createOpen, pickerQuery]);

  const toggleSelectedMediaId = (mediaItemId: string) => {
    setSelectedMediaIds((prev) =>
      prev.includes(mediaItemId) ? prev.filter((id) => id !== mediaItemId) : [...prev, mediaItemId],
    );
  };

  useRealtimeRefresh(
    ["collections"],
    useCallback(() => {
      void loadCollections(true);
    }, [loadCollections]),
  );

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      const created = await apiClient.createCollection({
        name: name.trim(),
        description: description.trim() ? description.trim() : null,
        visibility,
      });
      // Add selected initial titles sequentially to preserve user selection order
      for (const mediaItemId of selectedMediaIds) {
        try {
          await apiClient.addCollectionItem(created.id, { mediaItemId });
        } catch {
          // Ignore individual conflicts/errors and continue adding the rest
        }
      }
      setName("");
      setDescription("");
      setVisibility("private");
      setSelectedMediaIds([]);
      setCreateOpen(false);
      notify(t("collections.createdNamedToast", { name: created.name }), "success");
      navigate(`/collections/${created.id}`);
    } catch (err) {
      if (err instanceof OryvenApiError && err.status === 401) {
        markSessionExpired();
        return;
      }
      notify(formatApiError(err, t("detail.createCollectionFailed")), "error");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-7">
      <header className="flex flex-col justify-between gap-4 border-b border-ink/[0.09] pb-5 sm:flex-row sm:items-end">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            {t("collections.title")}
          </h1>
          <p className="text-sm text-ink-secondary">{t("collections.subtitle")}</p>
        </div>

        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          {t("collections.newCollection")}
        </Button>
      </header>

      {error && (
        <div
          role="alert"
          className="flex flex-col justify-between gap-3 rounded-xl border border-state-crimson/35 bg-state-crimson/10 p-4 text-sm text-state-crimson-pale sm:flex-row sm:items-center"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-state-crimson-soft" />
            <span>{error}</span>
          </div>
          <Button variant="secondary" size="sm" onClick={() => void loadCollections()}>
            {t("common.retry")}
          </Button>
        </div>
      )}

      {loading && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {["c1", "c2", "c3"].map((key) => (
            <Skeleton key={key} className="h-48 w-full rounded-xl" />
          ))}
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <EmptyState
          icon={<FolderHeart className="h-5 w-5" />}
          title={t("collections.emptyTitle")}
          description={t("collections.emptyDesc")}
          action={
            <div className="flex flex-wrap justify-center gap-2.5">
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" />
                {t("collections.createCollectionBtn")}
              </Button>
              <Link to="/discover" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                <Compass className="h-4 w-4" />
                {t("collections.browseDiscover")}
              </Link>
            </div>
          }
        />
      )}

      {!loading && items.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((collection) => (
            <ContextMenu
              key={collection.id}
              title={collection.name}
              items={[
                {
                  id: "open",
                  label: t("collections.openCollection"),
                  icon: <ExternalLink className="h-3.5 w-3.5" />,
                  onSelect: () => navigate(`/collections/${collection.id}`),
                },
                {
                  id: "copy",
                  label: t("collections.copyLink"),
                  icon: <Copy className="h-3.5 w-3.5" />,
                  onSelect: () => {
                    void navigator.clipboard.writeText(
                      `${window.location.origin}/collections/${collection.id}`,
                    );
                    notify(t("collections.linkCopied"), "success");
                  },
                },
              ]}
            >
              <Link
                to={`/collections/${collection.id}`}
                className="group flex h-full flex-col justify-between rounded-xl border border-ink/[0.09] bg-surface p-4 transition-colors hover:border-ink/[0.18] hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
              >
                <div className="space-y-3">
                  <div className="grid grid-cols-4 gap-2">
                    {[0, 1, 2, 3].map((slot) => {
                      const poster = collection.previewPosters[slot] ?? null;
                      return (
                        <div key={slot} className="overflow-hidden rounded-lg">
                          <MediaPoster src={poster} alt="" size="compact" />
                        </div>
                      );
                    })}
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="truncate text-base font-semibold text-ink group-hover:text-accent-hover">
                        {collection.name}
                      </h2>
                      <Badge variant="neutral">
                        <Lock className="h-2.5 w-2.5" />
                        {t("common.private")}
                      </Badge>
                    </div>
                    {collection.description && (
                      <p className="line-clamp-2 text-xs leading-relaxed text-ink-secondary">
                        {collection.description}
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-ink/[0.08] pt-3 text-xs text-ink-secondary tabular-nums">
                  <span>{t("collections.itemsCount", { count: collection.itemCount })}</span>
                  <span>{formatDisplayDate(collection.updatedAt)}</span>
                </div>
              </Link>
            </ContextMenu>
          ))}
        </div>
      )}

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t("collections.createModalTitle")}
        description={t("collections.createModalDesc")}
      >
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="collection-name" className="block text-xs font-medium text-ink-subtle">
              {t("collections.nameLabel")}
            </label>
            <Input
              id="collection-name"
              required
              maxLength={128}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("collections.namePlaceholder")}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="collection-description"
              className="block text-xs font-medium text-ink-subtle"
            >
              {t("collections.descriptionLabel")}
            </label>
            <Textarea
              id="collection-description"
              rows={3}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("collections.descriptionPlaceholder")}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="collection-visibility"
              className="block text-xs font-medium text-ink-subtle"
            >
              {t("reviewsSection.visibilityLabel")}
            </label>
            <Select
              id="collection-visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as "private" | "friends" | "community")}
            >
              <option value="private">{t("common.private")}</option>
              <option value="friends">{t("profile.friends")}</option>
              <option value="community">{t("community.title")}</option>
            </Select>
          </div>

          {/* Optional Multi-Select Initial Titles Picker */}
          <div className="space-y-2 border-t border-ink/[0.08] pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-ink-subtle">
                {t("collections.initialTitlesLabel")}
              </span>
              {selectedMediaIds.length > 0 && (
                <Badge variant="accent">
                  {t("collections.selectedTitlesCount", { count: selectedMediaIds.length })}
                </Badge>
              )}
            </div>
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              />
              <Input
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder={t("collections.searchTitlesPlaceholder")}
                aria-label={t("collections.searchTitlesPlaceholder")}
                className="h-9 pr-9 pl-8 text-xs"
              />
              {pickerQuery && (
                <button
                  type="button"
                  aria-label={t("common.clearSearch")}
                  onClick={() => setPickerQuery("")}
                  className="absolute top-1/2 right-1 inline-flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-ink-muted hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="max-h-40 space-y-1 overflow-y-auto overscroll-contain rounded-xl border border-ink/[0.08] bg-canvas-subtle p-1.5">
              {loadingPicker && pickerItems.length === 0 ? (
                <div className="space-y-1.5 p-1">
                  <Skeleton className="h-9 w-full rounded-lg" />
                  <Skeleton className="h-9 w-full rounded-lg" />
                </div>
              ) : pickerItems.length === 0 ? (
                <p className="px-2 py-3 text-center text-xs text-ink-muted">
                  {t("commandPalette.noLibraryMatches")}
                </p>
              ) : (
                pickerItems.map((entry) => {
                  const title = entry.mediaItem?.title ?? t("common.untitled");
                  const checked = selectedMediaIds.includes(entry.mediaItemId);
                  return (
                    <label
                      key={entry.id}
                      htmlFor={`create-col-pick-${entry.id}`}
                      className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs transition-colors hover:bg-surface-hover"
                    >
                      <Checkbox
                        id={`create-col-pick-${entry.id}`}
                        size="sm"
                        checked={checked}
                        onChange={() => toggleSelectedMediaId(entry.mediaItemId)}
                      />
                      <div className="w-6 shrink-0">
                        <MediaPoster
                          src={entry.mediaItem?.posterUrl}
                          alt={title}
                          mediaType={normalizeDisplayMediaType(entry.mediaItem?.mediaType)}
                          size="compact"
                        />
                      </div>
                      <span className="min-w-0 flex-1 truncate font-medium text-ink">{title}</span>
                      <span className="shrink-0 text-[11px] text-ink-muted">
                        {entry.mediaItem?.mediaType === "tv_show"
                          ? t("common.tvShow")
                          : t("common.movie")}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={creating || !name.trim()}>
              {creating
                ? t("common.saving")
                : selectedMediaIds.length > 0
                  ? t("collections.createWithCountBtn", { count: selectedMediaIds.length })
                  : t("collections.newCollection")}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
