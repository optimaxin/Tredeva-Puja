export const SAMAGRI_DEFAULT_LIMIT = 20;
export const SAMAGRI_MAX_LIMIT = 50;
/** Most units one issue call may create (a printed batch). */
export const MAX_ISSUE_UNITS = 200;
/** Most stock a single receive / adjust may move. */
export const MAX_STOCK_DELTA = 100_000;
/** Unit codes are random: a unique clash is retried this many times before giving up. */
export const CODE_RETRIES = 5;
