import { createFetchWithRpcRetry } from './helpers/fetchRetry'

// Runs before every test file. Many tests talk to live RPCs, which now and then answer that
// they are rate limited or briefly unavailable. Sending such a request again keeps that from
// failing a test even though the code under test works. A test that sets its own
// `global.fetch` replaces this one.
global.fetch = createFetchWithRpcRetry(global.fetch)
