import type { AniListAnimeSummary, MetadataProviderAdapter } from "../anime/anilist.ts";
import type { DemoCatalogSnapshot } from "./snapshot-types.ts";

const PAGE_SIZE = 20;

function normalizeText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Offline AniList provider adapter backed by the local monthly demo snapshot.
 */
export class SnapshotAniListAdapter
  implements MetadataProviderAdapter<AniListAnimeSummary, AniListAnimeSummary>
{
  readonly providerId = "anilist";
  readonly supportedMediaTypes = ["anime"] as const;

  private readonly items: AniListAnimeSummary[];
  private readonly byId: Map<string, AniListAnimeSummary>;

  constructor(snapshot: DemoCatalogSnapshot) {
    this.items = snapshot.anime ?? [];
    this.byId = new Map(this.items.map((a) => [a.anilistId, a]));
  }

  async search(params: { query: string; page?: number; year?: number }) {
    const q = normalizeText(params.query);
    const page = Math.max(1, params.page ?? 1);
    const filtered = this.items.filter((a) => {
      if (params.year && a.seasonYear !== params.year) return false;
      if (!q) return true;
      return (
        normalizeText(a.title).includes(q) ||
        normalizeText(a.originalTitle).includes(q) ||
        a.genres.some((g) => normalizeText(g).includes(q))
      );
    });
    const start = (page - 1) * PAGE_SIZE;
    const slice = filtered.slice(start, start + PAGE_SIZE);
    return {
      items: slice,
      page,
      hasNextPage: start + PAGE_SIZE < filtered.length,
      totalItems: filtered.length,
    };
  }

  async getTrending(params: { page?: number }) {
    const page = Math.max(1, params.page ?? 1);
    const start = (page - 1) * PAGE_SIZE;
    const slice = this.items.slice(start, start + PAGE_SIZE);
    return {
      items: slice,
      page,
      hasNextPage: start + PAGE_SIZE < this.items.length,
      totalItems: this.items.length,
    };
  }

  async getDetails(externalId: string): Promise<AniListAnimeSummary> {
    const found = this.byId.get(externalId);
    if (!found) {
      throw new Error(`Anime #${externalId} is not in the demo catalog snapshot.`);
    }
    return found;
  }
}
