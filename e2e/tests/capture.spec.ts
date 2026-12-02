import type { Page } from '@playwright/test'
import { catalogRow, expect, holdProgressSocketUntilFinished, test, toast, track, video, watchUrl, world } from './fixtures'

const input = (page: Page) => page.getByPlaceholder('search or paste URL...')
const download = (page: Page) => page.getByRole('button', { name: '▼ download', exact: true })
// /api/resolutions carries no title for a single video: it arrives with the
// job's metadata once the download starts.
const awaiting = (page: Page) => page.getByRole('heading', { name: '⊹ awaiting signal… ⊹' })
const jobRow = (page: Page, text: string | RegExp) => page.getByTestId('job-row').filter({ hasText: text })

async function analyze(page: Page, url: string) {
  await page.goto('/')
  await input(page).fill(url)
  await expect(page.getByRole('button', { name: '──▶ analyze' })).toBeEnabled()
  await input(page).press('Enter')
}

test.describe('single video', () => {
  test('pick a resolution, download, and the file is saved', async ({ page }) => {
    const bike = video(/Bike Chain/)
    await page.goto('/')
    await input(page).fill('squeaky bike')
    await input(page).press('Enter')
    await page.getByRole('button', { name: new RegExp(bike.title) }).click()

    await expect(page.getByText('// signal acquired')).toBeVisible()
    await expect(awaiting(page)).toBeVisible()
    await expect(page.getByText('▼ to device · download as video')).toBeVisible()
    await expect(page.getByText('♥ add to library')).toHaveCount(0)
    for (const r of ['1080p', '720p', '360p', '144p']) {
      await expect(page.getByRole('button', { name: new RegExp(`${r}\\b`) })).toBeVisible()
    }
    await page.getByRole('button', { name: /720p/ }).click()
    await expect(page.getByRole('button', { name: /◆ 720p/ })).toBeVisible()

    const saved = page.waitForEvent('download')
    await download(page).click()
    await expect(page.getByRole('heading', { name: `⊹ ${bike.title} ⊹` })).toBeVisible()
    await expect(page.getByText(`${bike.channel} • `)).toBeVisible()
    await expect(page.getByText('✓ complete')).toBeVisible()
    const file = await saved
    expect(file.suggestedFilename()).toBe('Fixing_a_Squeaky_Bike_Chain_in_5_Minutes.mp4')
    expect(await file.failure()).toBeNull()

    await page.getByRole('button', { name: /^download queue/ }).click()
    const queue = page.getByRole('dialog', { name: 'download queue' })
    await expect(queue.getByTestId('job-row').filter({ hasText: bike.title })).toContainText('done')
  })

  test('a music track goes straight into the library', async ({ page }) => {
    const t = track('Calle Ocho')
    await analyze(page, watchUrl(t.id))
    await expect(awaiting(page)).toBeVisible()
    await page.getByRole('button', { name: /♥ add to library/ }).click()
    await expect(page.getByRole('button', { name: /◆ ♥ add to library/ })).toBeVisible()
    await download(page).click()
    await expect(page.getByRole('heading', { name: `⊹ ${t.title} ⊹` })).toBeVisible()

    await expect(page.getByText('✓ complete')).toBeVisible()
    await expect(page.getByText('✓ track imported')).toBeVisible()
    await expect(page.getByText('1 new')).toBeVisible()
    await page.getByRole('link', { name: '♪ view liked songs' }).click()
    await expect(page).toHaveURL(/\/playlists\/liked$/)
    await page.getByRole('textbox', { name: 'search your liked songs' }).fill(t.title)
    await expect(catalogRow(page, t.title)).toBeVisible()
  })

  test('a music track can also be saved as a flac file', async ({ page }) => {
    const t = track('Driftwood')
    await analyze(page, `https://youtu.be/${t.id}`)
    await page.getByRole('button', { name: /flac/ }).click()
    const saved = page.waitForEvent('download')
    await download(page).click()
    await expect(page.getByText('✓ complete')).toBeVisible()
    expect((await saved).suggestedFilename()).toMatch(/Driftwood.*\.flac$/)
    await expect(page.getByText('✓ track imported')).toHaveCount(0)
  })

  // BUG: if the job is already finished when /ws/progress connects, the backend
  // sends one terminal `snapshot` and closes. useCapture's `snapshot` case
  // (frontend/src/features/capture/useCapture.ts:169) only copies the status,
  // so onclose (:275) treats the close as a dropped connection: the page shows
  // "lost connection to backend" and never saves the finished file. Short
  // downloads on a fast box hit this; the socket is held back to force it.
  test('a download that finishes before the progress socket connects still completes', async ({ page, apiURL }) => {
    test.fail()
    await holdProgressSocketUntilFinished(page, apiURL)
    const t = track('Driftwood')
    await analyze(page, watchUrl(t.id))
    await page.getByRole('button', { name: /mp3 · 192/ }).click()
    const saved = page.waitForEvent('download', { timeout: 15_000 })
    await download(page).click()
    await expect(page.getByText('✓ complete')).toBeVisible()
    expect((await saved).suggestedFilename()).toMatch(/Driftwood.*\.mp3$/)
  })

  test('progress shows while transmitting, and abort cancels the job', async ({ page }) => {
    const slow = world.videos.find((v) => v.slow)!
    await analyze(page, watchUrl(slow.id))
    await page.getByRole('button', { name: /144p/ }).click()
    await download(page).click()
    await expect(page.getByText('▶ transmitting')).toBeVisible()
    await expect(page.getByText(/▓/).first()).toBeVisible()
    const abort = page.getByRole('button', { name: '✕ abort' })
    await expect(abort).toBeEnabled()
    await abort.click()

    // Cancelling drops back to the idle capture view.
    await expect(page.getByText('// signal acquired')).toBeHidden()
    await page.goto('/queue')
    await expect(jobRow(page, slow.title)).toContainText('cancelled')
  })

  test('an unavailable video reports the extractor error', async ({ page }) => {
    await analyze(page, watchUrl(world.unavailable[0]))
    await expect(toast(page, /Private video/)).toBeVisible()
    await expect(page.getByText('// signal acquired')).toHaveCount(0)
  })

  test('a URL that is not a video is rejected', async ({ page }) => {
    await analyze(page, 'https://example.com/not-a-video')
    await expect(page.getByRole('status').filter({ hasText: /url|unsupported|invalid/i })).toBeVisible()
  })
})

