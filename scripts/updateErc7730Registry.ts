import { execFileSync } from 'child_process'
import { promises as fsPromises } from 'fs'
import os from 'os'
import path from 'path'
import { format as formatWithPrettier } from 'prettier'

import { getIncludes } from '../src/libs/humanizer/erc7730/descriptor'
import { applyAmendments } from './erc7730/amend'
import { amendments } from './erc7730/amendments'
import { buildRegistry, sortByKey, UpstreamFiles } from './erc7730/build'
import {
  MIN_UPSTREAM_COMMIT_AGE_MS,
  selectUpstreamCommit,
  UpstreamCommitChoice
} from './erc7730/commit'
import {
  DescriptorFiles,
  getDescriptorFilePaths,
  getDescriptorFiles,
  getLoadersSource,
  RegistryIndex,
  serializeIndex,
  Source
} from './erc7730/output'

// Regenerates the ERC-7730 ("clear signing") registry the wallet ships with: the indexes and the
// descriptors of https://github.com/ethereum/clear-signing-erc7730-registry. The wallet reads
// descriptors only from these files (see `src/consts/erc7730/index.ts`), so describing a
// transaction or a message sends nothing about it anywhere. New descriptors are added to the
// registry every week, so run this from time to time with
// `npm run humanizer:update:erc7730Registry` and commit the changes. It is NOT called at runtime.
//
// It reads the newest commit of the registry's main branch that is at least 14 days old, and that
// comes after the commit the bundled registry was built from (see `selectUpstreamCommit`). When
// there is no such commit, it builds again from the commit of the bundled registry, so that a change
// of Ambire's amends or of this script is applied without a newer upstream commit. An update that
// passes is not reviewed: the checks of the build stop an unexpected upstream change, so they fail
// on the slightest unexpected case.
//
// The indexes are built from the `deployments` of the descriptors in `registry/<project>/`, not
// read from the registry's index files. Only those descriptors (and the ones they include) are
// kept; the tests, attestations and the rest of the registry are left out. The update fails, and
// writes nothing, if a descriptor is missing, invalid or of a version of ERC-7730 the wallet
// doesn't support, if a file is in a place the registry does not use, or if two descriptors claim
// the same contract (see `buildRegistry`). Then Ambire's changes and own descriptors are applied (see
// `scripts/erc7730/amendments.ts` and `applyAmendments`), which fail the update in the same way
// once an upstream change makes one of them wrong or no longer needed.
//
// The output is in `src/consts/erc7730/`:
// - `descriptors/`: each bundled descriptor in a file of its own, at its path in the registry
//   (`descriptors/registry/<project>/...`, also `descriptors/ercs/...` when included), as the
//   registry has it. An amended descriptor keeps its path, and Ambire's own descriptors are in
//   `descriptors/ambire/`. The tests and the rest of the registry are not bundled
// - `registryIndex.json`: the indexes, the `source` commit, and the `includes` of each descriptor
//   rewritten to the paths of the descriptors they include, so the wallet never resolves the
//   relative paths of the files. Each entry is on a line of its own (see `serializeIndex`)
// - `descriptorLoaders.ts`: a dynamic import of each descriptor, so the wallet loads only the
//   descriptors it uses, when it uses them (see `getLoadersSource`)
// These only change when the registry data does: everything is sorted by its key, and `source` is
// kept when nothing was added, removed or changed.
//
// Set `ERC7730_REGISTRY_SUMMARY_PATH` to also write a summary of the changes in Markdown there.
// Set `ERC7730_REGISTRY_ALLOW_MANY_REMOVALS=true` to save a registry from which many contracts
// really were removed (see `assertNotTooManyRemoved`).

const REGISTRY_REPOSITORY_URL = 'https://github.com/ethereum/clear-signing-erc7730-registry'
const REGISTRY_BRANCH = 'master'

