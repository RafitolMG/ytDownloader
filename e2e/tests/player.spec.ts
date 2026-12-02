import type { Page } from '@playwright/test'
import {
  audioState,
  byId,
  expect,
  expectAudible,
  expectNowPlaying,
  playerBar,
  seedPlaylist,
  seekNearEnd,
  test,
} from './fixtures'

const lateNight = seedPlaylist('late_night')
const lateNightTitles = lateNight.track_ids.map((id) => byId(id).title)

async function playLateNight(page: Page) {
  await page.goto('/playlists/pl-late_night')
  await page.getByRole('button', { name: '▶ play all' }).click()
  await expectNowPlaying(page, lateNightTitles[0])
  await expectAudible(page)
}

test('play and pause drive the real audio element @mobile', async ({ page }) => {
  await playLateNight(page)
  const bar = playerBar(page)
  expect((await audioState(page)).src).toContain(`/api/track/${lateNight.track_ids[0]}/stream`)

  await bar.pause.click()
  await expect(bar.play).toBeVisible()
  await expect.poll(async () => (await audioState(page)).paused).toBe(true)

  await bar.play.click()
  await expect(bar.pause).toBeVisible()
  await expectAudible(page)
})

test('next and prev step through the queue @mobile', async ({ page }) => {
  await playLateNight(page)
  const bar = playerBar(page)

  await bar.next.click()
  await expectNowPlaying(page, lateNightTitles[1])
  await bar.next.click()
  await expectNowPlaying(page, lateNightTitles[2])
  await bar.prev.click()
  await expectNowPlaying(page, lateNightTitles[1])
  await expectAudible(page)
})

test('prev restarts the track once it is a few seconds in', async ({ page }) => {
  await playLateNight(page)
  await page.locator('audio').evaluate((a: HTMLAudioElement) => { a.currentTime = 10 })
  await playerBar(page).prev.click()
  await expectNowPlaying(page, lateNightTitles[0])
  await expect.poll(async () => (await audioState(page)).time).toBeLessThan(5)
})

test('the scrubber seeks by click and by keyboard', async ({ page }) => {
  await playLateNight(page)
  const { seek } = playerBar(page)
  await expect.poll(async () => (await audioState(page)).duration).toBeGreaterThan(25)

  const box = (await seek.boundingBox())!
  await seek.click({ position: { x: box.width * 0.5, y: box.height / 2 } })
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(13)
  const afterClick = (await audioState(page)).time
  expect(afterClick).toBeLessThan(20)

  await seek.focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(afterClick + 4)
  await expect(seek).toHaveAttribute('aria-valuenow', /^(1[89]|2\d)$/)
})

test('volume slider and mute', async ({ page }) => {
  await playLateNight(page)
  const bar = playerBar(page)

  await bar.volume.fill('0.3')
  await expect.poll(async () => (await audioState(page)).volume).toBeCloseTo(0.3, 2)

  await bar.mute.click()
  await expect(bar.root.getByRole('button', { name: 'unmute' })).toBeVisible()
  await expect.poll(async () => (await audioState(page)).volume).toBe(0)

  await bar.root.getByRole('button', { name: 'unmute' }).click()
  await expect.poll(async () => (await audioState(page)).volume).toBe(1)
})

test('shuffle keeps the current track and every queued one', async ({ page }) => {
  await playLateNight(page)
  const bar = playerBar(page)
  await expect(bar.shuffle).toHaveAttribute('aria-pressed', 'false')

  await bar.shuffle.click()
  await expect(bar.root.getByRole('button', { name: 'shuffle on' })).toHaveAttribute('aria-pressed', 'true')
  await expectNowPlaying(page, lateNightTitles[0])

  await bar.queueButton.click()
  const queue = page.getByTestId('play-queue')
  for (const title of lateNightTitles) await expect(queue.getByText(title, { exact: true })).toBeVisible()
  await expect(queue.getByTitle('remove from queue')).toHaveCount(lateNightTitles.length - 1)

  await bar.next.click()
  await expect(bar.title).not.toContainText(lateNightTitles[0])
  await bar.root.getByRole('button', { name: 'shuffle on' }).click()
  await expect(bar.shuffle).toHaveAttribute('aria-pressed', 'false')
})

test('repeat cycles off → all → one, and repeat-one replays the track', async ({ page }) => {
  await playLateNight(page)
  const bar = playerBar(page)
  await expect(bar.repeat).toHaveAccessibleName('repeat: off')
  await bar.repeat.click()
  await expect(bar.repeat).toHaveAccessibleName('repeat: all')
  await bar.repeat.click()
  await expect(bar.repeat).toHaveAccessibleName('repeat: one')

  await seekNearEnd(page)
  await expect.poll(async () => (await audioState(page)).time).toBeLessThan(5)
  await expectNowPlaying(page, lateNightTitles[0])
  await expectAudible(page)

  await bar.repeat.click()
  await expect(bar.repeat).toHaveAccessibleName('repeat: off')
})

