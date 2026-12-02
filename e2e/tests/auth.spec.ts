// Runs against the second backend (no DEV_AUTH_BYPASS) whose HomeAuth is the
// in-process fake from server/fakes.py: rafa/correct-horse (ADMIN, owns the
// seeded library) and lola/lola-pass-123 (a USER with nothing yet).
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'

const USERS = {
  rafa: { password: 'correct-horse', role: 'ADMIN' },
  lola: { password: 'lola-pass-123', role: 'USER' },
} as const

async function fillLogin(page: Page, username: string, password: string) {
  await page.getByPlaceholder('username or email').fill(username)
  await page.getByPlaceholder('••••••••').fill(password)
  await page.getByRole('button', { name: '▶ jack in' }).click()
}

async function login(page: Page, name: keyof typeof USERS) {
  await page.goto('/login')
  await fillLogin(page, name, USERS[name].password)
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByPlaceholder('search or paste URL...')).toBeVisible()
}

const menu = (page: Page) => page.getByRole('dialog', { name: 'menu' })

test('protected pages redirect to login', async ({ page }) => {
  for (const path of ['/', '/catalog', '/playlists/pl-gym', '/stats', '/admin']) {
    await page.goto(path)
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('button', { name: '▶ jack in' })).toBeVisible()
  }
})

// BUG: the API client calls the global 401 handler for *every* 401
// (frontend/src/shared/api/client.ts:151), including the boot-time whoami of a
// signed-out visitor. That handler (frontend/src/features/auth/AuthProvider.tsx:130-134)
// does navigate('/login') with no state, so it beats RequireAuth's
// <Navigate state={{ from }}> (RequireAuth.tsx:20) and the deep link is lost:
// after logging in you land on "/" instead of the page you opened.
test('a protected deep link goes through login and back', async ({ page }) => {
  test.fail()
  await page.goto('/playlists/pl-gym')
  await expect(page).toHaveURL(/\/login$/)
  await fillLogin(page, 'rafa', USERS.rafa.password)
  await expect(page.getByPlaceholder('search or paste URL...').or(page.getByRole('heading', { name: 'Gym Rotation' }))).toBeVisible()
  await expect(page).toHaveURL(/\/playlists\/pl-gym$/, { timeout: 3_000 })
})

test('a wrong password is rejected, then the right one works', async ({ page }) => {
  await page.goto('/login')
  await fillLogin(page, 'rafa', 'not-the-password')
  await expect(page.getByText('⚠ invalid credentials')).toBeVisible()
  await expect(page).toHaveURL(/\/login$/)

  await fillLogin(page, 'nobody', 'whatever')
  await expect(page.getByText('⚠ invalid credentials')).toBeVisible()

  await page.getByPlaceholder('••••••••').fill(USERS.rafa.password)
  await page.getByPlaceholder('username or email').fill('rafa')
  await page.getByRole('button', { name: '▶ jack in' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByText('⚠ invalid credentials')).toHaveCount(0)
})

test('the register link points at HomeAuth', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByRole('link', { name: /new identity/ })).toHaveAttribute('href', 'http://homeauth.e2e.test/register')
})

test('the session survives a reload', async ({ page }) => {
  await login(page, 'rafa')
  await page.goto('/playlists')
  await page.reload()
  await expect(page).toHaveURL(/\/playlists$/)
  await expect(page.getByRole('link', { name: /Late Night Drive/ })).toBeVisible()
})

test('logging out from the side menu locks the app again', async ({ page }) => {
  await login(page, 'rafa')
  await page.getByRole('button', { name: 'open menu' }).click()
  await expect(menu(page).getByText('rafa', { exact: true })).toBeVisible()
  await menu(page).getByRole('button', { name: '⏻ exit' }).click()
  await expect(page).toHaveURL(/\/login$/)

  await page.goto('/catalog')
  await expect(page).toHaveURL(/\/login$/)
  await page.reload()
  await expect(page).toHaveURL(/\/login$/)
})

test('signing out from settings', async ({ page }) => {
  await login(page, 'rafa')
  await page.goto('/settings')
  await expect(page.getByText('user', { exact: true }).locator('xpath=following-sibling::span[1]')).toHaveText('rafa')
  await page.getByRole('button', { name: '⏻ sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await page.goto('/settings')
  await expect(page).toHaveURL(/\/login$/)
})

test('a session that disappears server-side sends the user to login', async ({ page, context }) => {
  await login(page, 'rafa')
  await context.clearCookies()
  await page.getByRole('link', { name: 'playlists', exact: true }).click()
  await expect(page).toHaveURL(/\/login$/)
})

test('an admin sees the admin console', async ({ page }) => {
  await login(page, 'rafa')
  await page.getByRole('button', { name: 'open menu' }).click()
  await menu(page).getByRole('link', { name: /admin/ }).click()
  await expect(page.getByText('░▒▓ admin console ▓▒░')).toBeVisible()
  await page.getByRole('button', { name: 'users', exact: true }).click()
  // A real sign-in creates the session row the users list is built from.
  await expect(page.getByRole('listitem').filter({ hasText: 'dev-user' })).toContainText('ADMIN')
})

test('a regular user has no admin console', async ({ page }) => {
  await login(page, 'lola')
  await page.getByRole('button', { name: 'open menu' }).click()
  await expect(menu(page).getByText('lola', { exact: true })).toBeVisible()
  await expect(menu(page).getByRole('link', { name: /stats/ })).toBeVisible()
  await expect(menu(page).getByRole('link', { name: /admin/ })).toHaveCount(0)
  await menu(page).getByRole('button', { name: 'close menu' }).click()

  await page.goto('/admin')
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByText('░▒▓ admin console ▓▒░')).toHaveCount(0)

  await page.goto('/settings')
  await expect(page.getByText('USER', { exact: true })).toBeVisible()
})

test('a new user starts with an empty library and no stats', async ({ page }) => {
  await login(page, 'lola')
  await page.goto('/stats')
  await expect(page.getByText('no plays yet')).toBeVisible()
  await page.goto('/playlists/liked')
  await expect(page.getByText('0 tracks · your favourites')).toBeVisible()
  await page.goto('/playlists')
  await expect(page.getByRole('link', { name: /Late Night Drive/ })).toHaveCount(0)
  await page.getByRole('button', { name: '◉ public' }).click()
  await expect(page.getByRole('link', { name: /Gym Rotation/ })).toBeVisible()
})
