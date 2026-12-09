import type { Page } from '@playwright/test'
import { expect, test, toast, video, watchUrl } from './fixtures'

// The browser offers the desktop app (pages/DesktopAppPage.tsx). The app
// itself (desktop/) shows this same site, marks every page with
// window.__YTDL_DESKTOP__ and saves files through its Rust commands, which
// these tests stand in for.

const RELEASES = 'https://github.com/RafitolMG/ytDownloader/releases/latest/download/'
const BUILDS = {
  Windows: { 'Download .exe': 'YTDL-windows-x64-setup.exe' },
  macOS: { 'Download .dmg': 'YTDL-macos-universal.dmg' },
  Linux: {
    'Download AppImage': 'YTDL-linux-x86_64.AppImage',
    'Download .deb': 'YTDL-linux-amd64.deb',
    'Download .rpm': 'YTDL-linux-x86_64.rpm',
  },
}

const main = (page: Page) => page.getByRole('main')

async function openProfile(page: Page) {
  await page.getByRole('button', { name: 'Profile' }).click()
  const menu = page.getByRole('menu', { name: 'Profile' }).or(page.getByRole('dialog', { name: 'Profile' }))
  await expect(menu).toBeVisible()
  return menu
}

test('the profile menu offers the desktop app, with a build for each system @mobile', async ({ page }, testInfo) => {
  await page.goto('/library')
  const menu = await openProfile(page)
  await menu.getByRole('menuitem', { name: 'Desktop app' }).click()
  await expect(page).toHaveURL(/\/app$/)
  await expect(main(page).getByRole('heading', { name: 'Desktop app', level: 1 })).toBeVisible()

  for (const [system, files] of Object.entries(BUILDS)) {
    const card = main(page).getByRole('region', { name: system })
    for (const [label, file] of Object.entries(files)) {
      await expect(card.getByRole('link', { name: label })).toHaveAttribute('href', RELEASES + file)
    }
  }

  const first = main(page).getByRole('region').first()
  if (testInfo.project.name === 'mobile') {
    // Nothing to install on a phone: the page says where to open it.
    await expect(main(page).getByText('It doesn\'t install from a phone: open this page on your computer.')).toBeVisible()
    await expect(first).toHaveAccessibleName('Windows')
  } else {
    // Desktop Chrome reports Windows: its build leads.
    await expect(first).toHaveAccessibleName('Windows')
    await expect(main(page).getByText('It doesn\'t install from a phone', { exact: false })).toHaveCount(0)
  }
})

test.describe('inside the desktop app', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const calls: { cmd: string; args: Record<string, unknown> }[] = []
      Object.assign(window, {
        __desktopCalls: calls,
        __YTDL_DESKTOP__: { version: '1.0.0', site: location.origin },
        __TAURI_INTERNALS__: {
          invoke: async (cmd: string, args: Record<string, unknown>) => {
            calls.push({ cmd, args })
            return { name: args.filename, folder: 'Downloads' }
          },
        },
      })
    })
  })

  const calls = (page: Page) =>
    page.evaluate(() => (window as unknown as { __desktopCalls: { cmd: string; args: Record<string, string> }[] }).__desktopCalls)

  test('the menu leaves the app out, and its page says it is already running', async ({ page }) => {
    await page.goto('/library')
    const menu = await openProfile(page)
    await expect(menu.getByRole('menuitem', { name: 'Settings' })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'Desktop app' })).toHaveCount(0)

    await page.goto('/app')
    await expect(main(page).getByText("You're already using it: desktop app 1.0.0.", { exact: false })).toBeVisible()
  })

  test('exporting a playlist saves it through the app', async ({ page }) => {
    let browserDownload = false
    page.on('download', () => (browserDownload = true))
    await page.goto('/playlists/pl-late_night')
    await expect(main(page).getByRole('heading', { name: 'Late Night Drive', level: 1 })).toBeVisible()
    await main(page).getByRole('button', { name: 'More options', exact: true }).click()
    await page.getByRole('menu', { name: 'Late Night Drive' }).getByRole('menuitem', { name: 'Export' }).click()

    await expect(toast(page, 'Saved to Downloads')).toBeVisible()
    const [call] = await calls(page)
    expect(call.cmd).toBe('save_text')
    expect(call.args.filename).toBe('Late_Night_Drive.json')
    expect(JSON.parse(call.args.text).name).toBe('Late Night Drive')
    expect(browserDownload).toBe(false)
  })

  test('a video file is fetched by the app, carrying its own file token', async ({ page }) => {
    const bike = video(/Bike Chain/)
    let browserDownload = false
    page.on('download', () => (browserDownload = true))
    await page.goto('/search')
    await page.getByRole('search').getByRole('textbox', { name: 'Search songs, artists, albums or paste a link' }).fill(watchUrl(bike.id))
    await expect(page.getByRole('radiogroup', { name: 'What to do' })).toBeVisible()
    await main(page).getByRole('button', { name: /^720p/ }).first().click()
    await main(page).getByRole('button', { name: 'Download', exact: true }).click()
    await expect(main(page).getByRole('button', { name: 'Done', exact: true })).toBeVisible()

    await expect.poll(async () => (await calls(page)).length).toBe(1)
    const [call] = await calls(page)
    expect(call.cmd).toBe('save_url')
    expect(call.args.filename).toBe('Fixing_a_Squeaky_Bike_Chain_in_5_Minutes.mp4')
    const url = new URL(call.args.url)
    expect(url.origin).toBe(new URL(page.url()).origin)
    expect(url.pathname).toMatch(/^\/api\/file\/[\w-]+$/)
    expect(url.searchParams.get('mt')).toBeTruthy()
    expect(browserDownload).toBe(false)
  })
})
