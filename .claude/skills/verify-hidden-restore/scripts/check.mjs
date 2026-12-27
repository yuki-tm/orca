#!/usr/bin/env node
// Checks the hidden-restore model and replays its findings on the real code. SKILL.md explains the output.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const skill = resolve(import.meta.dirname, '..')
const root = resolve(skill, '../../..')
const out = join(root, 'out/verify-hidden-restore')
const TLC = {
  version: '1.7.4',
  url: 'https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar',
  sha256: '936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88'
}
const RUN_LIMIT_MS = 300_000

const INVARIANTS = [
  'ModelHasEnoughTasks',
  'NewerOutputStaysOnScreen',
  'OutputIsInOrder',
  'OnlyTheCurrentTerminalIsWritten',
  'EveryGapHasARepair',
  'WaitingOutputHasALimit',
  'LostPicturesAreAskedFor'
]
const FINDINGS = [
  'abandoned-replay',
  'repaint-during-restore',
  'deadline-after-reveal',
  'sentinel-during-restore'
]
const without = (finding) => FINDINGS.filter((name) => name !== finding)
const SMALLEST = {
  MaxOut: 3,
  MaxHides: 2,
  MaxTasks: 3,
  MaxNulls: 0,
  MaxCapDrops: 0,
  MaxRebinds: 0,
  MaxOthers: 0,
  PendingCap: 2,
  RetryMax: 1,
  RearmMax: 1,
  LoopMax: 2,
  Images: true,
  Pictures: false,
  KeptQueries: false,
  TailReplay: false,
  InactiveSplit: false,
  CanDispose: false,
  Broken: 'none',
  Fixes: FINDINGS
}

// `fails` names the invariant a run must break; a run without it must pass.
const RUNS = [
  { name: 'overflow', bounds: { MaxCapDrops: 1 } },
  { name: 'no-answer', bounds: { MaxNulls: 2 } },
  { name: 'other-split', bounds: { InactiveSplit: true } },
  { name: 'hidden-tail', bounds: { TailReplay: true } },
  { name: 'other-rebuild', bounds: { MaxOthers: 1 } },
  { name: 'rebind-and-close', bounds: { MaxHides: 1, MaxRebinds: 1, CanDispose: true } },
  { name: 'no-images', bounds: { Images: false } },
  { name: 'lost-pictures', bounds: { Pictures: true, Images: false } },
  { name: 'waiting-questions', bounds: { KeptQueries: true } },

  {
    name: 'finding-abandoned-replay',
    bounds: { MaxHides: 1, MaxOthers: 1, Fixes: without('abandoned-replay') },
    fails: 'NewerOutputStaysOnScreen'
  },
  {
    name: 'finding-repaint-during-restore',
    bounds: { Fixes: without('repaint-during-restore') },
    fails: 'EveryGapHasARepair'
  },
  {
    name: 'finding-deadline-after-reveal',
    bounds: { MaxNulls: 1, Fixes: without('deadline-after-reveal') },
    fails: 'WaitingOutputHasALimit'
  },
  {
    name: 'finding-sentinel-during-restore',
    bounds: { MaxHides: 1, MaxCapDrops: 1, Fixes: without('sentinel-during-restore') },
    fails: 'EveryGapHasARepair'
  },
  {
    name: 'finding-sentinel-during-restore-by-question',
    bounds: { KeptQueries: true, Fixes: without('sentinel-during-restore') },
    fails: 'EveryGapHasARepair'
  },

  {
    // With the abandoned-replay fix, the replay is cancelled and this order cannot happen.
    name: 'broken-deadline-runs-during-image-read',
    bounds: {
      MaxHides: 1,
      Broken: 'deadline-runs-during-image-read',
      Fixes: without('abandoned-replay')
    },
    fails: 'OutputIsInOrder'
  },
  {
    name: 'broken-deadline-not-rearmed-after-image-read',
    bounds: { MaxHides: 1, Broken: 'deadline-not-rearmed-after-image-read' },
    fails: 'WaitingOutputHasALimit'
  },
  {
    name: 'broken-no-check-before-replay',
    bounds: { MaxHides: 1, MaxRebinds: 1, Broken: 'no-check-before-replay' },
    fails: 'OnlyTheCurrentTerminalIsWritten'
  },
  {
    name: 'broken-mid-restore-gap-not-noted',
    bounds: { Broken: 'mid-restore-gap-not-noted' },
    fails: 'EveryGapHasARepair'
  },
  {
    name: 'broken-ack-retires-any-episode',
    bounds: { TailReplay: true, Broken: 'ack-retires-any-episode' },
    fails: 'EveryGapHasARepair'
  },
  {
    name: 'broken-lost-picture-not-owed-while-hidden',
    bounds: { Pictures: true, Images: false, Broken: 'lost-picture-not-owed-while-hidden' },
    fails: 'LostPicturesAreAskedFor'
  },
  {
    name: 'broken-issue-15504',
    bounds: { MaxNulls: 2, TailReplay: true, Broken: 'issue-15504' },
    fails: 'EveryGapHasARepair'
  },

  {
    name: 'wide-four-outputs',
    wide: true,
    bounds: { MaxOut: 4, MaxHides: 3, MaxTasks: 5, TailReplay: true }
  },
  {
    name: 'wide-rebind-and-rebuild',
    wide: true,
    bounds: { MaxTasks: 5, MaxRebinds: 1, CanDispose: true, MaxOthers: 1 }
  },
  {
    name: 'wide-split-tail-and-rebuild',
    wide: true,
    bounds: { InactiveSplit: true, TailReplay: true, MaxNulls: 1, MaxOthers: 1 }
  },
  {
    name: 'wide-overflow-questions-and-pictures',
    wide: true,
    bounds: { MaxCapDrops: 1, KeptQueries: true, Pictures: true, Images: false }
  },
  {
    name: 'wide-rebind-split-and-pictures',
    wide: true,
    bounds: { MaxTasks: 5, MaxRebinds: 1, InactiveSplit: true, Pictures: true, Images: false }
  }
]
const REPLAYS = 'real-code-replays'

