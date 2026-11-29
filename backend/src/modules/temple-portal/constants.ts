/** Temple portal constants (docs/TEMPLE_PORTAL_CONTRACT.md). */
export const STATS_DEFAULT_DAYS = 30;
/** Longest stats / list / export range (inclusive IST days). */
export const MAX_RANGE_DAYS = 366;
/** Settlement statements reuse the 7b settlement report limit. */
export const MAX_SETTLEMENT_DAYS = 92;
export const SLOTS_DEFAULT_DAYS = 60;
export const SLOTS_MAX_ITEMS = 500;
export const ROSTER_MAX_ITEMS = 5_000;
export const LIST_DEFAULT_LIMIT = 20;
export const LIST_MAX_LIMIT = 50;
export const EXPORT_MAX_ROWS = 50_000;
export const EXPORT_PAGE_SIZE = 1_000;
export const SETTLEMENT_MAX_ROWS = 20_000;
export const MAX_PENDING_REQUESTS = 20;
/** The stats cache (per temple + range, never shared across temples). */
export const STATS_CACHE_TTL_MS = 30_000;
export const STATS_CACHE_MAX_ENTRIES = 500;
/** `last_seen_at` is refreshed at most this often per user. */
export const LAST_SEEN_REFRESH_MS = 5 * 60_000;
/** A second pass looks for seats paid after the slot was cancelled (the hold is 15 minutes). */
export const SLOT_CANCEL_SECOND_PASS_MS = 20 * 60_000;
export const ZERO_UUID = '00000000-0000-0000-0000-000000000000';
export const CSV_BOM = '﻿';
