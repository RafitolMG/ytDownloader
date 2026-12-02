import type { Page } from '@playwright/test'
import { expect, library, test, world } from './fixtures'

const OTHER_USERS = ['marta', 'javi', 'sofia']
// Each seeded crew member has four plays on top of the dev user's history.
const totalPlays = world.seed.dev_plays.reduce((n, [, ago]) => n + ago.length, 0) + OTHER_USERS.length * 4

async function openAdmin(page: Page, tab?: string) {
  await page.goto('/')
  await page.getByRole('button', { name: 'open menu' }).click()
  await page.getByRole('dialog', { name: 'menu' }).getByRole('link', { name: /admin/ }).click()
  await expect(page).toHaveURL(/\/admin$/)
  await expect(page.getByText('░▒▓ admin console ▓▒░')).toBeVisible()
  if (tab) await page.getByRole('button', { name: tab, exact: true }).click()
}

const statCard = (page: Page, label: string) =>
  page.getByText(label, { exact: true }).locator('xpath=../following-sibling::div[1]')
const listRow = (page: Page, text: string) => page.getByRole('listitem').filter({ hasText: text })

// "users" are people who have signed in (a session row). Under DEV_AUTH_BYPASS
// the dev user never does, so only the seeded crew count.
test('overview counts what is in the system', async ({ page }) => {
  await openAdmin(page)
  await expect(statCard(page, 'users')).toHaveText(String(OTHER_USERS.length))
  await expect(statCard(page, 'tracks')).toHaveText(String(library.length))
  await expect(statCard(page, 'plays')).toHaveText(String(totalPlays))
  await expect(statCard(page, 'playlists')).toHaveText(String(world.seed.playlists.length))
  await expect(statCard(page, 'active jobs')).toHaveText('0')
  await expect(statCard(page, 'storage')).toHaveText(/\d+(\.\d+)? (KB|MB)/)
})

test('users tab lists everyone with their role', async ({ page }) => {
  await openAdmin(page, 'users')
  await expect(listRow(page, 'u-marta')).toContainText('USER')
  await expect(listRow(page, 'u-javi')).toContainText('USER')
  await expect(listRow(page, 'u-sofia')).toContainText('ADMIN')
  for (const u of OTHER_USERS) await expect(listRow(page, u).first()).toBeVisible()
})

test('jobs tab retries and deletes any job', async ({ page }) => {
  await openAdmin(page, 'jobs')
  const failed = listRow(page, 'Starlight Diary')
  await expect(failed).toContainText('error')
  await failed.getByTitle('retry job').click()
  await expect(listRow(page, 'Starlight Diary').filter({ hasText: 'done' })).toHaveCount(1)

  const cancelled = listRow(page, 'A Slow Morning in Lisbon')
  await cancelled.getByRole('button', { name: '✕ del' }).click()
  await cancelled.getByTitle('confirm').click()
  await expect(cancelled).toHaveCount(0)
})

test('jobs tab cancels a running job', async ({ page, request, apiURL }) => {
  const slow = world.videos.find((v) => v.slow)!
  const res = await request.post(`${apiURL}/api/download`, {
    data: { url: `https://www.youtube.com/watch?v=${slow.id}`, format_code: '160', resolution: '144p', ext: 'mp4' },
  })
  expect(res.ok()).toBeTruthy()

  await openAdmin(page, 'jobs')
  const row = listRow(page, slow.title)
  await expect(row).toContainText('downloading')
  await row.getByTitle('cancel job').click()
  await expect(row).toContainText('cancelled')
})

test('storage tab sorts tracks and deletes one everywhere', async ({ page }) => {
  await openAdmin(page, 'storage')
  await page.getByRole('button', { name: 'popular', exact: true }).click()
  await expect(page.getByRole('listitem').filter({ hasText: /\d:\d\d/ }).first()).toContainText('Fuego Lento')

  const row = listRow(page, 'Basement Show')
  await row.getByRole('button', { name: '✕ del' }).click()
  await row.getByTitle('confirm').click()
  await expect(row).toHaveCount(0)

  await page.goto('/catalog')
  await page.getByRole('textbox', { name: 'search the catalog and youtube music' }).fill('basement show')
  await expect(page.getByRole('button', { name: 'play Basement Show', exact: true })).toHaveCount(0)
})

test('storage maintenance actions report what they touched', async ({ page }) => {
  await openAdmin(page, 'storage')
  await page.getByRole('button', { name: '✦ tidy artists' }).click()
  await expect(page.getByRole('button', { name: /^✓ cleaned \d+\/\d+$/ })).toBeVisible()
  await page.getByRole('button', { name: '◈ backfill metadata' }).click()
  await expect(page.getByRole('button', { name: /^✓ filled \d+\/\d+$/ })).toBeVisible()
  await page.getByRole('button', { name: '◉ refetch artists' }).click()
  await expect(page.getByRole('button', { name: new RegExp(`^✓ refetched \\d+/${library.length}$`) })).toBeVisible({ timeout: 20_000 })
})

test('system tab shows extraction, cookies, database and disk', async ({ page }) => {
  await openAdmin(page, 'system')
  for (const heading of ['extraction', 'cookies', 'database', 'library disk']) {
    await expect(page.getByText(heading, { exact: true })).toBeVisible()
  }
  await expect(page.getByText('yt-dlp', { exact: true })).toBeVisible()
  await expect(page.getByText('free', { exact: true })).toBeVisible()
})
