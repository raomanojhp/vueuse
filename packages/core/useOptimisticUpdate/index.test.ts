import { describe, expect, it, vi } from 'vitest'
import { useOptimisticUpdate } from './index'

/**
 * A promise whose resolution is controlled externally, so tests can decide the
 * exact order in which overlapping commits settle.
 */
function defer<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('useOptimisticUpdate', () => {
  it('should be defined', () => {
    expect(useOptimisticUpdate).toBeDefined()
  })

  it('should initialize with the given value', () => {
    const { value, confirmed, isPending, error } = useOptimisticUpdate(1)
    expect(value.value).toBe(1)
    expect(confirmed.value).toBe(1)
    expect(isPending.value).toBe(false)
    expect(error.value).toBe(null)
  })

  it('should accept a getter as the initial value', () => {
    const { value, confirmed } = useOptimisticUpdate(() => 'hello')
    expect(value.value).toBe('hello')
    expect(confirmed.value).toBe('hello')
  })

  it('optimistic apply: updates value synchronously before commit resolves', () => {
    const { value, confirmed, isPending, mutate } = useOptimisticUpdate(0)
    const d = defer<number>()

    // Do not await — assert synchronously right after calling mutate.
    mutate(5, () => d.promise)
    expect(value.value).toBe(5)
    expect(confirmed.value).toBe(0)
    expect(isPending.value).toBe(true)

    d.resolve(5)
  })

  it('confirm: confirms value and clears pending on success', async () => {
    const { value, confirmed, isPending, error, mutate } = useOptimisticUpdate(0)
    const d = defer<number>()

    const p = mutate(10, () => d.promise)
    expect(value.value).toBe(10)
    expect(confirmed.value).toBe(0)
    expect(isPending.value).toBe(true)

    d.resolve(10)
    const result = await p

    expect(result).toBe(10)
    expect(value.value).toBe(10)
    expect(confirmed.value).toBe(10)
    expect(isPending.value).toBe(false)
    expect(error.value).toBe(null)
  })

  it('confirm: falls back to optimistic value when commit resolves undefined', async () => {
    const { value, confirmed, mutate } = useOptimisticUpdate('a')
    await mutate('b', async () => {})
    expect(value.value).toBe('b')
    expect(confirmed.value).toBe('b')
  })

  it('rollback: rolls back to last confirmed value and exposes error on rejection', async () => {
    const { value, confirmed, isPending, error, mutate } = useOptimisticUpdate(0)
    const err = new Error('boom')
    const d = defer<number>()

    const p = mutate(99, () => d.promise)
    expect(value.value).toBe(99)

    d.reject(err)
    const result = await p

    expect(result).toBeUndefined()
    expect(value.value).toBe(0) // rolled back to confirmed
    expect(confirmed.value).toBe(0)
    expect(isPending.value).toBe(false)
    expect(error.value).toBe(err)
  })

  it('rollback: targets the last confirmed value, not the pre-optimistic render value', async () => {
    const { value, confirmed, mutate } = useOptimisticUpdate(0)

    // First mutation succeeds → confirmed becomes 1.
    await mutate(1, async () => 1)
    expect(confirmed.value).toBe(1)

    // Second mutation fails → must roll back to 1, not 0.
    await mutate(2, async () => {
      throw new Error('nope')
    })
    expect(value.value).toBe(1)
    expect(confirmed.value).toBe(1)
  })

  it('concurrency: a stale late-resolving commit does not clobber a newer confirmed value', async () => {
    const { value, confirmed, mutate } = useOptimisticUpdate(0)
    const slow = defer<number>()
    const fast = defer<number>()

    // A (slow) starts first, then B (fast) starts.
    const pA = mutate(1, () => slow.promise)
    const pB = mutate(2, () => fast.promise)

    // Optimistically, value reflects the latest mutation.
    expect(value.value).toBe(2)

    // B resolves first and confirms 2.
    fast.resolve(2)
    expect(await pB).toBe(2)
    expect(confirmed.value).toBe(2)
    expect(value.value).toBe(2)

    // A resolves LATER — it is stale and must be ignored.
    slow.resolve(1)
    expect(await pA).toBeUndefined()
    expect(confirmed.value).toBe(2)
    expect(value.value).toBe(2)
  })

  it('concurrency: a stale rejection does not roll back a newer confirmed value', async () => {
    const { value, confirmed, error, mutate } = useOptimisticUpdate(0)
    const slow = defer<number>()
    const fast = defer<number>()

    const pA = mutate(1, () => slow.promise)
    const pB = mutate(2, () => fast.promise)

    fast.resolve(2)
    await pB
    expect(confirmed.value).toBe(2)

    // A rejects late — must not roll back or set error, since B is newer.
    slow.reject(new Error('stale'))
    await pA
    expect(value.value).toBe(2)
    expect(confirmed.value).toBe(2)
    expect(error.value).toBe(null)
  })

  it('isPending is ref-counted across overlapping mutations', async () => {
    const { isPending, mutate } = useOptimisticUpdate(0)
    const d1 = defer<number>()
    const d2 = defer<number>()

    const p1 = mutate(1, () => d1.promise)
    const p2 = mutate(2, () => d2.promise)
    expect(isPending.value).toBe(true)

    d2.resolve(2)
    await p2
    // One commit still in flight.
    expect(isPending.value).toBe(true)

    d1.resolve(1)
    await p1
    expect(isPending.value).toBe(false)
  })

  it('resets error when a new mutation starts', async () => {
    const { error, mutate } = useOptimisticUpdate(0)

    await mutate(1, async () => {
      throw new Error('first')
    })
    expect(error.value).toBeInstanceOf(Error)

    const d = defer<number>()
    mutate(2, () => d.promise)
    expect(error.value).toBe(null)
    d.resolve(2)
  })

  it('invokes onSuccess and onError callbacks', async () => {
    const onSuccess = vi.fn()
    const onError = vi.fn()
    const { mutate } = useOptimisticUpdate<number>(0, { onSuccess, onError })

    await mutate(1, async () => 1)
    expect(onSuccess).toHaveBeenCalledWith(1)

    const err = new Error('x')
    await mutate(2, async () => {
      throw err
    })
    expect(onError).toHaveBeenCalledWith(err)
  })
})
