import { OryvenApiError } from "@oryven/api-client";
import type {
  CommunityFeedItem,
  CommunityFeedKindFilter,
  CommunityFeedScope,
  CommunityMemberSummary,
  ModerationTargetType,
  SocialComment,
} from "@oryven/shared";
import {
  Avatar,
  Badge,
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ContextMenu,
  DropdownItem,
  DropdownMenu,
  DropdownSeparator,
  EmptyState,
  Input,
  Select,
  Skeleton,
  Tabs,
  useToast,
} from "@oryven/ui";
import {
  Activity,
  AlertCircle,
  Ban,
  Bell,
  BellRing,
  BookOpen,
  Copy,
  ExternalLink,
  Eye,
  Flag,
  FolderOpen,
  Heart,
  MessageSquare,
  MoreHorizontal,
  Search,
  Send,
  Shield,
  Sparkles,
  Star,
  UserCheck,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ReportDialog } from "../components/community/ReportDialog.tsx";
import { CreateReminderModal } from "../components/notifications/CreateReminderModal.tsx";
import { useAuth } from "../contexts/AuthContext.tsx";
import { useActiveReminders } from "../hooks/useActiveReminders.ts";
import { useI18n } from "../i18n/I18nContext.tsx";
import { apiClient } from "../lib/api.ts";
import { formatDisplayDate, formatEpisodeCode, mediaDetailPath } from "../lib/media.ts";
import {
  getCachedMemberRelation,
  hydrateMemberRelations,
  patchMemberRelationOptimistic,
  useMediaStoreVersion,
} from "../lib/mediaStore.ts";
import { useRealtimeRefresh } from "../realtime/RealtimeContext.tsx";

type CommunityTab = "feed" | "members";