/**
 * The share of an index that can disappear in one update. More likely means that the registry
 * was restructured or partially published, and saving it would stop describing transactions that
 * were described until now
 */
const MAX_REMOVED_SHARE = 0.2

/**
 * The size of one bundled file (a descriptor, or the index) above which the update warns, and above
 * which it fails. Firefox doesn't load a file of more than 5 MB, and `webpack/extension.js` of the
 * app splits its chunks at 4 MB, but it can't split one file
 */
const WARN_FILE_BYTES = 3 * 1024 * 1024
const MAX_FILE_BYTES = 4 * 1024 * 1024

/** How many paths each list of the summary shows, so that it fits in the body of a PR */
const MAX_LISTED_PATHS = 100

const erc7730ConstsPath = path.join(__dirname, '..', 'src', 'consts', 'erc7730')
const indexPath = path.join(erc7730ConstsPath, 'registryIndex.json')
const descriptorsPath = path.join(erc7730ConstsPath, 'descriptors')
const loadersPath = path.join(erc7730ConstsPath, 'descriptorLoaders.ts')
const ownDescriptorsPath = path.join(__dirname, 'erc7730', 'descriptors')

const git = (directory: string, args: string[]) =>
  execFileSync('git', ['-C', directory, ...args], {
    encoding: 'utf8',
    // The largest descriptors are a few hundred KB, the default 1 MB would be close
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe']
  })

/**
 * Clones the main branch of the registry repository, with its history, and chooses the commit to
 * build from (see `selectUpstreamCommit`). Bare, as the files are read from git itself: the
 * registry has files whose paths differ only in case, which a case-insensitive file system (macOS)
 * would check out as one file
 */
const cloneRegistry = (
  directory: string,
  previousCommit?: string
): {
  choice: UpstreamCommitChoice
  source: Source
  files: UpstreamFiles
  /** The text of a file of `files`, as the registry has it */
  readText: (filePath: string) => string
} => {
  execFileSync(
    'git',
    [
      'clone',
      '--quiet',
      '--bare',
      '--single-branch',
      '--branch',
      REGISTRY_BRANCH,
      REGISTRY_REPOSITORY_URL,
      directory
    ],
    { stdio: 'inherit' }
  )

  const history = git(directory, ['log', '--first-parent', '--format=%H %ct', REGISTRY_BRANCH])
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash = '', seconds = ''] = line.split(' ')
      return { hash, time: Number(seconds) * 1000 }
    })
  const isAncestor = (ancestor: string, descendant: string) => {
    try {
      git(directory, ['merge-base', '--is-ancestor', ancestor, descendant])
      return true
    } catch (error: any) {
      // 1 means "not an ancestor"; anything else, e.g. a commit that is not in the clone, is a failure
      if (error.status === 1) return false
      throw new Error(`Can't tell whether ${ancestor} comes before ${descendant}: ${error.message}`)
    }
  }
  const choice = selectUpstreamCommit({ history, previousCommit, isAncestor, now: Date.now() })
  // Up to date: built again from the same commit, to apply a change of the amends or of this script
  const commit = choice.kind === 'upToDate' && previousCommit ? previousCommit : choice.commit.hash
  const date = git(directory, ['show', '-s', '--format=%cI', commit]).trim()
  const paths = new Set(
    git(directory, ['ls-tree', '-r', '--name-only', commit]).split('\n').filter(Boolean)
  )

  const readText = (filePath: string) => git(directory, ['show', `${commit}:${filePath}`])

  return {
    choice,
    source: { repository: REGISTRY_REPOSITORY_URL, commit, date },
    files: { paths, read: (filePath) => JSON.parse(readText(filePath)) },
    readText
  }
}

