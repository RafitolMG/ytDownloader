import type { Page } from '@playwright/test'
import { catalogRow, expect, expectAudible, expectNowPlaying, liked, playerBar, test, world } from './fixtures'

const albumTracks = (title: string) => world.tracks.filter((t) => t.album === title)
const albumCard = (page: Page, title: string, artist: string) => page.getByTitle(`${title} — ${artist}`, { exact: true })
const search = (page: Page) => page.getByRole('textbox', { name: 'search albums on youtube music' })

async function openQueue(page: Page) {
  await page.getByRole('button', { name: /^download queue/ }).click()
  return page.getByRole('dialog', { name: 'download queue' })
}

test('my albums are grouped from my library, fullest first', async ({ page }) => {
  await page.goto('/albums')
  await expect(page.getByText('▤ your albums')).toBeVisible()
  const noches = albumCard(page, 'Noches de Neón', 'Luna Vega')
  const likedOnNoches = liked.filter((t) => t.album === 'Noches de Neón').length
  await expect(noches).toContainText(`${likedOnNoches} ♪`)
  await expect(albumCard(page, 'Feedback Season', 'Velvet Static')).toContainText('1 ♪')
  // A non-library album never shows up here.
  await expect(albumCard(page, 'Smoke & Brass', 'The Blue Lantern Trio')).toHaveCount(0)

  await noches.getByRole('button', { name: 'play album' }).click()
  const owned = liked.filter((t) => t.album === 'Noches de Neón').map((t) => t.title)
  await expect(playerBar(page).title).toContainText(new RegExp(owned.join('|')))
  await expect(playerBar(page).root.getByText(`1/${owned.length}`)).toBeVisible()
  await expectAudible(page)
})

test('opening a library album resolves the full tracklist and what is missing', async ({ page }) => {
  const tracks = albumTracks('Noches de Neón')
  const owned = liked.filter((t) => t.album === 'Noches de Neón')
  const missing = tracks.filter((t) => !t.in_library)

  await page.goto('/albums')
  await albumCard(page, 'Noches de Neón', 'Luna Vega').click()
  await expect(page.getByText('◉ album')).toBeVisible()
  await expect(page.getByText(`${owned.length} of ${tracks.length} tracks · 2023 · ${missing.length} missing`)).toBeVisible()
  await expect(page.getByText('··· finding missing tracks ···')).toBeHidden()

  // Downloaded tracks are playable rows; the rest can only be previewed or fetched.
  for (const t of tracks.filter((x) => x.in_library)) await expect(catalogRow(page, t.title)).toBeVisible()
  for (const t of missing) {
    await expect(page.getByText(t.title, { exact: true })).toBeVisible()
    await expect(catalogRow(page, t.title)).toHaveCount(0)
  }

  await page.getByRole('button', { name: '▶ play album' }).click()
  await expectNowPlaying(page, tracks[0].title)
  await expect(playerBar(page).root.getByText(`1/${tracks.filter((x) => x.in_library).length}`)).toBeVisible()

  await page.getByRole('button', { name: `⬇ download missing (${missing.length})` }).click()
  await expect(page.getByRole('button', { name: `✓ queued ${missing.length}` })).toBeVisible()
  const queue = await openQueue(page)
  for (const t of missing) await expect(queue.getByText(t.title)).toBeVisible()

  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '← back' }).click()
  await expect(page.getByText('▤ your albums')).toBeVisible()
})

test('searching finds my albums first, then YouTube Music results', async ({ page }) => {
  await page.goto('/albums')
  await search(page).fill('luna vega')
  await expect(page.getByText('◉ album results')).toBeVisible()
  const sections = page.getByText(/^(▤ your albums|◉ album results)$/)
  await expect(sections).toHaveText(['▤ your albums', '◉ album results'])
  await expect(albumCard(page, 'Noches de Neón', 'Luna Vega')).toHaveCount(2)

  await search(page).fill('lantern')
  await expect(albumCard(page, 'Smoke & Brass', 'The Blue Lantern Trio')).toBeVisible()
  await expect(page.getByText('▤ your albums')).toHaveCount(0)

  await page.getByRole('button', { name: 'clear search' }).click()
  await expect(search(page)).toHaveValue('')
  await expect(page.getByText('◉ album results')).toHaveCount(0)
})

test('a YouTube Music album I own part of plays the owned tracks', async ({ page }) => {
  const tracks = albumTracks('Midnight Interstate')
  await page.goto('/albums')
  await search(page).fill('midnight interstate')
  // Library cards come first, so the YouTube Music one is the last match.
  const cards = albumCard(page, 'Midnight Interstate', 'Neon Drive 84')
  await expect(cards).toHaveCount(2)
  await cards.last().click()
  await expect(page.getByText('◉ album')).toBeVisible()
  await expect(page.getByText(`${tracks.length} tracks`)).toBeVisible()
  for (const t of tracks.filter((x) => x.in_library)) await expect(catalogRow(page, t.title)).toBeVisible()
  await expect(page.getByRole('button', { name: 'download to catalog' })).toHaveCount(tracks.filter((x) => !x.in_library).length)

  await page.getByRole('button', { name: '▶ play', exact: true }).click()
  await expectNowPlaying(page, tracks[0].title)
  await expectAudible(page)
})

test('download a whole album I have nothing of', async ({ page }) => {
  const tracks = albumTracks('Smoke & Brass')
  await page.goto('/albums')
  await search(page).fill('smoke brass')
  await albumCard(page, 'Smoke & Brass', 'The Blue Lantern Trio').click()
  await expect(page.getByText('◉ album')).toBeVisible()
  for (const t of tracks) await expect(page.getByText(t.title, { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: '▶ play', exact: true })).toHaveCount(0)

  await page.getByRole('button', { name: '⬇ download album' }).click()
  await expect(page.getByRole('button', { name: '✓ queued — see queue' })).toBeVisible()
  const queue = await openQueue(page)
  await expect(queue.getByText('Smoke & Brass').first()).toBeVisible()
})

test('a search with no albums says so', async ({ page }) => {
  await page.goto('/albums')
  await search(page).fill('qwertyuiop')
  await expect(page.getByText('◉ album results')).toBeVisible()
  await expect(page.getByText(/no albums? (found|match)/i)).toBeVisible()
})
