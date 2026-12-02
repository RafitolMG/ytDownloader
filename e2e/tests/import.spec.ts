import type { Page } from '@playwright/test'
import { catalogRow, expect, holdProgressSocketUntilFinished, test, world } from './fixtures'

const source = (page: Page) => page.getByPlaceholder(/^Paste a public Spotify playlist/)
const importButton = (page: Page) => page.getByRole('button', { name: '⬇ import' })

async function openImport(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'open menu' }).click()
  await page.getByRole('dialog', { name: 'menu' }).getByRole('link', { name: /import/ }).click()
  await expect(page).toHaveURL(/\/import$/)
  await expect(page.getByText('░▒▓ bulk import ▓▒░')).toBeVisible()
}

async function expectLiked(page: Page, titles: string[]) {
  await page.goto('/playlists/liked')
  for (const title of titles) {
    await page.getByRole('textbox', { name: 'search your liked songs' }).fill(title)
    await expect(catalogRow(page, title)).toBeVisible()
  }
}

test('import a public Spotify playlist', async ({ page }) => {
  const sp = world.spotify[0]
  await openImport(page)
  await expect(importButton(page)).toBeDisabled()
  await source(page).fill(`https://open.spotify.com/playlist/${sp.id}`)
  await importButton(page).click()

  // The playlist name/count header is not asserted: it comes from a `metadata`
  // event that is lost whenever it fires before the socket subscribes (see the
  // snapshot bug below).
  await expect(page.getByText('✓ import complete')).toBeVisible()
  await expect(page.getByText('✓ 2 new')).toBeVisible()
  await expect(page.getByText('↺ 1 already had')).toBeVisible()
  await expect(page.getByText('✕ 1 no match')).toBeVisible()
  await expect(page.getByText('// no match / failed (1)')).toBeVisible()
  await expect(page.getByText('Imaginary Song Nobody Recorded')).toBeVisible()
  await expect(importButton(page)).toBeEnabled()

  await expectLiked(page, ['Verano Eterno', 'Late Bus Home', 'Paper Lanterns'])
})

test('import a pasted "Artist - Title" list', async ({ page }) => {
  await openImport(page)
  await source(page).fill('Glass Harbor - Driftwood\nNeon Drive 84 - Chrome Horizon\n')
  await importButton(page).click()
  await expect(page.getByRole('button', { name: '··· importing' })).toBeDisabled()
  await expect(page.getByText('✓ import complete')).toBeVisible()
  await expect(page.getByText('✓ 1 new')).toBeVisible()
  await expect(page.getByText('↺ 1 already had')).toBeVisible()
  await expectLiked(page, ['Driftwood', 'Chrome Horizon'])
})

test('upload a CSV tracklist', async ({ page }) => {
  await openImport(page)
  await page.locator('input[type="file"]').setInputFiles({
    name: 'tracks.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('artist,title\nThe Blue Lantern Trio,Midnight at Mabel\'s\nSolenne,Signal Lost\n'),
  })
  await expect(source(page)).toHaveValue(/Midnight at Mabel's/)
  await importButton(page).click()
  await expect(page.getByText('✓ import complete')).toBeVisible()
  await expect(page.getByText('✓ 2 new')).toBeVisible()
  await expectLiked(page, ["Midnight at Mabel's", 'Signal Lost'])
})

// BUG: when the import job is already finished by the time /ws/progress
// connects, the backend sends a single `snapshot` and closes. ImportPage's
// socket handler (frontend/src/pages/ImportPage.tsx:58) has no `snapshot` case,
// so onclose (:111) reports "lost connection — the import may still be
// running" instead of the result. A list where nothing matches finishes in
// milliseconds, so this is what users usually see for it. The same gap drops
// the playlist name/count header whenever `metadata` fires before the socket
// subscribes. The socket is held back here to make the race deterministic.
test('an import that finishes before the progress socket connects still shows its result', async ({ page, apiURL }) => {
  test.fail()
  const sp = world.spotify[0]
  await holdProgressSocketUntilFinished(page, apiURL)
  await openImport(page)
  await source(page).fill(`https://open.spotify.com/playlist/${sp.id}`)
  await importButton(page).click()
  await expect(page.getByText('✓ import complete')).toBeVisible()
  await expect(page.getByText('✓ 2 new')).toBeVisible()
  await expect(page.getByText(sp.name)).toBeVisible()
})

test('a private or unknown Spotify playlist is reported', async ({ page }) => {
  await openImport(page)
  await source(page).fill('https://open.spotify.com/playlist/0000000000000000000000')
  await importButton(page).click()
  await expect(page.getByText(/^⚠ /)).toBeVisible()
  await expect(page.getByText('✓ import complete')).toHaveCount(0)
})
