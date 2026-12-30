// Activity tracking for the marketing site, into Opus's own database
// (public.activity_events via the log_activity() RPC; the SQL lives in
// opus/datasets/activity_events.sql). The app and the browser app send the
// same kind of events from opus-frontend/lib/activity.ts.
//
// Events (all carry `path`; guide pages add `audience`):
//   page_view        {referrer}
//   read_depth       {pct: 25|50|75|90|100}  share of the article body scrolled past
//   section_reach    {index, heading}         an article H2 entered the viewport
//   cta_view         {placement}              a CTA was at least half on screen
//   cta_click        {placement}              a CTA link was clicked
//   access_submit    {placement, platform}    from access-form.ts (Android only)
//   testflight_click {placement}              the iPhone App Store link (TestFlight before 2026-12-29), from access-form.ts
//   search           {q, surface, results}    homepage search box, once typing pauses (HeroSearch.astro)
//
// One random device id per browser (localStorage "opus_anon_id", shared with
// the browser app on opusart.app). If the visitor is signed in to the browser
// app on this domain, its login token goes along so the server can link the
// events to their account. No cookies. Events are batched and sent every few
// seconds and when the page is hidden. Recent events are kept in
// window.__opus.events (handy while testing).

import { SUPABASE_URL, SUPABASE_KEY } from '../lib/site';

type Props = Record<string, string | number | boolean | undefined>;
type Queued = { event: string; t: string; path: string; props: Props };
declare global {
  interface Window {
    __opus: { events: { event: string; props: Props }[] };
  }
}

const ANON_KEY = 'opus_anon_id';
const SESSION_KEY = 'opus_site_session';
const SESSION_IDLE_MS = 30 * 60 * 1000;
const AUTH_KEY = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`;

function randomId() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 22; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null; // storage blocked
  }
}

function anonId(): string {
  const ls = store();
  let id = ls?.getItem(ANON_KEY) ?? null;
  if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
    id = randomId();
    ls?.setItem(ANON_KEY, id);
  }
  return id;
}

// A new session after 30 idle minutes, carried across page loads.
function sessionId(): string {
  const ls = store();
  const now = Date.now();
  let s: { id: string; last: number } | null = null;
  try {
    s = JSON.parse(ls?.getItem(SESSION_KEY) ?? 'null');
  } catch {}
  if (!s || typeof s.id !== 'string' || now - s.last > SESSION_IDLE_MS) s = { id: randomId(), last: now };
  s.last = now;
  ls?.setItem(SESSION_KEY, JSON.stringify(s));
  return s.id;
}

// The browser app's login on this domain, if any and not expired.
function accessToken(): string | null {
  try {
    const raw = store()?.getItem(AUTH_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s?.access_token || (s.expires_at && s.expires_at * 1000 < Date.now() + 10_000)) return null;
    return s.access_token;
  } catch {
    return null;
  }
}

let queue: Queued[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function flush(closing = false) {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (queue.length === 0) return;
  const batch = queue.splice(0, 100);
  const body = JSON.stringify({
    p_events: batch,
    p_anon_id: anonId(),
    p_session_id: sessionId(),
    p_platform: 'web',
    p_surface: 'site',
  });
  const post = (token: string | null) =>
    fetch(`${SUPABASE_URL}/rest/v1/rpc/log_activity`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token ?? SUPABASE_KEY}`, 'Content-Type': 'application/json' },
      body,
      keepalive: closing,
    });
  const token = accessToken();
  post(token)
    .then((res) => (res.status === 401 && token ? post(null) : res))
    .catch(() => {});
  if (queue.length) timer = setTimeout(flush, 5000);
}

export function track(event: string, props: Props = {}) {
  const audience = document.querySelector<HTMLElement>('[data-audience]')?.dataset.audience;
  const full: Props = { audience, ...props };
  for (const k of Object.keys(full)) if (full[k] === undefined) delete full[k];
  window.__opus.events.push({ event, props: { path: location.pathname, ...full } });
  queue.push({ event, t: new Date().toISOString(), path: location.pathname, props: full });
  if (!timer) timer = setTimeout(flush, 5000);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flush(true);
});
addEventListener('pagehide', () => flush(true));

function watchArticle() {
  const body = document.querySelector<HTMLElement>('[data-article-body]');
  if (!body) return;
  const marks = [25, 50, 75, 90, 100];
  const sent = new Set<number>();
  const onScroll = () => {
    const r = body.getBoundingClientRect();
    const seen = window.innerHeight - r.top;
    const pct = Math.max(0, Math.min(100, (seen / r.height) * 100));
    for (const m of marks) if (pct >= m && !sent.has(m)) { sent.add(m); track('read_depth', { pct: m }); }
  };
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const heads = [...body.querySelectorAll('h2')];
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target);
      track('section_reach', { index: heads.indexOf(en.target as HTMLHeadingElement) + 1, heading: en.target.textContent?.trim() });
    }
  });
  heads.forEach((h) => io.observe(h));
}

function watchCtas() {
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target);
      track('cta_view', { placement: (en.target as HTMLElement).dataset.cta });
    }
  }, { threshold: 0.5 });
  document.querySelectorAll<HTMLElement>('[data-cta]').forEach((el) => io.observe(el));
  document.addEventListener('click', (e) => {
    const a = (e.target as Element).closest<HTMLElement>('a[data-cta]');
    if (a) track('cta_click', { placement: a.dataset.cta });
  });
}

track('page_view', { referrer: document.referrer || undefined });
watchArticle();
watchCtas();
