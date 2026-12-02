// One backend + one Vite dev server per Playwright project.
const base = Number(process.env.E2E_PORT_BASE ?? 18700)

function stack(mode: 'bypass' | 'auth', offset: number) {
  const apiPort = base + offset
  const webPort = base + 100 + offset
  return {
    mode,
    apiPort,
    webPort,
    apiURL: `http://127.0.0.1:${apiPort}`,
    webURL: `http://127.0.0.1:${webPort}`,
  }
}

export const STACKS = {
  desktop: stack('bypass', 1),
  mobile: stack('bypass', 2),
  auth: stack('auth', 3),
}

export type StackName = keyof typeof STACKS

// Only boot the stacks for the projects actually selected (`--project=x`).
export function selectedStacks(argv: string[] = process.argv): StackName[] {
  const all = Object.keys(STACKS) as StackName[]
  const picked: string[] = []
  argv.forEach((arg, i) => {
    if (arg === '--project') picked.push(argv[i + 1])
    else if (arg.startsWith('--project=')) picked.push(arg.slice('--project='.length))
  })
  return picked.length ? all.filter((s) => picked.includes(s)) : all
}
