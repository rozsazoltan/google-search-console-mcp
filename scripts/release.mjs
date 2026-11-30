// Release automation. `.github/workflows/release.yml` only shells out to these
// two commands, so the guards and the version arithmetic stay testable and out
// of YAML:
//
//   node scripts/release.mjs prepare <patch|minor|major>   bump, then hand over
//   node scripts/release.mjs stage                          check the tag, publish
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'

const PACKAGE = '@rozsazoltan/google-search-console-mcp'
const BRANCH = 'master'
// The plugin manifests carry their own copy of the version.
const MANIFESTS = ['package.json', '.claude-plugin/plugin.json', '.cursor-plugin/plugin.json']

const sh = (file, args) => execFileSync(file, args, { encoding: 'utf8' }).trim()

const fail = message => {
  throw new Error(message)
}

const readJson = file => JSON.parse(readFileSync(file, 'utf8'))
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)

const parse = version => {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version)
  if (!match) fail(`Not a plain SemVer version: ${version}`)
  return match.slice(1).map(Number)
}

const bump = (version, type) => {
  const [major, minor, patch] = parse(version)
  if (type === 'patch') return `${major}.${minor}.${patch + 1}`
  if (type === 'minor') return `${major}.${minor + 1}.0`
  if (type === 'major') return `${major + 1}.0.0`
  fail(`Unsupported release type: ${type}`)
}

// `npm view` exits non-zero for an unpublished package, so a 404 is the only
// error that means "no versions yet".
const publishedVersions = name => {
  try {
    const versions = JSON.parse(sh('npm', ['view', name, 'versions', '--json']))
    return Array.isArray(versions) ? versions : [versions]
  } catch (error) {
    if (String(error.stderr ?? '').includes('E404')) return []
    throw error
  }
}

const requireCleanCheckout = () => {
  if (sh('git', ['status', '--porcelain'])) fail('Working tree is not clean')
  const head = sh('git', ['rev-parse', 'HEAD'])
  const dispatched = process.env.GITHUB_SHA
  if (dispatched && dispatched !== head) fail(`Checked out ${head}, the workflow runs ${dispatched}`)
  // A release bumped from a stale checkout would skip versions others already have.
  const remote = sh('git', ['ls-remote', 'origin', `refs/heads/${BRANCH}`]).split('\t')[0]
  if (remote !== head) fail(`${BRANCH} moved while this run was queued; rerun the release`)
  return head
}

const requireOurPackage = manifest => {
  if (manifest.name !== PACKAGE) {
    fail(`package.json names ${manifest.name}; this workflow publishes only ${PACKAGE}`)
  }
}

const setVersion = version => {
  for (const file of MANIFESTS) {
    const manifest = readJson(file)
    manifest.version = version
    writeJson(file, manifest)
  }
}

const tag = version => `v${version}`

const localTag = name => sh('git', ['tag', '--list', name])

const remoteTag = name => sh('git', ['ls-remote', '--tags', 'origin', `refs/tags/${name}`])

const output = (key, value) => {
  // Unset outside Actions, which is fine for a manual run.
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`)
  console.log(`${key}=${value}`)
}

const prepare = type => {
  requireCleanCheckout()
  const manifest = readJson('package.json')
  requireOurPackage(manifest)
  const next = bump(manifest.version, type)
  if (localTag(tag(next)) || remoteTag(tag(next))) fail(`Tag ${tag(next)} already exists`)
  if (publishedVersions(PACKAGE).includes(next)) fail(`${next} is already published on npm`)
  setVersion(next)
  output('version', next)
}

const stage = () => {
  const head = requireCleanCheckout()
  const manifest = readJson('package.json')
  requireOurPackage(manifest)
  const { version } = manifest
  parse(version)
  if (publishedVersions(PACKAGE).includes(version)) {
    fail(`${version} is already published on npm; nothing to stage`)
  }
  if (!remoteTag(tag(version))) fail(`Tag ${tag(version)} is missing on origin`)
  const tagged = sh('git', ['rev-parse', `${tag(version)}^{commit}`])
  // npm attestations point at the workflow SHA, which must be the tagged commit.
  if (tagged !== head) fail(`Tag ${tag(version)} points at ${tagged}, not ${head}`)
  output('version', version)
}

const [command, type] = process.argv.slice(2)
if (command === 'prepare') prepare(type)
else if (command === 'stage') stage()
else fail('Usage: release.mjs prepare <patch|minor|major> | release.mjs stage')
