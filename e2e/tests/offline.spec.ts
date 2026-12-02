// Offline downloads live in the native (Capacitor) build only; on the web the
// testable part is how the app behaves when the network goes away: the badge,
// error states with a retry, and audio that is already buffered.
import { catalogRow, expect, expectAudible, library, openFullCatalog, playerBar, test, toast } from './fixtures'

const offlineBadge = (page: import('@playwright/test').Page) =>
  page.getByRole('status').filter({ hasText: '◌ offline' })

test('the header shows an offline badge while the connection is down @mobile', async ({ page, context }) => {
  await page.goto('/catalog')
  await expect(page.getByText('░▒▓ shared catalog ▓▒░')).toBeVisible()
  await expect(offlineBadge(page)).toHaveCount(0)
  await context.setOffline(true)
  await expect(offlineBadge(page)).toBeVisible()
  await expect(offlineBadge(page)).toHaveAttribute('title', "you're offline — downloaded music still plays")
  await context.setOffline(false)
  await expect(offlineBadge(page)).toHaveCount(0)
})

test('the catalog explains a failed load and recovers on retry', async ({ page }) => {
  await page.route(/\/api\/catalog\/tracks\?/, (route) => route.abort('internetdisconnected'))
  await page.goto('/catalog')
  await expect(page.getByText(/^failed to load:/)).toBeVisible()

  await page.unroute(/\/api\/catalog\/tracks\?/)
  await page.getByRole('button', { name: '↻ retry' }).click()
  await expect(page.getByText(/^failed to load:/)).toHaveCount(0)
  const toggle = page.getByRole('button', { name: /the full catalog/ })
  await expect(toggle).toContainText(`${library.length} tracks`)
})

test('playlists that cannot load offer a retry', async ({ page }) => {
  await page.route(/\/api\/playlists(\?|$)/, (route) => route.abort('internetdisconnected'))
  await page.goto('/playlists')
  await expect(page.getByText(/^failed to load playlists:/)).toBeVisible()

  await page.unroute(/\/api\/playlists(\?|$)/)
  await page.getByRole('button', { name: '↻ retry' }).click()
  await expect(page.getByRole('link', { name: /Late Night Drive/ })).toBeVisible()
  await expect(page.getByText(/^failed to load playlists:/)).toHaveCount(0)
})

test('a playlist that cannot load links back to the list', async ({ page }) => {
  await page.route(/\/api\/playlists\/pl-gym$/, (route) => route.abort('internetdisconnected'))
  await page.goto('/playlists/pl-gym')
  await expect(page.getByText(/^could not load playlist —/)).toBeVisible()
  await page.getByRole('link', { name: '◀ all playlists' }).click()
  await expect(page).toHaveURL(/\/playlists$/)
})

test('a track that is already buffered keeps playing offline', async ({ page, context }) => {
  await openFullCatalog(page)
  await catalogRow(page, 'Weathervane').click()
  await expectAudible(page)
  await expect
    .poll(() => page.locator('audio').evaluate((a: HTMLAudioElement) =>
      a.buffered.length > 0 && a.buffered.end(a.buffered.length - 1) >= a.duration - 0.5))
    .toBe(true)

  await context.setOffline(true)
  await expect(offlineBadge(page)).toBeVisible()
  const before = await page.locator('audio').evaluate((a: HTMLAudioElement) => a.currentTime)
  await expect.poll(() => page.locator('audio').evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(before + 1)
  await expect(playerBar(page).pause).toBeVisible()
})

test('actions that need the server fail loudly while offline', async ({ page, context }) => {
  await openFullCatalog(page)
  const row = catalogRow(page, 'Weathervane')
  await context.setOffline(true)
  await row.getByTitle('save to your library — no re-download').click()
  await expect(toast(page, /couldn't|failed|offline|network/i)).toBeVisible()
  await expect(row.getByTitle('save to your library — no re-download')).toBeVisible()
})
