/**
 * Warms the CDN after a deploy, so the first real visitor is not the one who pays for
 * filling the cache.
 *
 *   node scripts/warm.mjs                       # the production domain
 *   node scripts/warm.mjs https://some-preview  # a preview deployment
 *
 * Every deploy invalidates the edge cache. Until a path has been asked for once, the
 * node nearest the visitor has to fetch it: measured from Singapore against this site,
 * 610ms for a page that is only in origin storage and 440–1060ms for an image size the
 * optimiser has not produced yet, against 57–77ms once either is cached. Those are the
 * numbers behind "it felt slow just after you pushed".
 *
 * So this asks for every page and every image variant once, from here, before anyone
 * else does. It is a read-only sweep of public URLs — nothing is written and nothing is
 * purged, so it is safe to run as often as you like.
 *
 * The image widths are the ones Next's own `srcset` offers for the layouts this site
 * uses; a width nobody requests costs one optimiser job and nothing else, while a width
 * that is missed stays slow for the first visitor on that device size.
 */
import fs from "node:fs";

const BASE = (process.argv[2] || "https://wekongsi-website-2026.vercel.app").replace(/\/$/, "");
const CONCURRENCY = 8;

/** Route paths, read from the app's own list rather than kept in step by hand. */
const routePaths = [...fs.readFileSync("src/lib/routes.ts", "utf8").matchAll(/path:\s*"([^"]+)"/g)]
  .map((m) => m[1]);

/**
 * Published stories only. A `draft` has no route and answers 404, so asking for one
 * would report a failure for a page that is correctly not there.
 */
const storiesSrc = fs.readFileSync("src/data/stories.ts", "utf8");
const storySlugs = [...storiesSrc.matchAll(/slug:\s*"([^"]+)"[\s\S]{0,400}?status:\s*"([a-z]+)"/g)]
  .filter((m) => m[2] === "published")
  .map((m) => m[1]);

const pages = [...new Set([...routePaths, ...storySlugs.map((s) => `/stories/${s}`)])];

/** Every image the site serves through the optimiser, at the widths a browser asks for. */
const images = fs
  .readdirSync("public/images")
  .filter((f) => /\.(jpe?g|png|webp|avif)$/i.test(f));
const WIDTHS = [256, 384, 640, 750, 828, 1080, 1200];

const targets = [
  ...pages.map((p) => ({ kind: "page", url: `${BASE}${p}` })),
  ...images.flatMap((f) =>
    WIDTHS.map((w) => ({
      kind: "image",
      url: `${BASE}/_next/image?url=${encodeURIComponent(`/images/${f}`)}&w=${w}&q=75`,
    })),
  ),
];

const stats = { page: { n: 0, cold: 0, ms: 0 }, image: { n: 0, cold: 0, ms: 0 } };
let failed = 0;

async function fetchOne({ kind, url }) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      headers: { accept: kind === "image" ? "image/avif,image/webp,*/*" : "text/html" },
    });
    // Drain the body: the cache entry is not filled until the response is read.
    await res.arrayBuffer();
    const ms = Date.now() - t0;
    const cache = res.headers.get("x-vercel-cache") || "";
    const cold = cache !== "HIT";
    stats[kind].n++;
    stats[kind].ms += ms;
    if (cold) stats[kind].cold++;
    if (!res.ok) failed++;
  } catch {
    failed++;
  }
}

const queue = [...targets];
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length) await fetchOne(queue.shift());
  }),
);

const line = (k) =>
  `  ${k.padEnd(6)} ${String(stats[k].n).padStart(4)} requests · ${stats[k].cold} were cold · ` +
  `${Math.round(stats[k].ms / Math.max(1, stats[k].n))}ms avg`;

console.log(`warmed ${BASE}`);
console.log(line("page"));
console.log(line("image"));
if (failed) console.log(`  ${failed} request(s) failed — rerun, or check the deploy finished`);
process.exit(failed && failed > targets.length / 4 ? 1 : 0);
