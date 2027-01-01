// @ts-check

import mdx from '@astrojs/mdx'
import sitemap from '@astrojs/sitemap'
import sanity from '@sanity/astro'
import react from '@astrojs/react'
import tailwindcss from '@tailwindcss/vite'
import {defineConfig, fontProviders} from 'astro/config'

// https://astro.build/config
export default defineConfig({
  site: 'https://chessbadger.com',

  integrations: [
    mdx(),
    sitemap({
      filter: (page) => ![
        '/admin/',
        '/player-shell/',
        '/settings/',
        '/insights-shell/',
        '/mistake-library/',
        '/performance/',
        '/performance/training/',
        '/puzzle-shell/',
        '/track-progress/',
      ].some((path) => page.endsWith(path)),
    }),
    sanity({
      projectId: '5759b7nb',
      dataset: 'production',
      apiVersion: '2026-03-01',
      useCdn: false,
      studioBasePath: '/admin',
      studioRouterHistory: 'hash',
    }),
    react(),
  ],

  vite: {
    plugins: [tailwindcss()],
  },



  fonts: [
    {
      provider: fontProviders.local(),
      name: 'Atkinson',
      cssVariable: '--font-atkinson',
      fallbacks: ['sans-serif'],
      options: {
        variants: [
          {
            src: ['./src/assets/fonts/atkinson-regular.woff'],
            weight: 400,
            style: 'normal',
            display: 'swap',
          },
          {
            src: ['./src/assets/fonts/atkinson-bold.woff'],
            weight: 700,
            style: 'normal',
            display: 'swap',
          },
        ],
      },
    },
  ],
})