function toTla(value) {
  if (Array.isArray(value)) {
    return `{${value.map(toTla).join(', ')}}`
  }
  return typeof value === 'string' ? `"${value}"` : String(value).toUpperCase()
}

function run(command, args, options) {
  return new Promise((done) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
    let text = ''
    const timer = setTimeout(() => child.kill(), RUN_LIMIT_MS)
    child.stdout.on('data', (chunk) => (text += chunk))
    child.stderr.on('data', (chunk) => (text += chunk))
    child.on('error', (error) => {
      clearTimeout(timer)
      done({ code: null, text: `${text}${error.message}` })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      done({ code, text })
    })
  })
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function findJar() {
  const jar = join(out, 'tools', `tla2tools-${TLC.version}.jar`)
  try {
    if (sha256(readFileSync(jar)) === TLC.sha256) {
      return jar
    }
  } catch {
    // Not downloaded yet.
  }
  console.log(`downloading TLC ${TLC.version} once, to ${jar}`)
  const response = await fetch(TLC.url)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (!response.ok || sha256(bytes) !== TLC.sha256) {
    throw new Error(`the TLC download is not the pinned file (HTTP ${response.status}): ${TLC.url}`)
  }
  mkdirSync(dirname(jar), { recursive: true })
  const partial = `${jar}.${process.pid}`
  writeFileSync(partial, bytes)
  renameSync(partial, jar)
  return jar
}

