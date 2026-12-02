import type { Page } from '@playwright/test'
import { byId, catalogRow, expect, expectAudible, expectNowPlaying, test, world } from './fixtures'

// Totals per window, derived from world.json seed.dev_plays.
function playsWithin(days: number) {
  return world.seed.dev_plays.reduce((n, [, ago]) => n + ago.filter((d) => days === 0 || d < days).length, 0)
}
function topArtist(days: number) {
  const counts = new Map<string, number>()
  for (const [id, ago] of world.seed.dev_plays) {
    const a = byId(id).artist
    counts.set(a, (counts.get(a) ?? 0) + ago.filter((d) => days === 0 || d < days).length)
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]
}

const total = (page: Page) => page.getByText('▶ total plays').locator('xpath=following-sibling::*[1]')

async function openStats(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'open menu' }).click()
  await page.getByRole('dialog', { name: 'menu' }).getByRole('link', { name: /stats/ }).click()
  await expect(page.getByText('★ your stats')).toBeVisible()
}

test('totals, top artists and top tracks for each window', async ({ page }) => {
  await openStats(page)
  // 30 days is the default window.
  await expect(total(page)).toHaveText(String(playsWithin(30)))
  const [artist, n] = topArtist(30)
  await expect(page.getByText(`1. ${artist} ·${n}`)).toBeVisible()
  await expect(page.getByRole('button', { name: /^play / }).first()).toHaveAccessibleName('play Chrome Horizon')

  for (const [label, days] of [['7d', 7], ['1y', 365], ['all', 0]] as const) {
    await page.getByRole('button', { name: label, exact: true }).click()
    await expect(total(page)).toHaveText(String(playsWithin(days)))
  }
})

test('play all top tracks', async ({ page }) => {
  await openStats(page)
  await page.getByRole('button', { name: '▶ play all' }).click()
  await expectNowPlaying(page, 'Chrome Horizon')
  await expectAudible(page)
  await page.getByRole('button', { name: 'play Tea at 3am' }).click()
  await expectNowPlaying(page, 'Tea at 3am')
})

test('a play is recorded after 20 seconds of listening', async ({ page }) => {
  await page.clock.install()
  await page.goto('/catalog')
  await page.getByRole('textbox', { name: 'search the catalog and youtube music' }).fill('weathervane')
  await catalogRow(page, 'Weathervane').click()
  await expectNowPlaying(page, 'Weathervane')
  await expectAudible(page)

  const recorded = page.waitForRequest((r) => r.url().endsWith('/api/track/play') && r.method() === 'POST')
  await page.clock.fastForward(21_000)
  expect((await recorded).postDataJSON()).toMatchObject({ video_id: world.tracks.find((t) => t.title === 'Weathervane')!.id })

  await page.getByRole('button', { name: 'open menu' }).click()
  await page.getByRole('dialog', { name: 'menu' }).getByRole('link', { name: /stats/ }).click()
  await page.getByRole('button', { name: '7d', exact: true }).click()
  await expect(total(page)).toHaveText(String(playsWithin(7) + 1))
})

test('a preview never counts as a play', async ({ page }) => {
  await page.clock.install()
  let recorded = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/api/track/play')) recorded++
  })
  await page.goto('/catalog')
  await page.getByRole('textbox', { name: 'search the catalog and youtube music' }).fill('harbor lights')
  await page.getByRole('button', { name: 'preview' }).first().click()
  await expectAudible(page)
  await page.clock.fastForward(25_000)
  // Visiting stats round-trips the API, so a stray play POST would have landed by now.
  await openStats(page)
  await page.getByRole('button', { name: '7d', exact: true }).click()
  await expect(total(page)).toHaveText(String(playsWithin(7)))
  expect(recorded).toBe(0)
})
