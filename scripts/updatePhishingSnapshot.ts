import { promises as fsPromises } from 'fs'
import path from 'path'

import { buildPhishingListBinary } from './phishing/buildPhishingListBinary'
import {
  assertCanReplace,
  buildPhishingSnapshot,
  getPhishingSnapshotSummary,
  parsePhishingSnapshot,
  PhishingSnapshot,
  serializePhishingSnapshot
} from './phishing/snapshot'

// Regenerates `src/consts/phishing/snapshot.json`, the copy of the relayer's phishing list
// (scam domains and addresses), and `src/consts/phishing/bundled/phishing-list.bin`, the file built
// from it that ships with the wallet. Run it with
// `npm run phishing:update:snapshot`; `.github/workflows/update-phishing-snapshot.yml` runs it every
// week. It is NOT called at runtime, and app code must not import the snapshot (see
// `scripts/phishing/AGENTS.md`).
//
// It fetches the full list once, so that the version and the lists always come from the same
// response. The update fails, and writes nothing, if the response is not in the expected shape, if
// an address or a domain is not in its canonical form, if the version is lower than the committed
// one, or if the list shrank by more than 5% (see `scripts/phishing/snapshot.ts`).
//
// The file only changes when the list does: the lists are sorted and free of duplicates, and each
// entry is on a line of its own (see `serializePhishingSnapshot`).
//
// Set `PHISHING_SNAPSHOT_SUMMARY_PATH` to also write a summary of the changes there (for the body
// of a PR). Set `PHISHING_SNAPSHOT_ALLOW_SHRINK=true` to save a list from which many domains or
// addresses really were removed.

const PHISHING_LIST_URL = 'https://cena.ambire.com/api/v3/scamchecker/data'

/** The list is about 11 MB. The timeout covers the download of the body too */
const FETCH_TIMEOUT_MS = 120 * 1000

const outputPath = path.join(__dirname, '..', 'src', 'consts', 'phishing', 'snapshot.json')
const binaryOutputPath = path.join(path.dirname(outputPath), 'bundled', 'phishing-list.bin')

const fetchPhishingList = async (): Promise<PhishingSnapshot> => {
  const response = await fetch(PHISHING_LIST_URL, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  })
  if (response.status !== 200) {
    throw new Error(
      `The relayer answered ${PHISHING_LIST_URL} with status ${response.status} ${response.statusText}`
    )
  }

  return parsePhishingSnapshot(await response.json(), 'The response of the relayer')
}

const readPreviousSnapshot = async (): Promise<PhishingSnapshot | null> => {
  let content: string
  try {
    content = await fsPromises.readFile(outputPath, 'utf8')
  } catch (error: any) {
    if (error.code === 'ENOENT') return null
    throw error
  }

  return parsePhishingSnapshot(JSON.parse(content), 'The committed snapshot')
}

const run = async () => {
  // Read first, so that a broken committed snapshot fails the update before the download starts
  const previous = await readPreviousSnapshot()
  const snapshot = buildPhishingSnapshot(await fetchPhishingList())
  assertCanReplace(previous, snapshot, {
    allowShrink: process.env.PHISHING_SNAPSHOT_ALLOW_SHRINK === 'true'
  })
  const serialized = serializePhishingSnapshot(snapshot)
  const binary = buildPhishingListBinary(snapshot)

  await fsPromises.mkdir(path.dirname(binaryOutputPath), { recursive: true })
  await fsPromises.writeFile(outputPath, serialized, 'utf8')
  await fsPromises.writeFile(binaryOutputPath, binary)

  const summary = getPhishingSnapshotSummary(previous, snapshot)
  if (process.env.PHISHING_SNAPSHOT_SUMMARY_PATH) {
    await fsPromises.writeFile(process.env.PHISHING_SNAPSHOT_SUMMARY_PATH, `${summary}\n`, 'utf8')
  }

  console.log(summary)
  console.log(
    `\nWrote ${path.relative(process.cwd(), outputPath)} (${(Buffer.byteLength(serialized, 'utf8') / 1024 / 1024).toFixed(2)} MB)`
  )
  console.log(
    `Wrote ${path.relative(process.cwd(), binaryOutputPath)} (${(binary.length / 1024 / 1024).toFixed(2)} MB)`
  )
}

run().catch((error) => {
  // A failed fetch has the reason (e.g. a timeout or a refused connection) only in its cause
  const cause = error?.cause ? ` (${error.cause.message ?? error.cause})` : ''
  console.error(
    'Failed to update the phishing list snapshot:',
    `${error?.message ?? error}${cause}`
  )
  process.exitCode = 1
})
