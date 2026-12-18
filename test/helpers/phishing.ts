// eslint-disable-next-line @typescript-eslint/no-require-imports
const { buildPhishingListBinary } = require('../../scripts/phishing/buildPhishingListBinary')

/** The list a test app ships with: the snapshot shape the build step reads. */
export type TestPhishingList = {
  version?: number
  domains?: string[]
  addresses?: string[]
}

/**
 * The bundled phishing list loader of a test app, built with the same build step as the apps.
 * Empty by default: no domain or address is listed, so every check passes.
 */
export const makeBundledPhishingListLoader = ({
  version = 1,
  domains = [],
  addresses = []
}: TestPhishingList = {}): (() => Promise<Uint8Array>) => {
  const bytes = new Uint8Array(buildPhishingListBinary({ version, domains, addresses }))

  return async () => bytes
}
