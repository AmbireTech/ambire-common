import {
  createFetchWithRelayerCustomHeaders,
  parseRelayerCustomHeaders
} from './helpers/relayerCustomHeaders'
import { createFetchWithGetRetry } from './helpers/fetchRetry'
import { cenaUrl, relayerUrl } from './relayerUrls'

// Stands in for `node-fetch` (see jest.config.js), because many tests pass it straight to
// the code under test and so never reach the global fetch. The full path skips that mapping.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const nodeFetch = require('node-fetch/lib/index.js')

const headers = parseRelayerCustomHeaders(process.env.RELAYER_CUSTOM_HEADERS)

const fetchWithHeaders = Object.keys(headers).length
  ? createFetchWithRelayerCustomHeaders(nodeFetch, headers, [relayerUrl, cenaUrl])
  : nodeFetch

// The relayer, velcro and cena are live services, which now and then answer that they are
// rate limited or briefly unavailable. Their GET requests only read data, so they are sent
// again, instead of failing a test even though the code under test works.
const fetchForTests = Object.assign(createFetchWithGetRetry(fetchWithHeaders), nodeFetch)

fetchForTests.default = fetchForTests

module.exports = fetchForTests