async function findJava() {
  const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : 'java'
  const { code, text } = await run(java, ['-version'], {})
  const major = Number(/version "(\d+)/.exec(text)?.[1])
  if (code !== 0 || !(major >= 11)) {
    throw new Error('Java 11 or newer is needed. Install one, or point JAVA_HOME at it.')
  }
  return java
}

async function checkModel({ name, bounds, fails }, java, jar, workers) {
  const folder = join(out, 'runs', name)
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(join(folder, 'tmp'), { recursive: true })
  copyFileSync(join(skill, 'model/HiddenRestore.tla'), join(folder, 'HiddenRestore.tla'))
  const constants = Object.entries({ ...SMALLEST, ...bounds })
  writeFileSync(
    join(folder, 'HiddenRestore.cfg'),
    [
      'SPECIFICATION Spec',
      'CHECK_DEADLOCK FALSE',
      `INVARIANTS ${INVARIANTS.join(' ')}`,
      'CONSTANTS',
      ...constants.map(([key, value]) => `  ${key} = ${toTla(value)}`),
      ''
    ].join('\n')
  )
  const { text } = await run(
    java,
    [
      '-XX:+UseParallelGC',
      `-XX:ParallelGCThreads=${workers}`,
      '-Xmx2g',
      // Runs unpack TLC's standard modules here, and would trip over each other in a shared folder.
      '-Djava.io.tmpdir=tmp',
      '-cp',
      jar,
      'tlc2.TLC',
      '-workers',
      String(workers),
      '-metadir',
      'states',
      '-config',
      'HiddenRestore.cfg',
      'HiddenRestore.tla'
    ],
    { cwd: folder }
  )
  writeFileSync(join(folder, 'tlc.out'), text)
  rmSync(join(folder, 'states'), { recursive: true, force: true })
  rmSync(join(folder, 'tmp'), { recursive: true, force: true })
  const broken = /Invariant (\w+) is violated/.exec(text)?.[1]
  const passed = text.includes('Model checking completed. No error has been found.')
  const states = [...text.matchAll(/([\d,]+) distinct states found/g)].at(-1)?.[1]
  return {
    ok: fails ? broken === fails : passed,
    result: broken
      ? `breaks ${broken}`
      : passed
        ? `passes, ${Number(states.replaceAll(',', '')).toLocaleString('en-US')} states`
        : 'did not finish',
    expected: fails ? `breaks ${fails}` : 'passes',
    folder
  }
}

async function replayOnRealCode() {
  const folder = join(out, 'runs', REPLAYS)
  mkdirSync(folder, { recursive: true })
  const { code, text } = await run(
    process.execPath,
    [
      join(root, 'config/scripts/test-runtime/execution-policy/run-vitest.mjs'),
      'run',
      '--config',
      join(skill, 'replay/vitest.config.mts'),
      '--maxWorkers=1',
      '--reporter=verbose'
    ],
    { cwd: root, env: { ...process.env, NO_COLOR: '1' } }
  )
  writeFileSync(join(folder, 'vitest.out'), text)
  const failed = [...text.matchAll(/^\s*× (?:.* > )?(.+?)(?: \d+ms)?$/gm)].map((match) => match[1])
  const total = /^\s+Tests\s+(.+)/m.exec(text)?.[1] ?? 'did not run'
  return {
    ok: code === 0,
    result: [total, ...failed.map((title) => `failed: ${title}`)].join('\n    '),
    expected: 'every replay passes',
    folder
  }
}

async function main() {
  const args = process.argv.slice(2)
  const names = args.filter((arg) => arg !== '--wide')
  const known = [...RUNS.map(({ name }) => name), REPLAYS]
  const unknown = names.filter((name) => !known.includes(name))
  if (unknown.length > 0) {
    console.error(`unknown run: ${unknown.join(', ')}\nruns: ${known.join(', ')}`)
    return 2
  }
  const wanted = (name, wide) =>
    names.length > 0 ? names.includes(name) : !wide || args.includes('--wide')
  const models = RUNS.filter(({ name, wide }) => wanted(name, wide))
  const lanes = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 3)))
  const workers = Math.max(1, Math.min(3, Math.floor(availableParallelism() / lanes)))
  const started = Date.now()
  let bad = 0
  const report = (name, { ok, result, expected, folder }) => {
    bad += ok ? 0 : 1
    console.log(`${ok ? 'as expected' : 'UNEXPECTED '}  ${name}: ${result}`)
    if (!ok) {
      console.log(`    expected: ${expected}\n    files: ${folder}`)
    }
  }

  const jobs = []
  if (wanted(REPLAYS, false)) {
    jobs.push(async () => report(REPLAYS, await replayOnRealCode()))
  }
  if (models.length > 0) {
    const [java, jar] = await Promise.all([findJava(), findJar()])
    jobs.push(
      ...models.map(
        (model) => async () => report(model.name, await checkModel(model, java, jar, workers))
      )
    )
  }
  const lane = async () => {
    while (jobs.length > 0) {
      await jobs.shift()()
    }
  }
  await Promise.all(Array.from({ length: lanes }, lane))

  console.log(`\n${Math.round((Date.now() - started) / 1000)} s`)
  if (bad > 0) {
    console.log(`${bad} UNEXPECTED. SKILL.md, "Read the result", says how to go on.`)
    return 1
  }
  if (names.length === 0) {
    console.log(`All as expected. Known bugs still in the code: ${FINDINGS.join(', ')}.`)
  }
  return 0
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 2
}
