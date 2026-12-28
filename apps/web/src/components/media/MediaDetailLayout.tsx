import type { MovieGenre, MoviePersonCredit } from "@oryven/shared";
import { Avatar, Breadcrumb, type BreadcrumbItem, cn } from "@oryven/ui";
import { Users } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useI18n } from "../../i18n/I18nContext.tsx";
import { MediaBackdrop } from "./MediaBackdrop.tsx";
import { MediaPoster } from "./MediaPoster.tsx";

export interface MediaDetailHeroProps {
  breadcrumbs: readonly BreadcrumbItem[];
  mediaType: "movie" | "tv_show";
  title: string;
  originalTitle?: string | null;
  tagline?: string | null;
  overview?: string | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  metaItems: readonly string[];
  genres: readonly MovieGenre[];
  creditsLine?: { label: string; value: string } | null;
  statusSlot?: ReactNode;
  actionsSlot?: ReactNode;
}

export function MediaDetailHero({
  breadcrumbs,
  mediaType,
  title,
  originalTitle,
  tagline,
  overview,
  posterUrl,
  backdropUrl,
  metaItems,
  genres,
  creditsLine,
  statusSlot,
  actionsSlot,
}: MediaDetailHeroProps) {
  const { t } = useI18n();
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  const isLongOverview = Boolean(overview && overview.length > 170);

  return (
    <section className="relative -mx-4 -mt-5 overflow-hidden border-b border-ink/[0.08] bg-canvas sm:-mx-6 lg:-mx-10 lg:-mt-7">
      <MediaBackdrop
        src={backdropUrl}
        alt=""
        className="pointer-events-none absolute inset-0 h-full w-full opacity-50"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-canvas to-transparent"
      />

      <div className="relative mx-auto flex min-h-[260px] max-w-[1360px] flex-col justify-between gap-4 px-4 pt-4 pb-6 sm:min-h-[390px] sm:gap-6 sm:px-6 sm:pt-6 sm:pb-10 lg:px-10 lg:pt-7 lg:pb-12">
        <Breadcrumb items={breadcrumbs} />

        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:gap-6 lg:gap-9">
          {/* Desktop poster */}
          <div className="hidden shrink-0 sm:block sm:w-44 lg:w-52">
            <MediaPoster
              src={posterUrl}
              alt={title}
              mediaType={mediaType}
              size="large"
              className="shadow-[0_24px_56px_rgba(0,0,0,0.75)] ring-1 ring-ink/[0.16]"
            />
          </div>

          <div className="min-w-0 flex-1 space-y-3 sm:space-y-4">
            {/* Compact mobile header: poster beside title + badges so primary actions stay above the fold */}
            <div className="flex items-start gap-3.5 sm:block">
              <div className="w-24 shrink-0 sm:hidden">
                <MediaPoster
                  src={posterUrl}
                  alt={title}
                  mediaType={mediaType}
                  size="default"
                  className="shadow-[0_14px_32px_rgba(0,0,0,0.7)] ring-1 ring-ink/[0.16]"
                />
              </div>

              <div className="min-w-0 flex-1 space-y-2 sm:space-y-4">
                {statusSlot && (
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">{statusSlot}</div>
                )}

                <div className="space-y-1">
                  <h1 className="text-xl font-semibold tracking-tight text-ink sm:text-4xl lg:text-[2.6rem] lg:leading-[1.12]">
                    {title}
                  </h1>
                  {originalTitle && originalTitle !== title && (
                    <p className="text-xs text-ink-secondary sm:text-sm">{originalTitle}</p>
                  )}
                  {tagline && (
                    <p className="hidden text-sm italic text-ink/90 sm:block">“{tagline}”</p>
                  )}
                </div>

                {metaItems.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-ink-subtle tabular-nums sm:gap-x-2.5 sm:gap-y-1">
                    {metaItems.map((item, idx) => (
                      <span key={item} className="inline-flex items-center gap-2 sm:gap-2.5">
                        {idx > 0 && <span className="text-ink-muted">·</span>}
                        <span>{item}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Mobile-first primary actions placed above overview to avoid scrolling before acting */}
            {actionsSlot && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5 sm:hidden">
                {actionsSlot}
              </div>
            )}

            {genres.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {genres.map((genre) => (
                  <span
                    key={genre.slug}
                    className="rounded-md border border-ink/[0.12] bg-canvas/60 px-2.5 py-1 text-xs text-ink-subtle backdrop-blur-sm"
                  >
                    {genre.name}
                  </span>
                ))}
              </div>
            )}

            {overview && (
              <div className="space-y-1">
                <p
                  className={cn(
                    "max-w-3xl text-sm leading-relaxed text-ink-subtle",
                    isLongOverview && !overviewExpanded && "line-clamp-3 sm:line-clamp-none",
                  )}
                >
                  {overview}
                </p>
                {isLongOverview && (
                  <button
                    type="button"
                    onClick={() => setOverviewExpanded((prev) => !prev)}
                    className="cursor-pointer text-xs font-medium text-accent-hover hover:underline sm:hidden"
                  >
                    {overviewExpanded ? t("detail.showLessOverview") : t("detail.showMoreOverview")}
                  </button>
                )}
              </div>
            )}

            {creditsLine && (
              <p className="text-xs text-ink-secondary">
                <span>{creditsLine.label} </span>
                <span className="font-medium text-ink">{creditsLine.value}</span>
              </p>
            )}

            {/* Desktop primary actions */}
            {actionsSlot && (
              <div className="hidden flex-wrap items-center gap-2.5 pt-1 sm:flex">
                {actionsSlot}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export function MediaCastSection({ cast }: { cast: readonly MoviePersonCredit[] }) {
  const { t } = useI18n();
  if (cast.length === 0) return null;

  return (
    <section aria-label={t("detail.castHeading")} className="space-y-4">
      <div className="flex items-center gap-2 border-b border-ink/[0.08] pb-2.5">
        <Users className="h-4 w-4 text-accent-hover" />
        <h2 className="text-base font-semibold tracking-tight text-ink">
          {t("detail.castHeading")}
        </h2>
      </div>
      <div className="shelf-scroll flex gap-3 overflow-x-auto pb-1 sm:grid sm:grid-cols-3 sm:overflow-visible sm:pb-0 md:grid-cols-4 lg:grid-cols-5">
        {cast.map((person) => (
          <div
            key={`${person.name}-${person.orderIndex}`}
            className="flex w-48 shrink-0 items-center gap-3 rounded-xl border border-ink/[0.08] bg-surface p-2.5 transition-colors hover:border-ink/[0.16] sm:w-auto"
          >
            <Avatar src={person.profileUrl} name={person.name} size="md" />
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-ink">{person.name}</div>
              {person.characterName && (
                <div className="truncate text-[11px] text-ink-secondary">
                  {person.characterName}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