test('repeat-all wraps from the last track back to the first', async ({ page }) => {
  await playLateNight(page)
  const bar = playerBar(page)
  await bar.queueButton.click()
  const last = lateNightTitles[lateNightTitles.length - 1]
  await page.getByTestId('play-queue').getByRole('button', { name: new RegExp(last) }).click()
  await expectNowPlaying(page, last)
  await expect(bar.root.getByText(`${lateNightTitles.length}/${lateNightTitles.length}`)).toBeVisible()

  await bar.repeat.click()
  await expect(bar.repeat).toHaveAccessibleName('repeat: all')
  await seekNearEnd(page)
  await expectNowPlaying(page, lateNightTitles[0])
  await expect(bar.root.getByText(`1/${lateNightTitles.length}`)).toBeVisible()
})

test('a track ending advances to the next one', async ({ page }) => {
  await playLateNight(page)
  await seekNearEnd(page)
  await expectNowPlaying(page, lateNightTitles[1])
  await expectAudible(page)
})

test('play queue panel: jump, remove and save as a playlist', async ({ page }) => {
  await playLateNight(page)
  const bar = playerBar(page)
  await bar.queueButton.click()
  const queue = page.getByTestId('play-queue')
  await expect(queue.getByText('░▒▓ play queue ▓▒░')).toBeVisible()

  await queue.getByRole('button', { name: new RegExp(lateNightTitles[2]) }).click()
  await expectNowPlaying(page, lateNightTitles[2])

  // Drop the track right after the current one: playback must skip it.
  const row = queue.locator('li').filter({ hasText: lateNightTitles[3] })
  await row.getByTitle('remove from queue').click()
  await expect(queue.getByText(lateNightTitles[3], { exact: true })).toHaveCount(0)
  await expect(queue.locator('li')).toHaveCount(lateNightTitles.length - 1)
  await bar.next.click()
  await expectNowPlaying(page, lateNightTitles[4])

  await queue.getByRole('button', { name: /save queue/ }).click()
  await queue.getByPlaceholder('playlist name').fill('Queue Snapshot')
  await queue.getByRole('button', { name: 'save', exact: true }).click()
  await expect(page).toHaveURL(/\/playlists\/(?!pl-late_night)[\w-]+$/)
  await expect(page.getByRole('heading', { name: 'Queue Snapshot' })).toBeVisible()
  await expect(page.getByText(`${lateNightTitles.length - 1} tracks`)).toBeVisible()
  await expect(page.getByRole('button', { name: `play ${lateNightTitles[3]}`, exact: true })).toHaveCount(0)

  await expect(queue).toBeVisible()
  await queue.getByRole('button', { name: 'close queue' }).click()
  await expect(queue).toBeHidden()
})

// BUG: removeFromQueueAt (AudioPlayerProvider.tsx:316-322) only drops the entry
// from `order`, but the bar's counter (PlayerBar.tsx:232) divides by
// `queue.length`, so after removing a track it still reports the old total.
test('the queue counter total drops when a track is removed', async ({ page }) => {
  test.fail()
  await playLateNight(page)
  const bar = playerBar(page)
  await expect(bar.root.getByText(`1/${lateNightTitles.length}`)).toBeVisible()
  await bar.queueButton.click()
  await page.getByTestId('play-queue').locator('li').filter({ hasText: lateNightTitles[1] })
    .getByTitle('remove from queue').click()
  await expect(bar.root.getByText(`1/${lateNightTitles.length - 1}`)).toBeVisible({ timeout: 3_000 })
})

// BUG: toggleShuffle (AudioPlayerProvider.tsx:457) rebuilds the order as
// 0..order.length-1 over `queue`, so a track removed from the play queue comes
// back (and the last queued track silently drops out) once shuffle is toggled.
test('a track removed from the queue stays removed after toggling shuffle', async ({ page }) => {
  test.fail()
  await playLateNight(page)
  const bar = playerBar(page)
  await bar.queueButton.click()
  const queue = page.getByTestId('play-queue')
  await queue.locator('li').filter({ hasText: lateNightTitles[1] }).getByTitle('remove from queue').click()
  await expect(queue.getByText(lateNightTitles[1], { exact: true })).toHaveCount(0)

  await bar.shuffle.click()
  await expect(bar.root.getByRole('button', { name: 'shuffle on' })).toBeVisible()
  await expect(queue.getByText(lateNightTitles[1], { exact: true })).toHaveCount(0, { timeout: 3_000 })
  await expect(queue.getByText(lateNightTitles.at(-1)!, { exact: true })).toHaveCount(1, { timeout: 3_000 })
})