/** The JSON files of a folder and its subfolders, by their path in it written with `/` */
const readJsonFiles = async (folder: string): Promise<Record<string, string>> => {
  let entries: string[]
  try {
    entries = await fsPromises.readdir(folder, { recursive: true })
  } catch (error: any) {
    if (error.code === 'ENOENT') return {}
    throw error
  }
  const files = entries.filter((file) => file.endsWith('.json')).sort()

  return Object.fromEntries(
    await Promise.all(
      files.map(async (file) => [
        file.split(path.sep).join('/'),
        await fsPromises.readFile(path.join(folder, file), 'utf8')
      ])
    )
  )
}

/** The bundled registry before this update, or null if there is none */
const readPreviousRegistry = async (): Promise<{
  index: Partial<RegistryIndex>
  descriptorFiles: DescriptorFiles
} | null> => {
  let indexText: string
  try {
    indexText = await fsPromises.readFile(indexPath, 'utf8')
  } catch (error: any) {
    if (error.code === 'ENOENT') return null
    throw error
  }

  return { index: JSON.parse(indexText), descriptorFiles: await readJsonFiles(descriptorsPath) }
}

type Changes = { previousCount: number; added: string[]; removed: string[]; changed: string[] }

/** The keys added, removed and changed in `next`, compared with `previous` */
const getChanges = (
  previous: Record<string, unknown> = {},
  next: Record<string, unknown> = {}
): Changes => {
  const nextKeys = Object.keys(next)

  return {
    previousCount: Object.keys(previous).length,
    added: nextKeys.filter((key) => !(key in previous)),
    removed: Object.keys(previous).filter((key) => !(key in next)),
    changed: nextKeys.filter(
      (key) => key in previous && JSON.stringify(previous[key]) !== JSON.stringify(next[key])
    )
  }
}

/**
 * Throws if too much of an index disappeared, which likely means the registry was restructured
 * or partially published. Skipped with `ERC7730_REGISTRY_ALLOW_MANY_REMOVALS=true`, for when the
 * contracts really were removed
 */
const assertNotTooManyRemoved = ({ previousCount, removed }: Changes, label: string) => {
  if (process.env.ERC7730_REGISTRY_ALLOW_MANY_REMOVALS === 'true') return
  if (!previousCount || removed.length / previousCount <= MAX_REMOVED_SHARE) return

  throw new Error(
    `${removed.length} of the ${previousCount} ${label} are no longer in the registry. Check the registry, and if they really were removed, run again with ERC7730_REGISTRY_ALLOW_MANY_REMOVALS=true`
  )
}

/** Throws if a bundled file is too big to bundle, and warns when it gets close */
const assertSize = (name: string, text: string) => {
  const bytes = Buffer.byteLength(text, 'utf8')
  const megabytes = (bytes / 1024 / 1024).toFixed(2)
  if (bytes > MAX_FILE_BYTES) {
    throw new Error(
      `${name} is ${megabytes} MB, more than the ${MAX_FILE_BYTES / 1024 / 1024} MB the extension can bundle as one file`
    )
  }
  if (bytes > WARN_FILE_BYTES) {
    console.warn(`${name} is ${megabytes} MB, close to the most the extension can bundle`)
  }
}

/** Writes the descriptor files in place of the previous ones, removing those no longer bundled */
const writeDescriptorFiles = async (files: DescriptorFiles) => {
  const nextPath = `${descriptorsPath}.next`
  await fsPromises.rm(nextPath, { recursive: true, force: true })
  await Promise.all(
    Object.entries(files).map(async ([descriptorPath, text]) => {
      const filePath = path.join(nextPath, ...descriptorPath.split('/'))
      await fsPromises.mkdir(path.dirname(filePath), { recursive: true })
      await fsPromises.writeFile(filePath, text, 'utf8')
    })
  )
  await fsPromises.rm(descriptorsPath, { recursive: true, force: true })
  await fsPromises.rename(nextPath, descriptorsPath)
}

/**
 * Where a summary is shown: the terminal, or the Markdown file of `ERC7730_REGISTRY_SUMMARY_PATH`,
 * which is meant for the body of a PR
 */
type SummaryFormat = 'terminal' | 'markdown'

