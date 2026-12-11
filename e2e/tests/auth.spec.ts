// Runs against the backend without DEV_AUTH_BYPASS, whose HomeAuth is the
// in-process fake from server/fakes.py: rafa/correct-horse (ADMIN, owns the
// seeded library) and lola/lola-pass-123 (a USER with nothing yet). Sign-ups
// take the access code 246810; the reset forgets the accounts they create.
import { devices, type Page } from '@playwright/test'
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

const ACCESS_CODE = '246810'
const NEWCOMER = {
  name: 'Nuria',
  surname: 'Pérez Gil',
  username: 'nuria',
  email: 'nuria@example.com',
  password: 'nuria-pass-123',
  code: ACCESS_CODE,
}
const createAccount = (page: Page) => page.getByRole('button', { name: 'Create account' })
const registerLink = (page: Page) => page.getByRole('link', { name: 'Create an account' })
const signUpField = {
  name: (page: Page) => page.getByLabel('First name'),
  surname: (page: Page) => page.getByLabel('Last name'),
  username: (page: Page) => page.getByLabel('Username'),
  email: (page: Page) => page.getByLabel('Email'),
  password: (page: Page) => page.getByLabel('Password'),
  code: (page: Page) => page.getByLabel('Access code'),
}

async function fillSignUp(page: Page, changes: Partial<typeof NEWCOMER> = {}) {
  const values = { ...NEWCOMER, ...changes }
  for (const key of Object.keys(signUpField) as (keyof typeof signUpField)[]) {
    await signUpField[key](page).fill(values[key])
  }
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

test.describe('signing up', () => {
  test('the login links to the sign-up screen in the app', async ({ page }) => {
    await page.goto('/login')
    await expect(registerLink(page)).toHaveAttribute('href', '/register')
    await expect(registerLink(page)).not.toHaveAttribute('target')
    await registerLink(page).click()
    await expect(page).toHaveURL(/\/register$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Create your account' })).toBeVisible()
    await expect(signUpField.name(page)).toBeFocused()
    await expect(signUpField.password(page)).toHaveAttribute('autocomplete', 'new-password')
    await expect(signUpField.code(page)).toHaveAttribute('inputmode', 'numeric')
    await expect(signUpField.code(page)).toHaveAttribute('autocomplete', 'one-time-code')
    await expect(signUpField.code(page)).toHaveAccessibleDescription(/The 6 digits the admin gives you/)

    await page.goBack()
    await expect(page).toHaveURL(/\/login$/)
    await expect(signIn(page)).toBeVisible()
  })

  test('an older backend still links to HomeAuth', async ({ page }) => {
    await page.route('**/api/auth/config', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ homeauth_base_url: 'http://homeauth.e2e.test', register_url: 'http://homeauth.e2e.test/register' }),
      }),
    )
    await page.goto('/login')
    const link = page.getByRole('link', { name: /^Create an account/ })
    await expect(link).toHaveAttribute('href', 'http://homeauth.e2e.test/register')
    await expect(link).toHaveAttribute('target', '_blank')
  })

  test('a server updated while the app is open offers the in-app sign-up next time', async ({ page }) => {
    await page.route('**/api/auth/config', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ homeauth_base_url: 'http://homeauth.e2e.test', register_url: 'http://homeauth.e2e.test/register' }),
      }),
    )
    await page.goto('/login')
    const link = page.getByRole('link', { name: /^Create an account/ })
    await expect(link).toHaveAttribute('target', '_blank')

    // The server is updated; the app, still open, leaves the login and comes
    // back to it without reloading.
    await page.unroute('**/api/auth/config')
    await page.evaluate(() => {
      window.history.pushState({}, '', '/register')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expect(page).toHaveURL(/\/register$/)
    await page.goBack()
    await expect(page).toHaveURL(/\/login$/)
    await expect(link).toHaveAttribute('href', '/register')
    await expect(link).not.toHaveAttribute('target', '_blank')
  })

  test('a new account lands signed in where it was going, with an empty library', async ({ page }) => {
    await page.goto('/stats')
    await expect(page).toHaveURL(/\/login$/)
    await registerLink(page).click()
    await fillSignUp(page)
    await createAccount(page).click()

    await expect(page).toHaveURL(/\/stats$/)
    await expect(page.getByText('No stats yet')).toBeVisible()
    await page.goto('/playlists/liked')
    await expect(page.getByText('Nothing saved yet')).toBeVisible()
    await page.goto('/library')
    await expect(main(page).getByRole('link', { name: /Late Night Drive/ })).toHaveCount(0)
    await expect(main(page).getByRole('button', { name: /Create your first playlist/ })).toBeVisible()
    await expect(main(page).getByRole('link', { name: /Gym Rotation/ })).toBeVisible()

    await page.goto('/')
    await expect(greeting(page, 'nuria')).toBeVisible()
    const menu = await openProfileMenu(page)
    await expect(menu.getByText('nuria', { exact: true })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'Admin' })).toHaveCount(0)

    // It's a real account: out, and back in with the new password.
    await menu.getByRole('menuitem', { name: 'Sign out' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await fillLogin(page, NEWCOMER.email, NEWCOMER.password)
    await expect(greeting(page, 'nuria')).toBeVisible()
  })

  test('a wrong access code says so and clears it', async ({ page }) => {
    await page.goto('/register')
    await fillSignUp(page, { code: '135790' })
    await createAccount(page).click()

    await expect(signUpField.code(page)).toHaveValue('')
    await expect(signUpField.code(page)).toBeFocused()
    await expect(signUpField.code(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(signUpField.code(page)).toHaveAccessibleDescription('The access code is wrong or has expired')
    await expect(page).toHaveURL(/\/register$/)
    // The rest is kept for the next try.
    await expect(signUpField.username(page)).toHaveValue(NEWCOMER.username)
    await expect(signUpField.password(page)).toHaveValue(NEWCOMER.password)
    await expect(createAccount(page)).toBeDisabled()

    await signUpField.code(page).fill(ACCESS_CODE)
    await expect(signUpField.code(page)).not.toHaveAttribute('aria-invalid')
    await createAccount(page).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(greeting(page, 'nuria')).toBeVisible()
  })

  test('a taken username or email is flagged on its field', async ({ page }) => {
    await page.goto('/register')
    await fillSignUp(page, { username: 'lola' })
    await createAccount(page).click()

    const username = signUpField.username(page)
    await expect(username).toBeFocused()
    await expect(username).toHaveAttribute('aria-invalid', 'true')
    await expect(username).toHaveAccessibleDescription('That username is taken')
    await expect(page.getByText('That username is taken')).toBeVisible()
    await expect(createAccount(page)).toBeDisabled()
    // Nothing is wrong with the code, so it stays.
    await expect(signUpField.code(page)).toHaveValue(ACCESS_CODE)

    await username.fill('nuria')
    await expect(username).not.toHaveAttribute('aria-invalid')
    await expect(page.getByText('That username is taken')).toHaveCount(0)
    await signUpField.email(page).fill('rafa@example.com')
    await createAccount(page).click()
    await expect(signUpField.email(page)).toBeFocused()
    await expect(signUpField.email(page)).toHaveAccessibleDescription('There is already an account with that email')
    await expect(page).toHaveURL(/\/register$/)
  })

  test('create account waits for every field to be valid', async ({ page }) => {
    await page.goto('/register')
    await expect(createAccount(page)).toBeDisabled()
    await fillSignUp(page, { password: 'short' })
    await expect(createAccount(page)).toBeDisabled()
    // Leaving a field that's wrong points at it, and its hint turns into the reason.
    await signUpField.code(page).focus()
    await expect(signUpField.password(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(signUpField.password(page)).toHaveAccessibleDescription('At least 8 characters')
    await signUpField.password(page).fill(NEWCOMER.password)
    await expect(signUpField.password(page)).not.toHaveAttribute('aria-invalid')
    await expect(createAccount(page)).toBeEnabled()

    for (const [field, bad] of [
      ['username', 'ab'],
      ['email', 'nuria@example'],
      ['name', '   '],
      ['code', '12345'],
    ] as const) {
      await signUpField[field](page).fill(bad)
      await expect(createAccount(page), `${field} = "${bad}"`).toBeDisabled()
      await signUpField[field](page).fill(NEWCOMER[field])
      await expect(createAccount(page)).toBeEnabled()
    }

    // The code keeps only digits, six of them.
    await signUpField.code(page).fill('')
    await signUpField.code(page).pressSequentially('24a6 81099')
    await expect(signUpField.code(page)).toHaveValue('246810')
  })

  test('the server can still turn fields down', async ({ page }) => {
    await page.route('**/api/auth/register', (route) =>
      route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ detail: 'invalid:email,username' }) }),
    )
    await page.goto('/register')
    await fillSignUp(page)
    await createAccount(page).click()
    await expect(loginError(page)).toHaveText('Check the highlighted fields')
    await expect(signUpField.username(page)).toBeFocused()
    for (const field of ['username', 'email'] as const) {
      await expect(signUpField[field](page)).toHaveAttribute('aria-invalid', 'true')
    }
    await expect(signUpField.name(page)).not.toHaveAttribute('aria-invalid')
    await expect(signUpField.code(page)).toHaveValue(ACCESS_CODE)
  })

  for (const [status, detail, message] of [
    [429, 'too many sign-up attempts', 'Too many attempts; try again in a few minutes'],
    [503, 'auth service unreachable', 'The sign-in service is unreachable'],
    [502, 'HomeAuth said no', "Couldn't create the account"],
  ] as const) {
    test(`a ${status} from the server says so`, async ({ page }) => {
      await page.route('**/api/auth/register', (route) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ detail }) }),
      )
      await page.goto('/register')
      await fillSignUp(page)
      await createAccount(page).click()
      await expect(loginError(page)).toHaveText(message)
      await expect(page).toHaveURL(/\/register$/)
      await expect(createAccount(page)).toBeEnabled()
    })
  }

  test('"I already have an account" goes back to sign in, keeping the destination', async ({ page }) => {
    await page.goto('/playlists/pl-gym')
    await expect(page).toHaveURL(/\/login$/)
    await registerLink(page).click()
    await expect(page).toHaveURL(/\/register$/)
    await page.getByRole('link', { name: 'I already have an account' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await fillLogin(page, 'rafa', USERS.rafa.password)
    await expect(page).toHaveURL(/\/playlists\/pl-gym$/)
    await expect(page.getByRole('heading', { name: 'Gym Rotation', level: 1 })).toBeVisible()
  })

  test('a sign-up page opened on its own still leads to sign in', async ({ page }) => {
    await page.goto('/register')
    // The startup session check 401s here; that must not bounce to /login.
    await expect(page.getByRole('heading', { level: 1, name: 'Create your account' })).toBeVisible()
    await expect(page).toHaveURL(/\/register$/)
    await page.getByRole('link', { name: 'I already have an account' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(signIn(page)).toBeVisible()
  })

  test('a signed-in user skips the sign-up screen', async ({ page }) => {
    await login(page, 'lola')
    await page.goto('/register')
    await expect(page).toHaveURL(/\/$/)
    await expect(greeting(page, 'lola')).toBeVisible()
  })

  test.describe('on a phone', () => {
    // Pixel 7 minus the browser choice, which can't change inside a file.
    const { defaultBrowserType: _, ...pixel7 } = devices['Pixel 7']
    test.use(pixel7)

    test('the fields stack and the form scrolls with the keyboard up', async ({ page }) => {
      await page.goto('/register')
      const name = await signUpField.name(page).boundingBox()
      const surname = await signUpField.surname(page).boundingBox()
      expect(surname!.y).toBeGreaterThan(name!.y + name!.height)

      // The on-screen keyboard leaves about half the screen.
      await page.setViewportSize({ width: 412, height: 420 })
      await signUpField.code(page).focus()
      await expect(signUpField.code(page)).toBeInViewport()
      await fillSignUp(page)
      await createAccount(page).scrollIntoViewIfNeeded()
      await expect(createAccount(page)).toBeInViewport()
      await createAccount(page).tap()
      await expect(page).toHaveURL(/\/$/)
      await expect(greeting(page, 'nuria')).toBeVisible()
    })
  })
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