test('add to queue and play next from a track menu', async ({ page }) => {
  await playLateNight(page)
  const bar = playerBar(page)
  const search = page.getByRole('textbox', { name: 'search your liked songs' })

  // Filtered down so each row sits at the top and its menu needs no scrolling
  // (the menu closes on scroll by design).
  await page.getByRole('link', { name: 'playlists', exact: true }).click()
  await page.getByRole('link', { name: /Liked Songs/ }).click()
  const extra = byId(seedPlaylist('gym').track_ids[0]).title
  await search.fill(extra)
  await page.getByRole('button', { name: `play ${extra}`, exact: true }).getByTitle('track actions').click()
  await page.getByRole('button', { name: /add to queue/ }).click()

  const nextUp = byId(seedPlaylist('sunday').track_ids[0]).title
  await search.fill(nextUp)
  await page.getByRole('button', { name: `play ${nextUp}`, exact: true }).getByTitle('track actions').click()
  await page.getByRole('button', { name: /play next/ }).click()

  await bar.queueButton.click()
  const rows = page.getByTestId('play-queue').locator('li')
  await expect(rows).toHaveCount(lateNightTitles.length + 2)
  await expect(rows.nth(1)).toContainText(nextUp)
  await expect(rows.last()).toContainText(extra)

  await bar.next.click()
  await expectNowPlaying(page, nextUp)
})

test('reaching the end of the queue continues with radio from the library', async ({ page }) => {
  await page.goto('/playlists/liked')
  await page.getByRole('textbox', { name: 'search your liked songs' }).fill('Fuego')
  await expect(page.getByRole('button', { name: /^play / })).toHaveCount(1)
  await page.getByRole('button', { name: '▶ play all' }).click()
  await expectNowPlaying(page, 'Fuego Lento')
  await expectAudible(page)

  const radio = page.waitForResponse((r) => r.url().includes('/api/catalog/radio/') && r.ok())
  await seekNearEnd(page)
  await radio
  const bar = playerBar(page)
  await expect(bar.title).not.toContainText('Fuego Lento')
  await expect(bar.root.getByText(/^2\/\d+$/)).toBeVisible()
  await expectAudible(page)
})

test('queue, track and position survive a reload @mobile', async ({ page }) => {
  await playLateNight(page)
  const bar = playerBar(page)
  await bar.next.click()
  await expectNowPlaying(page, lateNightTitles[1])
  await page.locator('audio').evaluate((a: HTMLAudioElement) => { a.currentTime = 12 })
  await bar.pause.click()
  await expect.poll(() =>
    page.evaluate(() => [
      Number(localStorage.getItem('ytdl.player.position')),
      JSON.parse(localStorage.getItem('ytdl.player.v1') ?? '{}').pos,
    ]),
  ).toEqual([12, 1])

  await page.reload()
  await expectNowPlaying(page, lateNightTitles[1])
  await expect(bar.play).toBeVisible()
  await expect(bar.seek).toHaveAttribute('aria-valuenow', '12')
  expect((await audioState(page)).paused).toBe(true)

  await bar.play.click()
  await expectAudible(page)
  expect((await audioState(page)).time).toBeGreaterThanOrEqual(12)
})

test('now playing view mirrors the queue and closes', async ({ page }) => {
  await playLateNight(page)
  await playerBar(page).title.click()
  const close = page.getByRole('button', { name: 'close now playing' })
  await expect(close).toBeVisible()
  await expect(page.getByText('░ up next ░')).toBeVisible()
  await page.getByRole('button', { name: 'next', exact: true }).last().click()
  await expectNowPlaying(page, lateNightTitles[1])
  await close.click()
  await expect(close).toBeHidden()
})

test('keyboard shortcuts control playback', async ({ page }) => {
  await playLateNight(page)
  const bar = playerBar(page)
  await page.locator('body').click({ position: { x: 5, y: 5 } })

  await page.keyboard.press('Space')
  await expect(bar.play).toBeVisible()
  await page.keyboard.press('Space')
  await expect(bar.pause).toBeVisible()
  await page.keyboard.press('Shift+ArrowRight')
  await expectNowPlaying(page, lateNightTitles[1])
  await page.keyboard.press('s')
  await expect(bar.shuffle).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('r')
  await expect(bar.repeat).toHaveAccessibleName('repeat: all')
  await page.keyboard.press('m')
  await expect.poll(async () => (await audioState(page)).volume).toBe(0)
})

test('closing the player stops playback and hides the bar', async ({ page }) => {
  await playLateNight(page)
  await playerBar(page).close.click()
  await expect(playerBar(page).root).toBeHidden()
  await expect.poll(async () => (await audioState(page)).paused).toBe(true)
})
