import { OryvenApiClient } from "@oryven/api-client";

export const apiClient = new OryvenApiClient({
  baseUrl: "",
  dedupeInFlightGets: true,
  getCacheTtlMs: 2_500,
  retryOnRateLimit: true,
});
