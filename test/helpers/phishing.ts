import { buildPhishingListBinary } from '../../scripts/phishing/buildPhishingListBinary'

/** The list a test app ships with: the shape of the snapshot. */
export type TestPhishingList = {
  version?: number
  domains?: string[]
  addresses?: string[]
}

/**
 * The bundled phishing list loader of a test app, built the same way as the file of the apps.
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
