// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';

// The site lives at opusart.app (opus-mobile.com 301-redirects here, page for
// page, through a Cloudflare Redirect Rule). The deploy workflow sets these.
const site = process.env.SITE_URL || 'https://opusart.app';
const base = process.env.SITE_BASE || '/';

export default defineConfig({
  site,
  base,
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  integrations: [mdx(), sitemap({ filter: (page) => !page.includes('/merge-artists/') })],
});
