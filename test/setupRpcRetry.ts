import { createFetchWithRpcRetry } from './helpers/rpcRetry'

// Runs before every test file. Many tests talk to live RPCs, which now and then answer that
// they are rate limited or briefly unavailable. Sending such a request again keeps those
// answers from failing tests that have nothing to do with them. A test that sets its own
// `global.fetch` replaces this one.
global.fetch = createFetchWithRpcRetry(global.fetch)
