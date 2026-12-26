#!/usr/bin/env node
// Drives a sandboxed Orca dev build over CDP. Usage: ../SKILL.md
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'

const root = path.resolve(import.meta.dirname, '../../../..')
const stateDir = path.join(root, 'out', 'verify-orca')
const statePath = path.join(stateDir, 'state.json')
const logPath = path.join(stateDir, 'dev.log')
const seedRepo = path.join(stateDir, 'verify-project')
const evidenceRoot = path.join(root, 'validation-screenshots', 'verify-orca')
const VIEWPORT = { width: 1440, height: 900 }
const STEP_MS = 5000

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    role: { type: 'string' },
    name: { type: 'string' },
    exact: { type: 'boolean' },
    css: { type: 'string' },
    text: { type: 'string' },
    placeholder: { type: 'string' },
    within: { type: 'string' },
    nth: { type: 'string' },
    gone: { type: 'boolean' },
    button: { type: 'string' },
    timeout: { type: 'string' }
  }
})
const [command, ...args] = positionals

function fail(message) {
  console.error(`verify-orca: ${message}`)
  process.exit(1)
}

const git = (cwd, ...argv) => execFileSync('git', argv, { cwd, encoding: 'utf8' }).trim()

function processStart(pid) {
  try {
    return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

const readState = () => (existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null)
const isOurs = (state) => Boolean(state.started) && processStart(state.pid) === state.started

function requireState() {
  const state = readState()
  if (!state) {
    fail('nothing is running from this worktree; run start')
  }
  if (!isOurs(state)) {
    fail(`the instance has exited; read ${path.relative(root, logPath)}, then run stop`)
  }
  return state
}

function createSeedRepo() {
  mkdirSync(path.join(seedRepo, 'src'), { recursive: true })
  writeFileSync(path.join(seedRepo, 'README.md'), '# Verify project\n\nSeeded by verify-orca.\n')
  writeFileSync(path.join(seedRepo, 'src', 'index.ts'), 'export const hello = "world"\n')
  git(seedRepo, 'init', '-q', '-b', 'main')
  git(seedRepo, 'config', 'user.name', 'Verify Orca')
  git(seedRepo, 'config', 'user.email', 'verify-orca@example.invalid')
  git(seedRepo, 'config', 'commit.gpgsign', 'false')
  git(seedRepo, 'config', 'core.hooksPath', '.git/hooks')
  git(seedRepo, 'add', '.')
  git(seedRepo, 'commit', '-q', '-m', 'seed')
}

function readInstance() {
  const line = readFileSync(logPath, 'utf8').match(/^ORCA_DEV_INSTANCE (\{.*\})$/m)
  return line ? JSON.parse(line[1]) : null
}

async function connect(instance) {
  const { chromium } = createRequire(path.join(root, 'package.json'))('playwright-core')
  const browser = await chromium.connectOverCDP(instance.cdpUrl, { timeout: 10_000 })
  const page = browser
    .contexts()
    .flatMap((context) => context.pages())
    .find((candidate) => candidate.url().startsWith(instance.rendererUrl))
  if (!page) {
    throw new Error('the Orca window is not open yet')
  }
  page.setDefaultTimeout(Number(opt.timeout ?? STEP_MS))
  return page
}

// A hidden window paints about once a second; an open screencast keeps it painting at full rate.
async function keepPainting(page) {
  const session = await page.context().newCDPSession(page)
  session.on('Page.screencastFrame', ({ sessionId }) => {
    session.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
  })
  const small = { format: 'jpeg', quality: 1, maxWidth: 64, maxHeight: 64 }
  await session.send('Page.startScreencast', small)
}

const withDeadline = (promise, ms, what) =>
  Promise.race([
    promise,
    sleep(ms, undefined, { ref: false }).then(() => {
      throw new Error(`${what} took longer than ${ms} ms`)
    })
  ])

const sessionReady = (page) =>
  page.evaluate(() => window.__store?.getState().workspaceSessionReady === true)

async function seedApp(page) {
  await page.evaluate(async (repoPath) => {
    const added = await window.api.repos.add({ path: repoPath })
    if ('error' in added) {
      throw new Error(added.error)
    }
  }, seedRepo)
  // Answers the agent auto-update card before it can cover the sidebar, and keeps updates off.
  await page.evaluate(() => window.api.agentCliAutoUpdate.answerCard('remind'))
  await page.getByRole('option', { name: /^main\b/ }).waitFor()
}

async function start() {
  const launcher = process.env.ORCA_VERIFY_LAUNCHER
  if (!launcher) {
    fail('set ORCA_VERIFY_LAUNCHER to a sandbox launcher; a bare dev build edits ~/.claude')
  }
  if (readState()) {
    fail('this worktree already has an instance; run doctor to use it or stop to end it')
  }
  rmSync(stateDir, { recursive: true, force: true })
  createSeedRepo()
  const runId = `${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-${randomBytes(2).toString('hex')}`
  const home = `/tmp/orca-verify-${runId}`
  // /tmp keeps the profile's Unix sockets under the 108-byte path limit.
  // X11: a Wayland compositor sends no frames to a hidden window, so clicks and screenshots hang.
  // The bash profile keeps the user and host name out of screenshots.
  const boot = `
    mkdir -p "$1" || exit 1
    printf '%s\\n' 'unset PROMPT_COMMAND' "PS1='$ '" > "$1/.bash_profile"
    unset WAYLAND_DISPLAY XDG_CONFIG_HOME XDG_DATA_HOME
    export HOME="$1" XDG_SESSION_TYPE=x11
    exec pnpm dev --worktree-profile`
  const log = openSync(logPath, 'w')
  // The outer sh stays as parent: a sandbox that dies with its parent would end when start returns.
  const keeper = ['-c', '"$@"; exit $?', 'verify-orca', launcher, 'sh', '-c', boot, 'sh', home]
  const child = spawn('sh', keeper, {
    cwd: root,
    detached: true,
    stdio: ['ignore', log, log],
    env: { ...process.env, ORCA_BACKGROUND_LAUNCH: '1' }
  })
  child.on('error', (error) => fail(`launcher did not start: ${error.message}`))
  await sleep(300)
  const state = {
    runId,
    home,
    pid: child.pid,
    started: processStart(child.pid),
    startedAt: Date.now(),
    head: git(root, 'rev-parse', 'HEAD'),
    evidence: path.join(evidenceRoot, runId)
  }
  writeFileSync(statePath, JSON.stringify(state, null, 2))
  mkdirSync(state.evidence, { recursive: true })

  const deadline = Date.now() + Number(opt.timeout ?? 300_000)
  let last = 'no ORCA_DEV_INSTANCE line yet'
  while (Date.now() < deadline) {
    if (!isOurs(state)) {
      fail(`the dev build exited; read ${path.relative(root, logPath)}, then run stop`)
    }
    const instance = readInstance()
    if (instance) {
      try {
        // A page that reloads after bundling can swallow a CDP reply, so every attempt has a deadline.
        const page = await withDeadline(connect(instance), 15_000, 'connecting')
        if (await withDeadline(sessionReady(page), 5000, 'reading the session')) {
          writeFileSync(statePath, JSON.stringify({ ...state, instance }, null, 2))
          await withDeadline(seedApp(page), 40_000, 'seeding')
          const seconds = Math.round((Date.now() - state.startedAt) / 1000)
          console.log(`ready in ${seconds} s\nevidence: ${path.relative(root, state.evidence)}`)
          return
        }
        last = 'the workspace session is still loading'
      } catch (error) {
        last = error.message.split('\n')[0]
      }
    }
    await sleep(2000)
  }
  fail(`not ready: ${last}. Read ${path.relative(root, logPath)}, then run stop`)
}

async function doctor() {
  const state = requireState()
  const page = await connect(state.instance ?? fail('start did not finish; run stop'))
  const paths = await page.evaluate(() => window.__store.getState().repos.map((repo) => repo.path))
  const changed = git(root, 'ls-files', '-mo', '--exclude-standard', '--', 'src', 'config')
    .split('\n')
    .filter((file) => file && !file.startsWith('src/renderer/'))
    .filter((file) => {
      const full = path.join(root, file)
      return !existsSync(full) || statSync(full).mtimeMs > state.startedAt
    })
  const checks = [
    ['process we started is alive', true],
    ['window belongs to this run', paths.some((entry) => entry.startsWith(`${state.home}/`))],
    ['seeded project is loaded', paths.includes(seedRepo)],
    ['workspace session is ready', await sessionReady(page)],
    ['built from the current commit', state.head === git(root, 'rev-parse', 'HEAD')],
    [`main process code unchanged since launch ${changed.join(' ')}`.trim(), changed.length === 0]
  ]
  for (const [label, ok] of checks) {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
  }
  if (checks.some(([, ok]) => !ok)) {
    fail('do not trust this instance; run stop, then start')
  }
}

// "/^main/i" is a regular expression; anything else is literal text.
function matcher(value) {
  const regex = value?.match(/^\/(.*)\/(i?)$/)
  return regex ? new RegExp(regex[1], regex[2]) : value
}

const hasTarget = Boolean(opt.role || opt.placeholder || opt.css || opt.text)

function target(page) {
  const scope = opt.within ? page.locator(opt.within) : page
  let found
  if (opt.role) {
    found = scope.getByRole(opt.role, { name: matcher(opt.name), exact: opt.exact })
  } else if (opt.placeholder) {
    found = scope.getByPlaceholder(opt.placeholder)
  } else if (opt.css) {
    found = scope.locator(opt.css)
  } else if (opt.text) {
    found = scope.getByText(matcher(opt.text), { exact: opt.exact })
  } else {
    fail('name a target with --role/--name, --placeholder, --css or --text')
  }
  if (opt.css && opt.text) {
    found = found.filter({ hasText: matcher(opt.text) })
  }
  return opt.nth === undefined ? found : found.nth(Number(opt.nth))
}

function evidencePath(state, name, extension) {
  if (!/^[\w.-]+$/.test(name ?? '')) {
    fail('give the evidence a plain file name, such as 01-before')
  }
  return path.join(state.evidence, `${name}${extension}`)
}

const drives = {
  click: (page) => target(page).click({ button: opt.button }),
  hover: (page) => target(page).hover(),
  fill: (page) => target(page).fill(args.join(' ')),
  press: (page) => page.keyboard.press(args[0]),
  type: (page) => page.keyboard.type(args.join(' '), { delay: 10 }),
  wait: (page) => target(page).waitFor({ state: opt.gone ? 'hidden' : 'visible' }),
  eval: async (page) => console.log(JSON.stringify(await page.evaluate(args[0]), null, 2)),
  snapshot: async (page, state) => {
    const text = await (
      hasTarget ? target(page) : page.locator(opt.within ?? 'body')
    ).ariaSnapshot()
    if (args[0]) {
      const file = evidencePath(state, args[0], '.aria.txt')
      writeFileSync(file, `${text}\n`)
      console.log(path.relative(root, file))
    } else {
      console.log(text)
    }
  },
  shot: async (page, state) => {
    const file = evidencePath(state, args[0], '.png')
    await page.screenshot({ path: file })
    console.log(path.relative(root, file))
  }
}

async function drive() {
  const state = requireState()
  const page = await connect(state.instance ?? fail('start did not finish; run stop'))
  await page.setViewportSize(VIEWPORT)
  await keepPainting(page)
  await drives[command](page, state)
}

function groupAlive(pid) {
  try {
    process.kill(-pid, 0)
    return true
  } catch {
    return false
  }
}

const answers = (url) =>
  fetch(url, { signal: AbortSignal.timeout(1000) }).then(
    () => true,
    (error) => error.name === 'TimeoutError'
  )

async function settles(check) {
  for (let i = 0; i < 40; i += 1) {
    if (await check()) {
      return true
    }
    await sleep(250)
  }
  return false
}

async function stop() {
  const state = readState()
  if (!state) {
    console.log('nothing to stop')
    return
  }
  if (isOurs(state)) {
    process.kill(-state.pid, 'SIGTERM')
    if (!(await settles(() => !groupAlive(state.pid)))) {
      process.kill(-state.pid, 'SIGKILL')
      if (!(await settles(() => !groupAlive(state.pid)))) {
        fail(`process group ${state.pid} did not stop; state kept`)
      }
    }
  }
  for (const url of [state.instance?.cdpUrl, state.instance?.rendererUrl].filter(Boolean)) {
    if (!(await settles(async () => !(await answers(url))))) {
      fail(`${url} still answers after the launcher ended; state kept`)
    }
  }
  copyFileSync(logPath, path.join(state.evidence, 'dev.log'))
  rmSync(stateDir, { recursive: true, force: true })
  console.log(`stopped\nevidence kept: ${path.relative(root, state.evidence)}`)
}

const commands = { start, doctor, stop }
const run = commands[command] ?? (drives[command] && drive)
if (!run) {
  fail(`commands: ${[...Object.keys(commands), ...Object.keys(drives)].join(', ')}`)
}
try {
  const limit = command === 'start' ? 400_000 : Number(opt.timeout ?? STEP_MS) + 40_000
  await withDeadline(run(), limit, command)
  // Exit instead of closing: closing a CDP browser would quit the app.
  process.exit(0)
} catch (error) {
  fail(error.message)
}
