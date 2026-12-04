import { getLocaleConfig } from "./locale-config";

type Tree = { [key: string]: string | Tree };

/** Deep merge; later trees win, empty strings never overwrite a real value. */
export function mergeMessages(...trees: Tree[]): Tree {
  const out: Tree = {};
  for (const tree of trees) {
    for (const [k, v] of Object.entries(tree)) {
      if (v && typeof v === "object") {
        const prev = out[k];
        out[k] = mergeMessages(prev && typeof prev === "object" ? prev : {}, v);
      } else if (typeof v === "string" && v.trim() !== "") {
        out[k] = v;
      } else if (!(k in out) && typeof v === "string") {
        out[k] = v;
      }
    }
  }
  return out;
}

const load = async (code: string): Promise<Tree> =>
  (await import(`../../messages/${code}.json`)).default as Tree;

/**
 * Messages for a locale. A complete catalogue (en, hi) is used as is. A partial one is merged
 * over its fallbacks (English first, then the languages in `messageFallback`), so an
 * untranslated key shows English or Hindi, never a raw key.
 */
export async function loadMessages(code: string): Promise<Tree> {
  const cfg = getLocaleConfig(code);
  if (cfg.complete) return load(cfg.code);
  const chain = ["en", ...cfg.messageFallback, cfg.code];
  return mergeMessages(...(await Promise.all(chain.map(load))));
}