export function CommunityPage() {
  const { markSessionExpired } = useAuth();
  const { t, formatNumber, formatApiError } = useI18n();
  const { notify } = useToast();
  const navigate = useNavigate();
  const { hasReminderForMedia } = useActiveReminders();
  const mediaStoreVersion = useMediaStoreVersion();
  const [reminderTarget, setReminderTarget] = useState<{
    mediaItemId: string;
    mediaType: "movie" | "tv_show";
    title: string;
  } | null>(null);

  const [activeTab, setActiveTab] = useState<CommunityTab>("feed");
  const [feedMode, setFeedMode] = useState<"chronological" | "ranked">("chronological");
  const [feedScope, setFeedScope] = useState<CommunityFeedScope>("discover");
  const [feedKind, setFeedKind] = useState<CommunityFeedKindFilter>("all");
  const [feedItems, setFeedItems] = useState<CommunityFeedItem[]>([]);
  const [feedRawOffset, setFeedRawOffset] = useState(0);
  const [feedHasMore, setFeedHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [revealedSpoilers, setRevealedSpoilers] = useState<Record<string, boolean>>({});
  const [members, setMembers] = useState<CommunityMemberSummary[]>([]);
  const [memberQuery, setMemberQuery] = useState("");
  const [debouncedMemberQuery, setDebouncedMemberQuery] = useState("");
  const [requests, setRequests] = useState<{
    followRequests: Array<{
      id: string;
      userId: string;
      username: string;
      displayName: string | null;
      avatarUrl: string | null;
    }>;
  }>({ followRequests: [] });
  const [openCommentsFor, setOpenCommentsFor] = useState<string | null>(null);
  const [commentsByTarget, setCommentsByTarget] = useState<Record<string, SocialComment[]>>({});
  const [commentDraft, setCommentDraft] = useState("");
  const [reportTarget, setReportTarget] = useState<{
    targetType: ModerationTargetType;
    targetId: string;
    label: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedMemberQuery(memberQuery.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [memberQuery]);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
      }
      setError(null);
      try {
        if (activeTab === "feed") {
          const res = await apiClient.getCommunityFeed({
            mode: feedMode,
            scope: feedScope,
            kind: feedKind,
            limit: 30,
            offset: 0,
          });
          setFeedItems(res.items.filter((item) => item.kind !== "poll"));
          setFeedRawOffset(res.items.length);
          setFeedHasMore(Boolean(res.hasMore));
        } else if (activeTab === "members") {
          const [membersRes, reqRes] = await Promise.all([
            apiClient.listCommunityMembers(debouncedMemberQuery || undefined),
            fetch("/api/v1/community/requests", { credentials: "include" })
              .then((r) => (r.ok ? r.json() : { followRequests: [] }))
              .catch(() => ({ followRequests: [] })),
          ]);
          hydrateMemberRelations(membersRes.items);
          setMembers(membersRes.items);
          setRequests(
            reqRes as {
              followRequests: Array<{
                id: string;
                userId: string;
                username: string;
                displayName: string | null;
                avatarUrl: string | null;
              }>;
            },
          );
        }
      } catch (err) {
        if (err instanceof OryvenApiError && err.status === 401) {
          markSessionExpired();
          return;
        }
        setError(formatApiError(err, t("community.loadFailed")));
      } finally {
        setLoading(false);
      }
    },
    [
      activeTab,
      feedMode,
      feedScope,
      feedKind,
      debouncedMemberQuery,
      markSessionExpired,
      t,
      formatApiError,
    ],
  );

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useRealtimeRefresh(
    ["community"],
    useCallback(() => {
      if (activeTab === "feed") {
        void loadData(true);
      }
    }, [activeTab, loadData]),
    activeTab === "feed",
  );

  const handleOptimisticToggleLike = async (item: CommunityFeedItem) => {
    const isCollection = item.kind === "collection";
    const wasLiked = Boolean(item.myReactions?.includes("like"));
    const prevItems = feedItems;
    setFeedItems((prev) =>
      prev.map((fi) => {
        if (fi.id !== item.id) return fi;
        const currentReactions = fi.myReactions ?? [];
        return {
          ...fi,
          reactionCount: Math.max(0, fi.reactionCount + (wasLiked ? -1 : 1)),
          myReactions: wasLiked
            ? currentReactions.filter((r) => r !== "like")
            : [...currentReactions, "like"],
        };
      }),
    );
    try {
      await apiClient.toggleReaction({
        targetType: isCollection ? "collection" : "review",
        targetId: item.targetId,
        reaction: "like",
      });
    } catch {
      setFeedItems(prevItems);
      notify(t("community.reactionFailed"), "error");
    }
  };

  const handleOptimisticFollowToggle = async (member: CommunityMemberSummary) => {
    const prevMembers = members;
    const isCurrentlyFollowingOrPending = Boolean(member.isFollowing || member.followPending);
    const rollbackStore = patchMemberRelationOptimistic(
      member.id,
      {
        isFollowing: member.isFollowing,
        followPending: Boolean(member.followPending),
        isFriend: member.isFriend,
      },
      {
        isFollowing: !isCurrentlyFollowingOrPending,
        followPending: false,
        isFriend: !isCurrentlyFollowingOrPending && member.isFollowedBy,
      },
    );
    setMembers((prev) =>
      prev.map((m) =>
        m.id === member.id
          ? {
              ...m,
              isFollowing: !isCurrentlyFollowingOrPending,
              followPending: false,
              isFriend: !isCurrentlyFollowingOrPending && m.isFollowedBy,
            }
          : m,
      ),
    );
    try {
      if (isCurrentlyFollowingOrPending) {
        await apiClient.unfollowUser(member.id);
      } else {
        await apiClient.followUser(member.id);
      }
      void loadData(true);
    } catch (err) {
      rollbackStore();
      setMembers(prevMembers);
      notify(formatApiError(err, t("profile.actionFailed")), "error");
    }
  };

  const handleLoadMore = async () => {
    if (loadingMore || !feedHasMore) return;
    setLoadingMore(true);
    try {
      const res = await apiClient.getCommunityFeed({
        mode: feedMode,
        scope: feedScope,
        kind: feedKind,
        limit: 30,
        offset: feedRawOffset,
      });
      const nextItems = res.items.filter((item) => item.kind !== "poll");
      setFeedRawOffset((prev) => prev + res.items.length);
      setFeedItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...nextItems.filter((i) => !seen.has(i.id))];
      });
      setFeedHasMore(Boolean(res.hasMore));
    } catch {
      // ignore load more error
    } finally {
      setLoadingMore(false);
    }
  };

  const handleToggleComments = async (item: CommunityFeedItem) => {
    const key = item.targetId;
    if (openCommentsFor === key) {
      setOpenCommentsFor(null);
      return;
    }
    const targetType = item.kind === "collection" ? "collection" : "review";
    setOpenCommentsFor(key);
    try {
      const res = await apiClient.listComments(targetType, item.targetId);
      setCommentsByTarget((prev) => ({ ...prev, [key]: res.items }));
    } catch {
      setCommentsByTarget((prev) => ({ ...prev, [key]: [] }));
    }
  };

  const handleSubmitComment = async (event: FormEvent, item: CommunityFeedItem) => {
    event.preventDefault();
    if (!commentDraft.trim()) return;
    const targetType = item.kind === "collection" ? "collection" : "review";
    try {
      await apiClient.createComment({
        targetType,
        targetId: item.targetId,
        body: commentDraft.trim(),
      });
      setCommentDraft("");
      const res = await apiClient.listComments(targetType, item.targetId);
      setCommentsByTarget((prev) => ({ ...prev, [item.targetId]: res.items }));
      setFeedItems((prev) =>
        prev.map((fi) => (fi.id === item.id ? { ...fi, commentCount: fi.commentCount + 1 } : fi)),
      );
      notify(t("community.commentPostedToast"), "success");
    } catch (err) {
      notify(formatApiError(err, t("community.commentPostFailed")), "error");
    }
  };

  return (
    <div className="space-y-7">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            {t("community.title")}
          </h1>
          <p className="text-sm text-ink-secondary">{t("community.subtitle")}</p>
        </div>

        <Link
          to="/settings?tab=privacy"
          className={buttonVariants({ variant: "secondary", size: "sm" })}
        >
          <Shield className="h-3.5 w-3.5" />
          {t("community.privacySettings")}
        </Link>
      </header>

      <Tabs
        ariaLabel={t("community.sectionsAria")}
        value={activeTab}
        onChange={setActiveTab}
        items={[
          {
            value: "feed",
            label: t("community.feedTab"),
            icon: <Sparkles className="h-3.5 w-3.5" />,
          },
          {
            value: "members",
            label: t("community.membersTab"),
            icon: <Users className="h-3.5 w-3.5" />,
          },
        ]}
      />

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-2xl border border-state-crimson/30 bg-state-crimson/10 p-4 text-sm text-state-crimson-pale"
        >
          <AlertCircle className="h-4 w-4 text-state-crimson-soft" />
          <span>{error}</span>
        </div>
      )}

      {/* Feed Tab */}
      {activeTab === "feed" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Tabs
              ariaLabel={t("community.feedTab")}
              value={feedKind}
              onChange={setFeedKind}
              items={[
                { value: "all", label: t("community.filterAll") },
                { value: "activity", label: t("community.filterWatches") },
                { value: "review", label: t("community.filterReviews") },
                { value: "library", label: t("community.filterLibrary") },
                { value: "collection", label: t("community.filterCollections") },
              ]}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Select
                aria-label={t("community.feedOrderingAria")}
                value={feedMode}
                onChange={(e) => setFeedMode(e.target.value as "chronological" | "ranked")}
                className="w-44"
              >
                <option value="chronological">{t("community.chronological")}</option>
                <option value="ranked">{t("community.ranked")}</option>
              </Select>
              <Select
                aria-label={t("community.feedTab")}
                value={feedScope}
                onChange={(e) => setFeedScope(e.target.value as CommunityFeedScope)}
                className="w-48"
              >
                <option value="discover">{t("community.allInstance")}</option>
                <option value="following">{t("community.friendsAndFollowing")}</option>
                <option value="friends">{t("community.scopeFriends")}</option>
              </Select>
            </div>
          </div>

          {loading ? (
            <div className="space-y-3">
              <Skeleton className="h-28 w-full rounded-2xl" />
              <Skeleton className="h-28 w-full rounded-2xl" />
            </div>
          ) : feedItems.length === 0 ? (
            <EmptyState
              icon={<MessageSquare className="h-5 w-5" />}
              title={t("community.noUpdatesTitle")}
              description={t("community.noUpdatesDesc")}
            />
          ) : (
            <div className="space-y-3">
              {feedItems.map((item) => {
                const isInteractive = item.kind === "review" || item.kind === "collection";
                const isCollection = item.kind === "collection";
                const isLibrary = item.kind === "library";
                const isAutoActivity = item.kind === "activity";
                const mediaHref = item.mediaItem
                  ? mediaDetailPath(item.mediaItem.id, item.mediaItem.mediaType)
                  : isCollection
                    ? `/collections/${item.targetId}`
                    : null;
                const spoilerHidden = Boolean(item.containsSpoilers && !revealedSpoilers[item.id]);
                const likedByMe = Boolean(item.myReactions?.includes("like"));
                return (
                  <Card
                    key={item.id}
                    className={
                      isAutoActivity || isLibrary
                        ? "border-ink/[0.08] bg-canvas-subtle/80"
                        : "border-ink/[0.11] bg-surface"
                    }
                  >
                    <CardContent className="space-y-3 pt-4">
                      {/* Header: Author + Kind Badge + Rating */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Link
                          to={`/u/${encodeURIComponent(item.author.username)}`}
                          className="group flex items-center gap-2.5"
                        >
                          <Avatar
                            src={item.author.avatarUrl}
                            name={item.author.displayName ?? item.author.username}
                            size="sm"
                          />
                          <div>
                            <div className="text-sm font-semibold text-ink group-hover:text-accent-hover">
                              {item.author.displayName ?? item.author.username}{" "}
                              <span className="font-normal text-ink-secondary">
                                @{item.author.username}
                              </span>
                            </div>
                            <div className="text-[11px] text-ink-muted tabular-nums">
                              {formatDisplayDate(item.createdAt)}
                            </div>
                          </div>
                        </Link>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant={
                              item.kind === "review" ? "info" : isCollection ? "accent" : "neutral"
                            }
                          >
                            {isAutoActivity ? (
                              <>
                                <Activity className="h-3 w-3" />
                                {t("community.kindActivity")}
                              </>
                            ) : isLibrary ? (
                              <>
                                <BookOpen className="h-3 w-3" />
                                {t("community.kindLibrary")}
                              </>
                            ) : isCollection ? (
                              <>
                                <FolderOpen className="h-3 w-3" />
                                {t("community.kindCollection")}
                              </>
                            ) : (
                              <>
                                <MessageSquare className="h-3 w-3" />
                                {t("community.kindReview")}
                              </>
                            )}
                          </Badge>
                          {item.rankReason && <Badge variant="accent">{item.rankReason}</Badge>}
                          {item.rating !== null && (
                            <Badge variant="warning">
                              <Star className="h-3 w-3 fill-current" />
                              {formatNumber(item.rating, {
                                minimumFractionDigits: 1,
                                maximumFractionDigits: 1,
                              })}
                            </Badge>
                          )}
                        </div>
                      </div>

                      {/* Body: Media Artwork + Context */}
                      {(() => {
                        const mediaBlock = (
                          <div className="flex items-start gap-3.5 rounded-xl border border-ink/[0.07] bg-canvas/50 p-3">
                            {item.mediaItem && (
                              <Link
                                to={mediaHref ?? "#"}
                                className="h-20 w-14 shrink-0 overflow-hidden rounded-lg bg-surface-elevated"
                              >
                                {item.mediaItem.posterUrl ? (
                                  <img
                                    src={item.mediaItem.posterUrl}
                                    alt={item.mediaItem.title}
                                    loading="lazy"
                                    decoding="async"
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <div className="flex h-full items-center justify-center text-[10px] text-ink-muted">
                                    —
                                  </div>
                                )}
                              </Link>
                            )}
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {item.mediaItem && (
                                  <Badge variant="neutral">
                                    {item.mediaItem.mediaType === "tv_show"
                                      ? t("common.tvShow")
                                      : t("common.movie")}
                                  </Badge>
                                )}
                                {item.episode && (
                                  <Badge variant="accent">
                                    {formatEpisodeCode(
                                      item.episode.seasonNumber,
                                      item.episode.episodeNumber,
                                    )}
                                    {item.episode.name ? ` · ${item.episode.name}` : ""}
                                  </Badge>
                                )}
                                {isCollection &&
                                  item.collectionItemCount !== null &&
                                  item.collectionItemCount !== undefined && (
                                    <Badge variant="neutral">
                                      {t("community.collectionItemCount", {
                                        count: item.collectionItemCount,
                                      })}
                                    </Badge>
                                  )}
                                <span className="text-xs font-medium text-ink-secondary">
                                  {isAutoActivity
                                    ? item.actionType === "rewatched"
                                      ? t("profile.rewatchedLabel")
                                      : t("common.watched")
                                    : isLibrary
                                      ? item.actionType === "completed"
                                        ? t("community.actionCompleted")
                                        : item.actionType === "started"
                                          ? t("community.actionStarted")
                                          : t("community.actionPlanned")
                                      : isCollection
                                        ? t("community.kindCollection")
                                        : t("community.reviewedLabel")}
                                </span>
                              </div>
                              <div className="text-sm font-semibold text-ink">
                                {mediaHref ? (
                                  <Link to={mediaHref} className="hover:text-accent-hover">
                                    {item.mediaItem ? item.mediaItem.title : item.title}
                                  </Link>
                                ) : (
                                  item.title
                                )}
                              </div>
                              {item.summary &&
                                (spoilerHidden ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="subtle"
                                    onClick={() =>
                                      setRevealedSpoilers((prev) => ({ ...prev, [item.id]: true }))
                                    }
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                    {t("community.spoilerHidden")}
                                  </Button>
                                ) : (
                                  <p className="line-clamp-3 text-xs leading-relaxed text-ink-subtle">
                                    {item.summary}
                                  </p>
                                ))}
                            </div>
                          </div>
                        );

                        if (!item.mediaItem || !mediaHref) {
                          return mediaBlock;
                        }

                        const feedMedia = item.mediaItem;
                        const hasRem = hasReminderForMedia(feedMedia.id);
                        return (
                          <ContextMenu
                            title={feedMedia.title}
                            cancelLabel={t("common.cancel")}
                            items={[
                              {
                                id: "open",
                                label: t("common.openDetails"),
                                icon: <ExternalLink className="h-3.5 w-3.5" />,
                                onSelect: () => navigate(mediaHref),
                              },
                              {
                                id: "reminder",
                                label: hasRem
                                  ? t("reminders.editReminderMenu")
                                  : t("reminders.setReminderMenu"),
                                icon: hasRem ? (
                                  <BellRing className="h-3.5 w-3.5 text-accent" />
                                ) : (
                                  <Bell className="h-3.5 w-3.5" />
                                ),
                                onSelect: () =>
                                  setReminderTarget({
                                    mediaItemId: feedMedia.id,
                                    mediaType:
                                      feedMedia.mediaType === "tv_show" ? "tv_show" : "movie",
                                    title: feedMedia.title,
                                  }),
                              },
                              {
                                id: "copy",
                                label: t("common.copyLink"),
                                icon: <Copy className="h-3.5 w-3.5" />,
                                separatorBefore: true,
                                onSelect: () => {
                                  void navigator.clipboard?.writeText(
                                    `${window.location.origin}${mediaHref}`,
                                  );
                                  notify(t("common.linkCopied"), "info");
                                },
                              },
                            ]}
                          >
                            {mediaBlock}
                          </ContextMenu>
                        );
                      })()}

                      {/* Feed Interactions */}
                      {isInteractive && (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink/[0.08] pt-2.5">
                          <div className="flex items-center gap-2">
                            <Button
                              size="sm"
                              variant="ghost"
                              className={likedByMe ? "text-accent-hover" : undefined}
                              aria-label={t("community.likeReviewAria", {
                                count: item.reactionCount,
                              })}
                              onClick={() => void handleOptimisticToggleLike(item)}
                            >
                              <Heart
                                aria-hidden="true"
                                className={
                                  likedByMe ? "h-3.5 w-3.5 fill-current text-accent" : "h-3.5 w-3.5"
                                }
                              />
                              <span>{item.reactionCount}</span>
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={t("community.toggleCommentsAria", {
                                count: item.commentCount,
                              })}
                              onClick={() => void handleToggleComments(item)}
                            >
                              <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
                              <span>{item.commentCount}</span>
                            </Button>
                          </div>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t("community.reportItemAria")}
                            onClick={() =>
                              setReportTarget({
                                targetType: isCollection ? "collection" : "review",
                                targetId: item.targetId,
                                label: item.title,
                              })
                            }
                          >
                            <Flag aria-hidden="true" className="h-3.5 w-3.5 text-ink-secondary" />
                          </Button>
                        </div>
                      )}

                      {openCommentsFor === item.targetId && (
                        <div className="space-y-2.5 border-t border-ink/[0.08] pt-3">
                          {(commentsByTarget[item.targetId] ?? []).map((c) => (
                            <div
                              key={c.id}
                              className="rounded-xl border border-ink/[0.08] bg-canvas-subtle px-3 py-2 text-xs"
                            >
                              <span className="font-semibold text-ink">@{c.author.username}</span>{" "}
                              <span className="text-ink-subtle">{c.body}</span>
                            </div>
                          ))}
                          <form
                            onSubmit={(e) => void handleSubmitComment(e, item)}
                            className="flex gap-2"
                          >
                            <Input
                              value={commentDraft}
                              onChange={(e) => setCommentDraft(e.target.value)}
                              placeholder={t("community.writeCommentPlaceholder")}
                              aria-label={t("community.writeCommentPlaceholder")}
                              className="h-9 text-xs"
                            />
                            <Button
                              type="submit"
                              size="sm"
                              aria-label={t("community.postCommentAria")}
                              disabled={!commentDraft.trim()}
                            >
                              <Send aria-hidden="true" className="h-3.5 w-3.5" />
                            </Button>
                          </form>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
              {feedHasMore && (
                <div className="flex justify-center pt-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={loadingMore}
                    onClick={() => void handleLoadMore()}
                  >
                    {loadingMore ? t("common.loading") : t("community.loadMore")}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Members Tab */}
      {activeTab === "members" && (
        <div className="space-y-4">
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <Input
              type="search"
              value={memberQuery}
              onChange={(e) => setMemberQuery(e.target.value)}
              placeholder={t("community.findMembersPlaceholder")}
              aria-label={t("community.findMembersPlaceholder")}
              className="pr-10 pl-10"
            />
            {memberQuery && (
              <button
                type="button"
                aria-label={t("common.clearSearch")}
                onClick={() => {
                  setMemberQuery("");
                  setDebouncedMemberQuery("");
                }}
                className="absolute top-1/2 right-1 inline-flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-ink-muted hover:bg-ink/[0.07] hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Incoming Follow Requests Inbox (private accounts) */}
          {requests.followRequests.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{t("community.pendingRequestsTitle")}</CardTitle>
                <CardDescription>{t("community.pendingRequestsDesc")}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {requests.followRequests.map((req) => (
                  <div
                    key={req.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-ink/[0.08] bg-canvas-subtle px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <Avatar
                        src={req.avatarUrl}
                        name={req.displayName ?? req.username}
                        size="sm"
                      />
                      <div>
                        <span className="font-medium text-ink">@{req.username}</span>{" "}
                        <span className="text-ink-secondary">
                          {t("community.wantsToFollowYou")}
                        </span>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      onClick={() =>
                        void fetch(
                          `/api/v1/community/follows/${encodeURIComponent(req.id)}/accept`,
                          {
                            method: "POST",
                            credentials: "include",
                          },
                        ).then(() => {
                          notify(
                            t("community.approvedFollowerToast", { username: req.username }),
                            "success",
                          );
                          return loadData();
                        })
                      }
                    >
                      {t("community.approveBtn")}
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {loading ? (
            <Skeleton className="h-32 w-full rounded-2xl" />
          ) : members.length === 0 ? (
            <EmptyState
              compact
              icon={<Users className="h-5 w-5" />}
              title={t("community.noMatchingMembersTitle")}
              description={t("community.noMatchingMembersDesc")}
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {(() => {
                void mediaStoreVersion;
                return members.map((rawMember) => {
                  const cachedRel = getCachedMemberRelation(rawMember.id);
                  const member = cachedRel ? { ...rawMember, ...cachedRel } : rawMember;
                  return (
                    <Card key={member.id}>
                      <CardContent className="flex items-center justify-between gap-3 pt-4">
                        <Link
                          to={`/u/${encodeURIComponent(member.username)}`}
                          className="group flex min-w-0 items-center gap-3"
                        >
                          <Avatar
                            src={member.avatarUrl}
                            name={member.displayName ?? member.username}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-sm font-semibold text-ink group-hover:text-ink">
                                {member.displayName ?? member.username}
                              </span>
                              {member.isFriend && (
                                <Badge variant="accent">{t("profile.mutualFriendsBadge")}</Badge>
                              )}
                              {!member.isFriend && member.isFollowedBy && (
                                <Badge variant="neutral">{t("profile.followsYouBadge")}</Badge>
                              )}
                            </div>
                            <div className="truncate text-xs text-ink-secondary">
                              @{member.username}
                            </div>
                          </div>
                        </Link>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <Button
                            size="sm"
                            variant={member.isFollowing ? "subtle" : "secondary"}
                            onClick={() => void handleOptimisticFollowToggle(member)}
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
                                  : member.isFollowedBy
                                    ? t("profile.followBackBtn")
                                    : t("profile.followBtn")}
                              </>
                            )}
                          </Button>
                          <DropdownMenu
                            align="right"
                            trigger={({ open, toggle }) => (
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-haspopup="menu"
                                aria-expanded={open}
                                aria-label={t("community.moreActionsForAria", {
                                  username: member.username,
                                })}
                                onClick={toggle}
                              >
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            )}
                          >
                            {(close) => (
                              <>
                                <div className="px-3 py-1.5 text-[11px] text-ink-secondary">
                                  {member.isMuted
                                    ? t("community.mutedHint")
                                    : t("community.muteHint")}
                                </div>
                                <DropdownItem
                                  icon={
                                    member.isMuted ? (
                                      <Volume2 className="h-3.5 w-3.5" />
                                    ) : (
                                      <VolumeX className="h-3.5 w-3.5" />
                                    )
                                  }
                                  onClick={() => {
                                    close();
                                    void (
                                      member.isMuted
                                        ? apiClient.unmuteUser(member.id)
                                        : apiClient.muteUser(member.id)
                                    ).then(() => {
                                      notify(
                                        member.isMuted
                                          ? t("community.unmutedToast", {
                                              username: member.username,
                                            })
                                          : t("community.mutedToast", {
                                              username: member.username,
                                            }),
                                        "info",
                                      );
                                      return loadData();
                                    });
                                  }}
                                >
                                  {member.isMuted
                                    ? t("community.unmuteUserAction", { username: member.username })
                                    : t("community.muteUserAction", { username: member.username })}
                                </DropdownItem>
                                <DropdownSeparator />
                                <DropdownItem
                                  danger
                                  icon={<Ban className="h-3.5 w-3.5" />}
                                  onClick={() => {
                                    close();
                                    void apiClient
                                      .blockUser(member.id)
                                      .then(() => {
                                        notify(
                                          t("community.blockedToast", {
                                            username: member.username,
                                          }),
                                          "info",
                                        );
                                        return loadData();
                                      })
                                      .catch(() => notify(t("community.blockFailed"), "error"));
                                  }}
                                >
                                  {t("community.blockUserAction", { username: member.username })}
                                </DropdownItem>
                              </>
                            )}
                          </DropdownMenu>
                        </div>
                      </CardContent>
                    </Card>
                  );
                });
              })()}
            </div>
          )}
        </div>
      )}

      {reportTarget && (
        <ReportDialog
          open={Boolean(reportTarget)}
          onClose={() => setReportTarget(null)}
          targetType={reportTarget.targetType}
          targetId={reportTarget.targetId}
          targetLabel={reportTarget.label}
        />
      )}

      {reminderTarget && (
        <CreateReminderModal
          open={Boolean(reminderTarget)}
          onClose={() => setReminderTarget(null)}
          mediaType={reminderTarget.mediaType}
          title={reminderTarget.title}
          mediaItemId={reminderTarget.mediaItemId}
        />
      )}
    </div>
  );
}
