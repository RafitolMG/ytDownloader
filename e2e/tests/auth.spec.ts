// Runs against the backend without DEV_AUTH_BYPASS, whose HomeAuth is the
// in-process fake from server/fakes.py: rafa/correct-horse (ADMIN, owns the
// seeded library) and lola/lola-pass-123 (a USER with nothing yet).
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'

const USERS = {
  rafa: { password: 'correct-horse', role: 'ADMIN' },
  lola: { password: 'lola-pass-123', role: 'USER' },
} as const

const main = (page: Page) => page.getByRole('main')
const signIn = (page: Page) => page.getByRole('button', { name: 'Sign in' })
const loginError = (page: Page) => page.getByRole('alert')
const greeting = (page: Page, name: string) =>
  page.getByRole('heading', { level: 1, name: new RegExp(`^Good (morning|afternoon|evening), ${name}$`) })

async function fillLogin(page: Page, username: string, password: string) {
  await page.getByLabel('Username or email').fill(username)
  await page.getByLabel('Password').fill(password)
  await signIn(page).click()
}

async function login(page: Page, name: keyof typeof USERS) {
  await page.goto('/login')
  await fillLogin(page, name, USERS[name].password)
  await expect(page).toHaveURL(/\/$/)
  await expect(greeting(page, name)).toBeVisible()
}

/** The account menu behind the avatar at the bottom of the sidebar. */
async function openProfileMenu(page: Page) {
  await page.getByRole('button', { name: 'Profile' }).click()
  const menu = page.getByRole('menu', { name: 'Profile' })
  await expect(menu).toBeVisible()
  return menu
}

test('protected pages redirect to login', async ({ page }) => {
  for (const path of ['/', '/library?tab=catalog', '/playlists/pl-gym', '/stats', '/admin']) {
    await page.goto(path)
    await expect(page).toHaveURL(/\/login$/)
    await expect(signIn(page)).toBeVisible()
  }
})

test('a protected deep link goes through login and back', async ({ page }) => {
  await page.goto('/playlists/pl-gym')
  await expect(page).toHaveURL(/\/login$/)
  await fillLogin(page, 'rafa', USERS.rafa.password)
  await expect(page).toHaveURL(/\/playlists\/pl-gym$/)
  await expect(page.getByRole('heading', { name: 'Gym Rotation', level: 1 })).toBeVisible()
})

test('a protected deep link keeps its query string through login', async ({ page }) => {
  await page.goto('/library?tab=catalog')
  await expect(page).toHaveURL(/\/login$/)
  await fillLogin(page, 'rafa', USERS.rafa.password)
  await expect(page).toHaveURL(/\/library\?tab=catalog$/)
  await expect(page.getByRole('tab', { name: 'Catalog' })).toHaveAttribute('aria-selected', 'true')
})

test('a wrong password is rejected, then the right one works', async ({ page }) => {
  await page.goto('/login')
  await fillLogin(page, 'rafa', 'not-the-password')
  await expect(loginError(page)).toHaveText('Wrong username or password')
  await expect(page).toHaveURL(/\/login$/)

  await fillLogin(page, 'nobody', 'whatever')
  await expect(loginError(page)).toHaveText('Wrong username or password')

  await page.getByLabel('Password').fill(USERS.rafa.password)
  await page.getByLabel('Username or email').fill('rafa')
  await signIn(page).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(loginError(page)).toHaveCount(0)
})

test('sign in waits for both fields', async ({ page }) => {
  await page.goto('/login')
  await expect(signIn(page)).toBeDisabled()
  await page.getByLabel('Username or email').fill('rafa')
  await expect(signIn(page)).toBeDisabled()
  await page.getByLabel('Password').fill('x')
  await expect(signIn(page)).toBeEnabled()
})

test('an unreachable sign-in service says so', async ({ page }) => {
  await page.route('**/api/auth/login', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ detail: 'HomeAuth unavailable' }) }),
  )
  await page.goto('/login')
  await fillLogin(page, 'rafa', USERS.rafa.password)
  await expect(loginError(page)).toHaveText('The sign-in service is unreachable')
  await expect(page).toHaveURL(/\/login$/)
})

