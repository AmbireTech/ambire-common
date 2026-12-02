import { createHash } from 'crypto'

import { ERC7730_AMBIRE_PATH_PREFIX } from '../../src/libs/humanizer/erc7730/consts'
import { BundledRegistry } from './build'

// The files `scripts/updateErc7730Registry.ts` writes in `src/consts/erc7730/`: what they hold,
// and how they are written. Kept apart from the script, which runs when it is imported, so the
// tests can run them.

/**
 * The bundled files of the descriptors: path in `descriptors/` -> the text of the file. The path is
 * the descriptor's path in the registry, except for paths that differ only in case (see
 * `getDescriptorFilePaths`)
 */
export type DescriptorFiles = Record<string, string>

export type Source = { repository: string; commit: string; date: string }
/** `registryIndex.json` */
export type RegistryIndex = Omit<BundledRegistry, 'descriptors'> & {
  source: Source
  /** Path -> the paths of the descriptors it includes, for each bundled descriptor that includes any */
  includes: Record<string, string[]>
}

/**
 * The index as JSON with one line per entry, so that a diff shows which entries changed while the
 * file stays about half the size of a fully indented one
 */
export const serializeIndex = ({ source, calldataIndex, eip712Index, includes }: RegistryIndex) => {
  const serializeMap = (map: Record<string, unknown>) => {
    const lines = Object.entries(map).map(
      ([key, value]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)}`
    )

    return lines.length ? `{\n${lines.join(',\n')}\n  }` : '{}'
  }

  return [
    '{',
    `  "source": ${JSON.stringify(source)},`,
    `  "calldataIndex": ${serializeMap(calldataIndex)},`,
    `  "eip712Index": ${serializeMap(eip712Index)},`,
    `  "includes": ${serializeMap(includes)}`,
    '}',
    ''
  ].join('\n')
}

const isChunkNameCharacter = (character: string) =>
  (character >= 'a' && character <= 'z') ||
  (character >= 'A' && character <= 'Z') ||
  (character >= '0' && character <= '9') ||
  character === '.' ||
  character === '_' ||
  character === '-'

/**
 * The webpack chunk of a descriptor: one per folder of the registry (e.g. `erc7730-registry-uniswap`),
 * so that the descriptors of a project, which often include each other, load together, and the
 * extension doesn't get a file for each descriptor. Throws for a folder name that could break out
 * of the comment the name is written in
 */
export const getChunkName = (descriptorPath: string) => {
  const folders = descriptorPath.split('/').slice(0, -1)
  const isSafe = folders.every((folder) => [...folder].every(isChunkNameCharacter))
  if (!isSafe) throw new Error(`${descriptorPath} is in a folder with an unexpected name`)

  return ['erc7730', ...folders].join('-')
}

/**
 * `descriptorLoaders.ts`: a dynamic import of each bundled descriptor by its path, before it is
 * formatted. Written out in full, as bundlers (Metro on mobile) only split static paths
 */
export const getLoadersSource = (filePaths: Map<string, string>) => {
  const loaders = [...filePaths].map(
    ([descriptorPath, filePath]) =>
      `  ${JSON.stringify(descriptorPath)}: () => import(/* webpackChunkName: "${getChunkName(
        descriptorPath
      )}" */ ${JSON.stringify(`./descriptors/${filePath}`)}),`
  )
  return [
    '// Written by `npm run humanizer:update:erc7730Registry` (`scripts/updateErc7730Registry.ts`).',
    '// Never edit it by hand.',
    '',
    '/** A dynamic import of each bundled descriptor, by its path in the registry */',
    'export const ERC7730_DESCRIPTOR_LOADERS: Record<string, () => Promise<{ default: unknown }>> = {',
    ...loaders,
    '}',
    ''
  ].join('\n')
}

/**
 * Path in the registry -> path of its file in `descriptors/`: the same path, except when other
 * paths differ from it only in case. A case-insensitive file system (macOS) would check those out as
 * one file, so each of them gets a short hash of its path before `.json` (the registry has e.g.
 * `calldata-gauntlet-gtUSDCc.json` and `calldata-gauntlet-gtusdcc.json`). Throws if file paths
 * still differ only in case
 */
export const getDescriptorFilePaths = (descriptorPaths: string[]): Map<string, string> => {
  const countByLowerCase = new Map<string, number>()
  descriptorPaths.forEach((one) =>
    countByLowerCase.set(one.toLowerCase(), (countByLowerCase.get(one.toLowerCase()) ?? 0) + 1)
  )
  const filePaths = new Map(
    descriptorPaths.map((descriptorPath) => {
      if (countByLowerCase.get(descriptorPath.toLowerCase()) === 1) {
        return [descriptorPath, descriptorPath]
      }
      const hash = createHash('sha256').update(descriptorPath).digest('hex').slice(0, 8)

      return [descriptorPath, `${descriptorPath.slice(0, -'.json'.length)}.${hash}.json`]
    })
  )
  const lowerCaseFilePaths = new Set([...filePaths.values()].map((one) => one.toLowerCase()))
  if (lowerCaseFilePaths.size !== filePaths.size) {
    throw new Error('Two bundled descriptor files have paths that differ only in case')
  }

  return filePaths
}

/**
 * The text of each bundled descriptor's file, by its registry path: the registry's file as it is,
 * Ambire's own file as it is, or the amended descriptor as JSON. Throws if a file doesn't hold the
 * descriptor the build checked (apart from `includes`, which the build rewrites to paths)
 */
export const getDescriptorFiles = ({
  descriptors,
  amended,
  readUpstreamText,
  ownTexts
}: {
  descriptors: BundledRegistry['descriptors']
  amended: ReadonlySet<string>
  readUpstreamText: (filePath: string) => string
  /** Ambire's own descriptor files, by their path in `ownDescriptorsPath` */
  ownTexts: Record<string, string>
}): DescriptorFiles => {
  const withoutIncludes = (descriptor: Record<string, unknown>) => {
    const copy = { ...descriptor }
    delete copy.includes

    return JSON.stringify(copy)
  }

  return Object.fromEntries(
    Object.keys(descriptors).map((descriptorPath) => {
      const descriptor = descriptors[descriptorPath]!
      if (amended.has(descriptorPath)) {
        return [descriptorPath, `${JSON.stringify(descriptor, null, 2)}\n`]
      }

      const text = descriptorPath.startsWith(ERC7730_AMBIRE_PATH_PREFIX)
        ? ownTexts[descriptorPath.slice(ERC7730_AMBIRE_PATH_PREFIX.length)]
        : readUpstreamText(descriptorPath)
      if (text === undefined || withoutIncludes(JSON.parse(text)) !== withoutIncludes(descriptor)) {
        throw new Error(`The file of ${descriptorPath} is not the descriptor the build checked`)
      }

      return [descriptorPath, text]
    })
  )
}