test.describe('playlists', () => {
  const pl = world.playlists[0]
  const plTracks = pl.track_ids.map((id) => world.tracks.find((t) => t.id === id)!)

  test('import a playlist URL into the library', async ({ page }) => {
    await analyze(page, `https://www.youtube.com/playlist?list=${pl.id}`)
    await expect(page.getByText('// playlist acquired')).toBeVisible()
    await expect(page.getByRole('heading', { name: `⊹ ${pl.title} ⊹` })).toBeVisible()
    await expect(page.getByText(`${plTracks.length} tracks`, { exact: true })).toBeVisible()
    for (const t of plTracks) await expect(page.getByText(t.title, { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /◆ ♪ import to library/ })).toBeVisible()

    await download(page).click()
    await expect(page.getByText('✓ playlist imported')).toBeVisible()
    const fresh = plTracks.filter((t) => !t.in_library).length
    await expect(page.getByText(`${fresh} new`)).toBeVisible()
    await expect(page.getByText(`${plTracks.length - fresh} reused`)).toBeVisible()

    await page.getByRole('link', { name: '♪ view liked songs' }).click()
    for (const t of plTracks) {
      await page.getByRole('textbox', { name: 'search your liked songs' }).fill(t.title)
      await expect(catalogRow(page, t.title)).toBeVisible()
    }
  })

  test('download a playlist as a zip', async ({ page }) => {
    await analyze(page, `https://www.youtube.com/playlist?list=${pl.id}`)
    await page.getByRole('button', { name: /▼ download as zip/ }).click()
    await expect(page.getByText('zip · audio quality')).toBeVisible()
    await page.getByRole('button', { name: /mp3 · 192/ }).click()
    const saved = page.waitForEvent('download')
    await download(page).click()
    await expect(page.getByText('✓ complete')).toBeVisible()
    expect((await saved).suggestedFilename()).toMatch(/\.zip$/)
  })
})

test.describe('download queue', () => {
  test('lists past jobs and filters them', async ({ page }) => {
    await page.goto('/queue')
    await expect(page.getByText('░▒▓ event log ▓▒░')).toBeVisible()
    const rows = page.getByTestId('job-row')
    await expect(rows).toHaveCount(world.seed.jobs.length)
    await expect(jobRow(page, 'Starlight Diary')).toContainText('⚠ HTTP Error 403: Forbidden')
    await expect(jobRow(page, 'Road Trip Anthems 2024')).toContainText(/playlist · 4/)

    await page.getByRole('button', { name: 'broken', exact: true }).click()
    await expect(rows).toHaveCount(2)
    await page.getByRole('button', { name: 'done', exact: true }).click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Satellite Heart')
    await page.getByRole('button', { name: 'active', exact: true }).click()
    await expect(rows).toHaveCount(0)
    await expect(page.getByText('no jobs match the filter')).toBeVisible()
    await page.getByRole('button', { name: 'all', exact: true }).click()
    await expect(rows).toHaveCount(world.seed.jobs.length)
  })

  test('retry a failed job', async ({ page }) => {
    await page.goto('/queue')
    await jobRow(page, 'Starlight Diary').getByRole('button', { name: '↻ retry' }).click()
    await expect(page.getByTestId('job-row')).toHaveCount(world.seed.jobs.length + 1)
    await expect(jobRow(page, 'Starlight Diary').filter({ hasText: 'done' })).toHaveCount(1)

    await page.goto('/playlists/liked')
    await page.getByRole('textbox', { name: 'search your liked songs' }).fill('Starlight Diary')
    await expect(catalogRow(page, 'Starlight Diary')).toBeVisible()
  })

  test('delete a job after confirming', async ({ page }) => {
    await page.goto('/queue')
    const row = jobRow(page, 'A Slow Morning in Lisbon')
    await row.getByRole('button', { name: '⌫ delete' }).click()
    await row.getByTitle('confirm').click()
    await expect(row).toHaveCount(0)
    await expect(page.getByTestId('job-row')).toHaveCount(world.seed.jobs.length - 1)
    await page.reload()
    await expect(page.getByTestId('job-row')).toHaveCount(world.seed.jobs.length - 1)
  })

  test('abort a running job from the header drawer', async ({ page }) => {
    const slow = world.videos.find((v) => v.slow)!
    await analyze(page, watchUrl(slow.id))
    await page.getByRole('button', { name: /144p/ }).click()
    await download(page).click()
    await expect(page.getByText('▶ transmitting')).toBeVisible()

    await page.getByRole('button', { name: /^download queue/ }).click()
    const queue = page.getByRole('dialog', { name: 'download queue' })
    const row = queue.getByTestId('job-row').filter({ hasText: slow.title })
    await expect(row).toContainText('downloading')
    await row.getByRole('button', { name: '✕ abort' }).click()
    await expect(row).toContainText('cancelled')
    await queue.getByRole('button', { name: 'close queue' }).click()
    await expect(page.getByText('▶ transmitting')).toBeHidden()
  })
})