test('the register link points at HomeAuth', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByRole('link', { name: /^Create an account/ })).toHaveAttribute('href', 'http://homeauth.e2e.test/register')
})

test('the login page switches language before signing in', async ({ page }) => {
  const lang = (code: string) => page.getByRole('button', { name: code, exact: true })
  await page.goto('/login')
  await expect(lang('EN')).toHaveAttribute('aria-pressed', 'true')
  await lang('ES').click()
  await expect(lang('ES')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible()
  await expect(page.getByLabel('Usuario o email')).toBeVisible()
  await expect(page.getByRole('link', { name: /^Crear una cuenta/ })).toBeVisible()

  await lang('EN').click()
  await expect(signIn(page)).toBeVisible()
})

test('the session survives a reload', async ({ page }) => {
  await login(page, 'rafa')
  await page.goto('/library')
  await page.reload()
  await expect(page).toHaveURL(/\/library$/)
  await expect(main(page).getByRole('link', { name: /Late Night Drive/ })).toBeVisible()
})

test('signing out from the Profile menu locks the app again', async ({ page }) => {
  await login(page, 'rafa')
  const menu = await openProfileMenu(page)
  await expect(menu.getByText('rafa', { exact: true })).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(signIn(page)).toBeVisible()

  await page.goto('/library?tab=catalog')
  await expect(page).toHaveURL(/\/login$/)
  await page.reload()
  await expect(page).toHaveURL(/\/login$/)
})

test('signing out from settings', async ({ page }) => {
  await login(page, 'rafa')
  await page.goto('/settings')
  const account = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Account' }) })
  await expect(account.getByText('rafa', { exact: true })).toBeVisible()
  await expect(account.getByText('Administrator', { exact: true })).toBeVisible()
  await account.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await page.goto('/settings')
  await expect(page).toHaveURL(/\/login$/)
})

test('a session that disappears server-side sends the user to login', async ({ page, context }) => {
  await login(page, 'rafa')
  // Artist photos still being looked up are asked again in the background, and
  // that request would find the session gone first. Keep it to Stats.
  await page.route('**/api/artists/images**', (route) => route.abort())
  await context.clearCookies()
  // Stats asks the server for something not cached yet.
  await (await openProfileMenu(page)).getByRole('menuitem', { name: 'Stats' }).click()
  await expect(page).toHaveURL(/\/login$/)
})

test('an admin sees the admin console', async ({ page }) => {
  await login(page, 'rafa')
  const menu = await openProfileMenu(page)
  await expect(menu.getByText('Administrator', { exact: true })).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Admin' }).click()
  await expect(page).toHaveURL(/\/admin$/)
  await expect(page.getByRole('heading', { name: 'Admin', level: 1 })).toBeVisible()
  await page.getByRole('tab', { name: 'Users' }).click()
  // A real sign-in creates the session row the users list is built from.
  await expect(main(page).getByRole('listitem').filter({ hasText: 'rafa' })).toContainText('Admin')
})

test('a regular user has no admin console', async ({ page }) => {
  await login(page, 'lola')
  const menu = await openProfileMenu(page)
  await expect(menu.getByText('lola', { exact: true })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Stats' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Admin' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()

  await page.goto('/admin')
  await expect(page).toHaveURL(/\/$/)
  await expect(greeting(page, 'lola')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Admin', level: 1 })).toHaveCount(0)

  await page.goto('/settings')
  await expect(main(page).getByText('lola', { exact: true })).toBeVisible()
  await expect(main(page).getByText('Administrator', { exact: true })).toHaveCount(0)
})

test('a new user starts with an empty library and no stats', async ({ page }) => {
  await login(page, 'lola')
  await page.goto('/stats')
  await expect(page.getByText('No stats yet')).toBeVisible()
  await page.goto('/playlists/liked')
  await expect(page.getByText('Nothing saved yet')).toBeVisible()
  await page.goto('/library')
  await expect(main(page).getByRole('link', { name: /Late Night Drive/ })).toHaveCount(0)
  await expect(main(page).getByRole('button', { name: /Create your first playlist/ })).toBeVisible()
  // Other people's public playlists are still there to browse.
  await expect(main(page).getByRole('link', { name: /Gym Rotation/ })).toBeVisible()
})
