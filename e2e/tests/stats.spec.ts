import type { Page } from '@playwright/test'
import { byId, catalogRow, expect, expectAudible, expectNowPlaying, openFullCatalog, test, track, world } from './fixtures'

// Totals per window, derived from world.json seed.dev_plays.
function playsWithin(days: number) {
  return world.seed.dev_plays.reduce((n, [, ago]) => n + ago.filter((d) => days === 0 || d < days).length, 0)
}
function top(days: number, key: (id: string) => string) {
  const counts = new Map<string, number>()
  for (const [id, ago] of world.seed.dev_plays) {
    counts.set(key(id), (counts.get(key(id)) ?? 0) + ago.filter((d) => days === 0 || d < days).length)
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]
}
const topArtist = (days: number) => top(days, (id) => byId(id).artist)
const topSong = (days: number) => top(days, (id) => byId(id).title)

const WINDOWS = [['7 days', 7], ['30 days', 30], ['1 year', 365], ['All time', 0]] as const

const main = (page: Page) => page.getByRole('main')
const windowChip = (page: Page, label: string) => page.getByRole('tab', { name: label, exact: true })
/** A figure of the hero, under its kicker ("Plays", "Top artist", "Top song"). */
const hero = (page: Page, label: string) =>
  main(page).getByText(label, { exact: true }).locator('xpath=following-sibling::*[1]')
const section = (page: Page, heading: string) =>
  page.locator('section').filter({ has: page.getByRole('heading', { name: heading, exact: true }) })

/** Stats lives in the Profile menu: a popover on desktop, a sheet on phones. */
async function openStats(page: Page) {
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('menuitem', { name: 'Stats' }).click()
  await expect(page).toHaveURL(/\/stats$/)
  await expect(page.getByRole('heading', { name: 'Stats', level: 1 })).toBeVisible()
}

test('totals, top artists and top songs for each window @mobile', async ({ page }) => {
  await page.goto('/')
  await openStats(page)
  // 30 days is the default window.
  await expect(windowChip(page, '30 days')).toHaveAttribute('aria-selected', 'true')
  await expect(hero(page, 'Plays')).toHaveText(String(playsWithin(30)))
  const [artist, n] = topArtist(30)
  await expect(hero(page, 'Top artist')).toHaveText(artist)
  const artistCard = section(page, 'Your artists').getByRole('link').first()
  await expect(artistCard).toContainText(artist)
  await expect(artistCard).toContainText(`${n} plays`)
  await expect(hero(page, 'Top song')).toHaveText(topSong(30)[0])
  await expect(section(page, 'Your most played songs').getByRole('button', { name: /^Play: / }).first())
    .toHaveAccessibleName(`Play: ${topSong(30)[0]}`)

  for (const [label, days] of WINDOWS) {
    await windowChip(page, label).click()
    await expect(windowChip(page, label)).toHaveAttribute('aria-selected', 'true')
    await expect(hero(page, 'Plays')).toHaveText(String(playsWithin(days)))
    await expect(hero(page, 'Top artist')).toHaveText(topArtist(days)[0])
    await expect(hero(page, 'Top song')).toHaveText(topSong(days)[0])
  }
})

test('the window chips refetch from the server', async ({ page }) => {
  await page.goto('/stats')
  await expect(hero(page, 'Plays')).toHaveText(String(playsWithin(30)))
  for (const [label, days] of WINDOWS.filter(([, d]) => d !== 30)) {
    const asked = page.waitForRequest((r) => r.url().endsWith(`/api/me/stats?window_days=${days}`))
    await windowChip(page, label).click()
    await asked
  }
})

test('the hero plays the top songs, and any of them plays from its row', async ({ page }) => {
  await page.goto('/stats')
  const first = topSong(30)[0]
  await main(page).getByRole('button', { name: 'Play', exact: true }).click()
  await expectNowPlaying(page, first)
  await expectAudible(page)
  await catalogRow(page, 'Tea at 3am').click()
  await expectNowPlaying(page, 'Tea at 3am')
})

test('a play is recorded after 20 seconds of listening', async ({ page }) => {
  await page.clock.install()
  await openFullCatalog(page)
  await page.getByRole('textbox', { name: 'Filter' }).fill('weathervane')
  await catalogRow(page, 'Weathervane').click()
  await expectNowPlaying(page, 'Weathervane')
  await expectAudible(page)

  const recorded = page.waitForRequest((r) => r.url().endsWith('/api/track/play') && r.method() === 'POST')
  await page.clock.fastForward(21_000)
  expect((await recorded).postDataJSON()).toMatchObject({ video_id: track('Weathervane').id })

  await openStats(page)
  await windowChip(page, '7 days').click()
  await expect(hero(page, 'Plays')).toHaveText(String(playsWithin(7) + 1))
})

test('a preview never counts as a play', async ({ page }) => {
  await page.clock.install()
  let recorded = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/api/track/play')) recorded++
  })
  // Harbor Lights is only on YouTube Music: the Indie genre offers it as a preview.
  await page.goto('/explore/indie-alternative')
  await expect(page.getByRole('heading', { name: 'Indie & Alternative', level: 1 })).toBeVisible()
  await main(page).getByRole('button', { name: 'Listen without downloading: Harbor Lights' }).click()
  await expectNowPlaying(page, 'Harbor Lights')
  await expectAudible(page)
  await page.clock.fastForward(25_000)
  // Visiting stats round-trips the API, so a stray play POST would have landed by now.
  await openStats(page)
  await windowChip(page, '7 days').click()
  await expect(hero(page, 'Plays')).toHaveText(String(playsWithin(7)))
  expect(recorded).toBe(0)
})
