import type { EthereumProvider } from '@kohaku-eth/provider'

import {
  describePrivacyPoolsAddress,
  PrivacyPoolsTraceDetails,
  PrivacyPoolsTracer,
  setPrivacyPoolsTracer,
  startPrivacyPoolsTrace,
  traceKohakuProvider,
  tracePrivacyPools,
  tracePrivacyPoolsSync
} from './trace'

type Recorded = {
  name: string
  details?: PrivacyPoolsTraceDetails
  outcome?: { error?: unknown; details?: PrivacyPoolsTraceDetails }
}

const createRecordingTracer = () => {
  const steps: Recorded[] = []
  const events: Recorded[] = []
  const tracer: PrivacyPoolsTracer = {
    start: (name, details) => {
      const step: Recorded = { name, details }
      steps.push(step)
      return (outcome) => {
        step.outcome = outcome ?? {}
      }
    },
    event: (name, details) => {
      events.push({ name, details })
    }
  }

  return { tracer, steps, events }
}

afterEach(() => setPrivacyPoolsTracer(null))

describe('tracePrivacyPools', () => {
  it('only runs the step when no tracer is installed', async () => {
    await expect(tracePrivacyPools('step', async () => 42)).resolves.toBe(42)
    expect(tracePrivacyPoolsSync('step', () => 'ok')).toBe('ok')
  })

  it('reports a step with its details and the details of its result', async () => {
    const { tracer, steps } = createRecordingTracer()
    setPrivacyPoolsTracer(tracer)

    await tracePrivacyPools('logs', async () => [1, 2, 3], {
      details: { from: '1' },
      describe: (logs) => ({ count: logs.length })
    })

    expect(steps).toEqual([
      { name: 'logs', details: { from: '1' }, outcome: { details: { count: 3 } } }
    ])
  })

  it('reports and rethrows a failed step', async () => {
    const { tracer, steps } = createRecordingTracer()
    setPrivacyPoolsTracer(tracer)
    const error = new Error('boom')

    await expect(
      tracePrivacyPools('step', async () => {
        throw error
      })
    ).rejects.toBe(error)
    expect(() =>
      tracePrivacyPoolsSync('sync step', () => {
        throw error
      })
    ).toThrow(error)

    expect(steps.map(({ outcome }) => outcome?.error)).toEqual([error, error])
  })

  it('ends a manually started step only once', () => {
    const { tracer, steps } = createRecordingTracer()
    setPrivacyPoolsTracer(tracer)

    const end = startPrivacyPoolsTrace('run')
    end({ details: { outcome: 'done' } })
    end({ details: { outcome: 'stopped early' } })

    expect(steps[0]!.outcome).toEqual({ details: { outcome: 'done' } })
  })
})

describe('traceKohakuProvider', () => {
  const provider = {
    _internal: {},
    getLogs: jest.fn(async () => [{}, {}]),
    getBlockNumber: jest.fn(async () => 10n)
  } as unknown as EthereumProvider<object>

  it('returns the same provider when tracing is off', () => {
    expect(traceKohakuProvider(provider, 1n)).toBe(provider)
  })

  it('traces each call with the contract and block range it reads', async () => {
    const { tracer, steps } = createRecordingTracer()
    setPrivacyPoolsTracer(tracer)
    const traced = traceKohakuProvider(provider, 1n)

    await expect(traced.getBlockNumber()).resolves.toBe(10n)
    await traced.getLogs({
      address: '0x6818809EefCe719E480a7526D76bD3e561526b46',
      fromBlock: 5n,
      toBlock: 9n
    })

    expect(steps).toEqual([
      { name: 'rpc.getBlockNumber', details: {}, outcome: { details: {} } },
      {
        name: 'rpc.getLogs',
        details: { address: 'entrypoint', from: '5', to: '9' },
        outcome: { details: { count: 2 } }
      }
    ])
  })
})

describe('describePrivacyPoolsAddress', () => {
  it('names the entrypoint and the pools by their asset', () => {
    expect(describePrivacyPoolsAddress(1n, '0x6818809EefCe719E480a7526D76bD3e561526b46')).toBe(
      'entrypoint'
    )
    expect(describePrivacyPoolsAddress(1n, '0xF241d57C6DebAE225c0F2e6eA1529373C9A9C9fB')).toBe(
      'pool:ETH'
    )
  })

  it('falls back to the address for other contracts and chains', () => {
    expect(describePrivacyPoolsAddress(1n, '0xAbC')).toBe('0xabc')
    expect(describePrivacyPoolsAddress(999999n, '0xAbC')).toBe('0xabc')
    expect(describePrivacyPoolsAddress(1n, undefined)).toBe('undefined')
  })
})