/**
 * A titled list. In Markdown it is folded in `<details>` and cut at `MAX_LISTED_PATHS`, so that a
 * PR body stays short; in the terminal it is listed in full
 */
const formatList = (
  title: string,
  items: string[],
  format: SummaryFormat,
  { asCode = true } = {}
) => {
  if (!items.length) return []
  if (format === 'terminal')
    return ['', `${title} (${items.length}):`, ...items.map((item) => `- ${item}`)]

  const listed = items
    .slice(0, MAX_LISTED_PATHS)
    .map((item) => (asCode ? `- \`${item}\`` : `- ${item}`))
  const notListedCount = items.length - listed.length

  return [
    '',
    `<details><summary>${title} (${items.length})</summary>`,
    '',
    ...listed,
    ...(notListedCount > 0 ? [`- ...and ${notListedCount} more`] : []),
    '',
    '</details>'
  ]
}

/**
 * A Markdown table with every column padded to the same width, so that it reads as a table in the
 * terminal too. Columns after the first are numbers, aligned to the right
 */
const formatTable = (header: string[], rows: string[][]) => {
  const widths = header.map((title, column) =>
    Math.max(title.length, 3, ...rows.map((row) => row[column]!.length))
  )
  const formatRow = (cells: string[]) =>
    `| ${cells
      .map((cell, column) =>
        column === 0 ? cell.padEnd(widths[column]!) : cell.padStart(widths[column]!)
      )
      .join(' | ')} |`
  const separator = `| ${widths
    .map((width, column) => (column === 0 ? '-'.repeat(width) : `${'-'.repeat(width - 1)}:`))
    .join(' | ')} |`

  return [formatRow(header), separator, ...rows.map(formatRow)]
}

const getSummary = ({
  calldataChanges,
  eip712Changes,
  descriptorChanges,
  source,
  previousCommit,
  notes,
  format
}: {
  calldataChanges: Changes
  eip712Changes: Changes
  descriptorChanges: Changes
  source: Source
  previousCommit?: string
  notes: string[]
  format: SummaryFormat
}) => {
  const toRow = (label: string, { added, removed, changed }: Changes) => [
    label,
    `${added.length}`,
    `${removed.length}`,
    `${changed.length}`
  ]
  const compareLink =
    previousCommit && previousCommit !== source.commit
      ? `${REGISTRY_REPOSITORY_URL}/compare/${previousCommit}...${source.commit}`
      : `${REGISTRY_REPOSITORY_URL}/tree/${source.commit}`

  return [
    format === 'markdown'
      ? `The ERC-7730 registry at [${source.commit.slice(0, 7)}](${compareLink}) (${source.date}).`
      : `The ERC-7730 registry at ${source.commit.slice(0, 7)} (${source.date}): ${compareLink}`,
    '',
    ...formatTable(
      ['', 'Added', 'Removed', 'Changed'],
      [
        toRow('Contracts (calldata index)', calldataChanges),
        toRow('Typed messages (EIP-712 index)', eip712Changes),
        toRow('Descriptor files', descriptorChanges)
      ]
    ),
    ...formatList('Added descriptors', descriptorChanges.added, format),
    ...formatList('Changed descriptors', descriptorChanges.changed, format),
    ...formatList('Removed descriptors', descriptorChanges.removed, format),
    ...formatList("Ambire's changes", notes, format, { asCode: false }),
    ...(calldataChanges.removed.length || eip712Changes.removed.length
      ? [
          '',
          'Transactions and messages of removed contracts are no longer described with ERC-7730.'
        ]
      : [])
  ].join('\n')
}

