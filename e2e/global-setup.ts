import { chromium, type FullConfig } from '@playwright/test'
import { STACKS, selectedStacks } from './stacks'

// Vite compiles modules (and may re-optimize deps and force a reload) the
// first time each lazy route is hit. Do that here, once per dev server, so no
// test pays for it or gets reloaded under its feet.
const ROUTES = ['/', '/catalog', '/albums', '/playlists', '/playlists/liked', '/playlists/pl-late_night',
  '/stats', '/import', '/settings', '/admin', '/queue', '/nope']

export default async function globalSetup(_config: FullConfig) {
  const browser = await chromium.launch()
  try {
    for (const name of selectedStacks()) {
      const stack = STACKS[name]
      const context = await browser.newContext({ baseURL: stack.webURL })
      await context.route(
        (url) => url.hostname !== '127.0.0.1' && url.hostname !== 'localhost',
        (route) => route.abort(),
      )
      const page = await context.newPage()
      await page.goto('/login')
      await page.waitForLoadState('networkidle')
      if (stack.mode === 'auth') {
        await page.getByPlaceholder('username or email').fill('rafa')
        await page.getByPlaceholder('••••••••').fill('correct-horse')
        await page.getByRole('button', { name: '▶ jack in' }).click()
        await page.waitForURL((u) => !u.pathname.startsWith('/login'))
      }
      for (const route of ROUTES) {
        await page.goto(route)
        await page.waitForLoadState('networkidle')
      }
      await context.close()
    }
  } finally {
    await browser.close()
  }
}
