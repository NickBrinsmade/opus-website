// Homepage sections that mirror the app's Home: Masterpieces, Top reviews, Popular,
// Featured artists, Featured museums. Fetched once at build time (the site is static;
// a daily scheduled deploy keeps it fresh) with the public key:
//   public_home_feed  -> opus/datasets/public_home_feed.sql (review excerpts + counts)
//   get_featured_artists / get_featured_institutions -> the app's own Featured RPCs
// Any failure returns empty sections, which the page simply doesn't render.
import { SUPABASE_URL, SUPABASE_KEY } from './site';

export type WorkCard = {
  id: string; title: string; artist: string | null; museum: string | null; thumb: string | null;
  reviews: number; rating: number | null; quote: string | null; quote_by: string | null; quote_id: string | null;
};
export type ReviewCard = {
  id: string; text: string; rating: number | null; username: string | null;
  likes: number; replies: number; created_at: string; work: WorkCard;
};
export type ArtistCard = { id: number; name: string; works: number; img: string | null };
export type MuseumCard = { id: number; name: string; place: string; img: string | null; masterpieces: number };
export type HomeFeed = {
  topReviews: ReviewCard[]; popular: WorkCard[]; masterpieces: WorkCard[];
  counts: Record<string, [number, number | null]>; artists: ArtistCard[]; museums: MuseumCard[];
};

// Kept off the website until they're added to website_hidden_reviews in the database
// (see opus/datasets/public_home_feed.sql). Remove from here once they are.
const HIDDEN_REVIEW_IDS = new Set(['a75e46cc-91e3-4af5-b40b-8a8cb55c0843']);

const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' };
async function rpc<T>(fn: string, body: object): Promise<T | null> {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!r.ok) { console.warn(`[homeFeed] ${fn}: HTTP ${r.status}`); return null; }
    return (await r.json()) as T;
  } catch (e) {
    console.warn(`[homeFeed] ${fn}:`, e);
    return null;
  }
}
async function rest<T>(path: string): Promise<T | null> {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers });
    return r.ok ? ((await r.json()) as T) : null;
  } catch { return null; }
}

const hiddenReview = (id?: string | null) => !!id && HIDDEN_REVIEW_IDS.has(id);
function cleanWork(w: WorkCard): WorkCard {
  const title = w.title ?? 'Untitled';
  // Drop the teaser quote if it comes from a hidden review.
  return hiddenReview(w.quote_id) ? { ...w, title, quote: null, quote_by: null, quote_id: null } : { ...w, title };
}

let cached: Promise<HomeFeed> | null = null;
export function loadHomeFeed(topWorkIds: string[]): Promise<HomeFeed> {
  cached ??= (async () => {
    const [feed, artists, museums] = await Promise.all([
      rpc<{ top_reviews: ReviewCard[]; popular: WorkCard[]; masterpieces: WorkCard[]; counts: HomeFeed['counts'] }>(
        'public_home_feed', { p_work_ids: topWorkIds }),
      rpc<any[]>('get_featured_artists', { p_limit: 14 }),
      rpc<any[]>('get_featured_institutions', { p_limit: 14 }),
    ]);
    // get_featured_institutions only returns the full-size photo and raw city; add the
    // stored thumbnail and the normalized city.
    const ids = (museums ?? []).map((m) => m.institution_id);
    const thumbs = ids.length
      ? await rest<{ id: number; photo_thumb_url: string | null; normalized_city: string | null }[]>(
          `institutions?select=id,photo_thumb_url,normalized_city&id=in.(${ids.join(',')})`)
      : [];
    const extra = new Map((thumbs ?? []).map((t) => [t.id, t]));
    return {
      topReviews: (feed?.top_reviews ?? [])
        .filter((r) => !hiddenReview(r.id))
        .slice(0, 12)
        .map((r) => ({ ...r, work: cleanWork(r.work) })),
      popular: (feed?.popular ?? []).map(cleanWork),
      masterpieces: (feed?.masterpieces ?? []).map(cleanWork),
      counts: feed?.counts ?? {},
      artists: (artists ?? []).map((a) => ({ id: a.artist_id, name: a.canonical_name, works: a.work_count, img: a.image_url })),
      museums: (museums ?? []).map((m) => ({
        id: m.institution_id,
        name: String(m.canonical_name).replace(/\s*\([^)]*\)$/, ''),
        // normalized_city = the city people know ("Paris", not "7th arrondissement of Paris").
        place: [extra.get(m.institution_id)?.normalized_city ?? m.city, m.country].filter(Boolean).join(', '),
        img: extra.get(m.institution_id)?.photo_thumb_url ?? m.photo_url ?? null,
        masterpieces: m.masterpiece_count,
      })),
    };
  })();
  return cached;
}

export const reviewsLabel = (n: number) => `${n} review${n === 1 ? '' : 's'}`;