const run = async () => {
  const registryDirectory = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'erc7730-registry-'))

  try {
    const [ownTexts, previous] = await Promise.all([
      readJsonFiles(ownDescriptorsPath),
      readPreviousRegistry()
    ])
    const ownDescriptors = Object.fromEntries(
      Object.entries(ownTexts).map(([ownPath, text]) => [ownPath, JSON.parse(text)])
    )
    const previousCommit = previous?.index.source?.commit
    const {
      choice,
      source: upstreamSource,
      files,
      readText
    } = cloneRegistry(registryDirectory, previousCommit)
    if (choice.kind === 'upToDate') {
      console.log(
        `The bundled registry is built from ${previousCommit?.slice(0, 7)}, which is not older than ${choice.commit.hash.slice(0, 7)}, the newest commit of the registry that is ${MIN_UPSTREAM_COMMIT_AGE_MS / 86400000} days old. Building it again from ${previousCommit?.slice(0, 7)}`
      )
    }
    const {
      registry: { calldataIndex, eip712Index, descriptors },
      notes,
      amended
    } = applyAmendments(buildRegistry(files), amendments, ownDescriptors)
    const textsByPath = getDescriptorFiles({
      descriptors,
      amended: new Set(amended),
      readUpstreamText: readText,
      ownTexts
    })
    const filePaths = getDescriptorFilePaths(Object.keys(textsByPath))
    const descriptorFiles: DescriptorFiles = Object.fromEntries(
      Object.entries(textsByPath).map(([descriptorPath, text]) => [
        filePaths.get(descriptorPath)!,
        text
      ])
    )
    const includes = sortByKey(
      Object.fromEntries(
        Object.entries(descriptors)
          .map(([descriptorPath, descriptor]) => [descriptorPath, getIncludes(descriptor)] as const)
          .filter(([, paths]) => paths.length)
      )
    )

    const calldataChanges = getChanges(previous?.index.calldataIndex, calldataIndex)
    const eip712Changes = getChanges(previous?.index.eip712Index, eip712Index)
    const descriptorChanges = getChanges(previous?.descriptorFiles, descriptorFiles)
    assertNotTooManyRemoved(calldataChanges, 'contracts of the calldata index')
    assertNotTooManyRemoved(eip712Changes, 'contracts of the EIP-712 index')

    const hasRegistryChanged = [calldataChanges, eip712Changes, descriptorChanges].some(
      ({ added, removed, changed }) => added.length || removed.length || changed.length
    )
    // Kept when nothing changed, so the files don't change just because of an unrelated commit
    const source =
      hasRegistryChanged || !previous?.index.source?.date ? upstreamSource : previous.index.source
    const serializedIndex = serializeIndex({ source, calldataIndex, eip712Index, includes })
    assertSize('registryIndex.json', serializedIndex)
    Object.entries(descriptorFiles).forEach(([descriptorPath, text]) =>
      assertSize(descriptorPath, text)
    )
    // Formatted as the rest of the code, so that it passes the linter
    const loadersSource = await formatWithPrettier(getLoadersSource(filePaths), {
      parser: 'typescript',
      printWidth: 100,
      singleQuote: true,
      semi: false,
      trailingComma: 'none'
    })

    await writeDescriptorFiles(descriptorFiles)
    await fsPromises.writeFile(indexPath, serializedIndex, 'utf8')
    await fsPromises.writeFile(loadersPath, loadersSource, 'utf8')

    const summaryInput = {
      calldataChanges,
      eip712Changes,
      descriptorChanges,
      source,
      previousCommit,
      notes
    }
    if (process.env.ERC7730_REGISTRY_SUMMARY_PATH) {
      await fsPromises.writeFile(
        process.env.ERC7730_REGISTRY_SUMMARY_PATH,
        `${getSummary({ ...summaryInput, format: 'markdown' })}\n`,
        'utf8'
      )
    }

    console.log(getSummary({ ...summaryInput, format: 'terminal' }))
  } finally {
    await fsPromises.rm(registryDirectory, { recursive: true, force: true })
  }
}

run().catch((error) => {
  console.error('Failed to update the ERC-7730 registry:', error.message ?? error)
  process.exitCode = 1
})
