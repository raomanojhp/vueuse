import { promiseTimeout } from '@vueuse/shared'
import { describe, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { useOptimisticUpdate } from './index'

describe('useOptimisticUpdate', () => {
  it('should be defined', () => {
    expect(useOptimisticUpdate).toBeDefined()
  })

  it('applies the optimistic value synchronously before the commit resolves', async () => {
    let resolveCommit!: () => void
    const commit = vi.fn((v: number) => new Promise<number>((r) => {
      resolveCommit = () => r(v)
    }))

    const { value, confirmed, isPending, mutate } = useOptimisticUpdate(0, commit)
    expect(value.value).toBe(0)

    const promise = mutate(7)
    // Optimistic apply is synchronous — visible before awaiting.
    expect(value.value).toBe(7)
    expect(confirmed.value).toBe(0)
    expect(isPending.value).toBe(true)

    resolveCommit()
    await promise
    expect(value.value).toBe(7)
    expect(confirmed.value).toBe(7)
    expect(isPending.value).toBe(false)
  })

  it('confirms with the resolved (server) value by default', async () => {
    const commit = vi.fn(async (_v: number) => 42)
    const { value, confirmed, mutate } = useOptimisticUpdate(0, commit)

    const result = await mutate(7)
    expect(result).toBe(42)
    // useResolvedValue defaults to true, so server value wins
    expect(value.value).toBe(42)
    expect(confirmed.value).toBe(42)
  })

  it('keeps the optimistic value when useResolvedValue is false', async () => {
    const commit = vi.fn(async (_v: number) => 42)
    const { value, confirmed, mutate } = useOptimisticUpdate(0, commit, {
      useResolvedValue: false,
    })

    await mutate(7)
    expect(value.value).toBe(7)
    expect(confirmed.value).toBe(7)
  })

  it('rolls back to the last confirmed value on rejection', async () => {
    const err = new Error('boom')
    let call = 0
    const commit = vi.fn(async (v: number) => {
      call++
      if (call === 2)
        throw err
      return v
    })
    const onError = vi.fn()
    const { value, confirmed, error, isPending, mutate } = useOptimisticUpdate(0, commit, { onError })

    // First mutation succeeds → confirmed advances to 5
    await mutate(5)
    expect(confirmed.value).toBe(5)
    expect(value.value).toBe(5)
    expect(error.value).toBeNull()

    // Second mutation rejects → must roll back to 5 (last confirmed), not 0
    await expect(mutate(9)).rejects.toBe(err)
    expect(value.value).toBe(5)
    expect(confirmed.value).toBe(5)
    expect(error.value).toBe(err)
    expect(isPending.value).toBe(false)
    expect(onError).toHaveBeenCalledWith(err)
  })

  it('reflects overlapping mutations via ref-counted isPending', async () => {
    const resolvers: Array<() => void> = []
    const commit = vi.fn((v: number) => new Promise<number>((r) => {
      resolvers.push(() => r(v))
    }))
    const { isPending, mutate } = useOptimisticUpdate(0, commit)

    const p1 = mutate(1)
    const p2 = mutate(2)
    expect(isPending.value).toBe(true)

    // Resolve first — still pending because p2 is in flight
    resolvers[0]()
    await promiseTimeout(0)
    expect(isPending.value).toBe(true)

    // Resolve second — now idle
    resolvers[1]()
    await Promise.all([p1, p2])
    expect(isPending.value).toBe(false)
  })

  it('stale resolutions do NOT overwrite a newer confirmed value (concurrency)', async () => {
    // Two mutations issued in order A, B. A is slow, B is fast.
    // B confirms first with value 'B'. When A finally resolves, its
    // resolution must be ignored — value/confirmed remain 'B'.
    const resolvers: Record<string, () => void> = {}
    const commit = vi.fn((v: string) => new Promise<string>((r) => {
      resolvers[v] = () => r(v)
    }))
    const onSuccess = vi.fn()
    const { value, confirmed, mutate } = useOptimisticUpdate('initial', commit, { onSuccess })

    const pA = mutate('A') // slow, will resolve last
    const pB = mutate('B') // fast, will resolve first

    // After issuing both, the latest optimistic value is 'B'
    expect(value.value).toBe('B')

    // Fast mutation resolves first → confirms 'B'
    resolvers.B()
    await pB
    expect(value.value).toBe('B')
    expect(confirmed.value).toBe('B')
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(onSuccess).toHaveBeenLastCalledWith('B')

    // Slow mutation resolves AFTER — must NOT clobber 'B'
    resolvers.A()
    await pA
    expect(value.value).toBe('B')
    expect(confirmed.value).toBe('B')
    // No extra onSuccess for the stale resolution
    expect(onSuccess).toHaveBeenCalledTimes(1)
  })

  it('stale rejections do NOT clobber a newer confirmed value or surface as error', async () => {
    // A rejects after B confirms — the rejection must be swallowed for state
    // purposes, though the returned promise from mutate('A') still rejects.
    const err = new Error('A failed')
    let rejectA!: (e: unknown) => void
    let resolveB!: () => void
    const commit = vi.fn((v: string) => new Promise<string>((res, rej) => {
      if (v === 'A')
        rejectA = rej
      else
        resolveB = () => res(v)
    }))
    const onError = vi.fn()
    const { value, confirmed, error, mutate } = useOptimisticUpdate('initial', commit, { onError })

    const pA = mutate('A')
    const pB = mutate('B')

    resolveB()
    await pB
    expect(confirmed.value).toBe('B')

    // Late rejection of the stale mutation
    rejectA(err)
    await expect(pA).rejects.toBe(err)

    // State is unaffected by the stale rejection
    expect(value.value).toBe('B')
    expect(confirmed.value).toBe('B')
    expect(error.value).toBeNull()
    expect(onError).not.toHaveBeenCalled()
  })

  it('clears error at the start of a new mutation and calls onSuccess on success', async () => {
    let mode: 'ok' | 'fail' = 'fail'
    const err = new Error('nope')
    const commit = vi.fn(async (v: number) => {
      if (mode === 'fail')
        throw err
      return v
    })
    const onSuccess = vi.fn()
    const { value, error, mutate } = useOptimisticUpdate(0, commit, { onSuccess })

    await expect(mutate(3)).rejects.toBe(err)
    expect(error.value).toBe(err)
    expect(value.value).toBe(0)

    mode = 'ok'
    const p = mutate(4)
    // Error cleared synchronously as new mutation begins
    expect(error.value).toBeNull()
    await p
    expect(value.value).toBe(4)
    expect(onSuccess).toHaveBeenCalledWith(4)
  })

  it('setConfirmed updates confirmed and (when idle) the visible value', async () => {
    let release!: () => void
    const commit = vi.fn((v: number) => new Promise<number>((r) => {
      release = () => r(v)
    }))
    const { value, confirmed, setConfirmed, mutate } = useOptimisticUpdate(0, commit)

    setConfirmed(10)
    expect(confirmed.value).toBe(10)
    expect(value.value).toBe(10)

    // While a mutation is in flight, setConfirmed updates confirmed but does
    // not disturb the optimistic overlay.
    const p = mutate(99)
    expect(value.value).toBe(99)
    setConfirmed(11)
    expect(confirmed.value).toBe(11)
    expect(value.value).toBe(99)

    release()
    await p
  })

  it('accepts a MaybeRefOrGetter as the initial value', () => {
    const source = shallowRef(5)
    const { value, confirmed } = useOptimisticUpdate(source, async v => v)
    expect(value.value).toBe(5)
    expect(confirmed.value).toBe(5)
  })

  it('is a no-op after its scope is disposed', async () => {
    const scope = effectScope()
    let api!: ReturnType<typeof useOptimisticUpdate<number>>
    scope.run(() => {
      api = useOptimisticUpdate(0, async v => v)
    })
    scope.stop()

    await expect(api.mutate(1)).rejects.toBeInstanceOf(Error)
  })
})
