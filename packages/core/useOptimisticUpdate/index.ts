import type { MaybeRefOrGetter, Ref } from 'vue'
import { tryOnScopeDispose } from '@vueuse/shared'
import { shallowReadonly, shallowRef, toValue } from 'vue'

export interface UseOptimisticUpdateOptions<T> {
  /**
   * Callback when a commit resolves successfully and its result is applied.
   *
   * Note: only the latest in-flight mutation can confirm state; stale
   * (superseded) resolutions are ignored and this callback is NOT fired for
   * them.
   */
  onSuccess?: (value: T) => void

  /**
   * Callback when the latest in-flight commit rejects and the value is rolled
   * back to the last confirmed state. Stale rejections do not trigger this
   * callback and do not surface as `error`.
   */
  onError?: (error: unknown) => void

  /**
   * When the async commit function resolves, whether to overwrite the
   * currently displayed optimistic value with the resolved value (the
   * "server-truth" pattern) or keep the optimistic value the caller passed in.
   *
   * @default true
   */
  useResolvedValue?: boolean
}

export interface UseOptimisticUpdateReturn<T, Params extends any[] = []> {
  /**
   * The value to render. Reflects the latest optimistic value while a mutation
   * is in flight, and settles to the confirmed value once the latest mutation
   * resolves (or rolls back to it on rejection).
   */
  value: Readonly<Ref<T>>

  /**
   * The last confirmed value. Rollback target on failure.
   */
  confirmed: Readonly<Ref<T>>

  /**
   * Whether any mutation is currently in flight (ref-counted across
   * overlapping mutations).
   */
  isPending: Readonly<Ref<boolean>>

  /**
   * The error from the latest (non-stale) rejected commit, or `null`.
   * Cleared at the start of every new mutation.
   */
  error: Readonly<Ref<unknown>>

  /**
   * Apply an optimistic value synchronously and run the async commit.
   *
   * Concurrency: every call to `mutate` gets a monotonically increasing
   * sequence token. Only the resolution of the most-recently issued token is
   * allowed to confirm or roll back state; earlier in-flight commits whose
   * tokens have been superseded resolve silently. This makes stale-resolve
   * ordering deterministic: a slow first mutation cannot clobber a newer,
   * already-confirmed value when it finally settles.
   *
   * The returned promise resolves with the confirmed value on success and
   * rejects with the underlying error on failure — for both stale and latest
   * mutations, so callers awaiting a specific `mutate()` still see its
   * outcome even though only the latest one moves shared state.
   */
  mutate: (optimisticValue: T, ...args: Params) => Promise<T>

  /**
   * Manually replace the confirmed value (and mirror it to `value` if no
   * mutation is in flight). Useful for hydrating from external truth (e.g.
   * subscription updates) without going through a commit.
   */
  setConfirmed: (value: T) => void
}

/**
 * Reactive optimistic UI state with automatic rollback and deterministic
 * concurrency.
 *
 * The caller applies an optimistic value that shows immediately; the composable
 * runs an async commit function and, on success, promotes the resolved value
 * to the confirmed state, or on failure rolls back to the last confirmed
 * state. Overlapping mutations are reconciled by monotonic sequence tokens so
 * a stale (late-resolving) commit never overwrites a newer confirmed value.
 *
 * @see https://vueuse.org/useOptimisticUpdate
 * @param initial   Initial confirmed value (ref, getter, or plain value).
 * @param commitFn  Async function that performs the real mutation. It receives
 *                  the optimistic value plus any extra args passed to
 *                  `mutate`, and must resolve with the authoritative value or
 *                  reject to trigger rollback.
 * @param options
 */
export function useOptimisticUpdate<T, Params extends any[] = []>(
  initial: MaybeRefOrGetter<T>,
  commitFn: (optimisticValue: T, ...args: Params) => Promise<T>,
  options: UseOptimisticUpdateOptions<T> = {},
): UseOptimisticUpdateReturn<T, Params> {
  const {
    onSuccess,
    onError,
    useResolvedValue = true,
  } = options

  const initialValue = toValue(initial)

  const value = shallowRef<T>(initialValue)
  const confirmed = shallowRef<T>(initialValue)
  const pendingCount = shallowRef(0)
  const isPending = shallowRef(false)
  const error = shallowRef<unknown>(null)

  // Monotonic sequence token. Only the latest issued token may mutate shared
  // state on resolve/reject; earlier ones are treated as stale.
  let sequence = 0
  let latest = 0
  let disposed = false

  function begin() {
    pendingCount.value += 1
    isPending.value = true
  }

  function end() {
    pendingCount.value = Math.max(0, pendingCount.value - 1)
    isPending.value = pendingCount.value > 0
  }

  async function mutate(optimisticValue: T, ...args: Params): Promise<T> {
    if (disposed)
      return Promise.reject(new Error('useOptimisticUpdate: scope disposed'))

    const token = ++sequence
    latest = token

    // Apply optimistically & clear error synchronously — this is what makes
    // the UI feel instant.
    value.value = optimisticValue
    error.value = null
    begin()

    try {
      const result = await commitFn(optimisticValue, ...args)

      // Stale resolutions never touch shared state. A slower mutation
      // resolving after a newer one has already confirmed must not clobber
      // the newer confirmed value — that's the core concurrency invariant.
      if (token === latest && !disposed) {
        const next = useResolvedValue ? result : optimisticValue
        confirmed.value = next
        value.value = next
        onSuccess?.(next)
      }
      return result
    }
    catch (e) {
      if (token === latest && !disposed) {
        // Roll back to the last CONFIRMED state, which may have been advanced
        // by intervening successful mutations, not merely the pre-optimistic
        // value at the time this mutation started.
        value.value = confirmed.value
        error.value = e
        onError?.(e)
      }
      throw e
    }
    finally {
      end()
    }
  }

  function setConfirmed(next: T): void {
    confirmed.value = next
    // If nothing is in flight, mirror to the visible value; otherwise leave
    // the optimistic overlay alone — the pending commit will reconcile it.
    if (pendingCount.value === 0)
      value.value = next
  }

  tryOnScopeDispose(() => {
    disposed = true
  })

  return {
    value: shallowReadonly(value) as Readonly<Ref<T>>,
    confirmed: shallowReadonly(confirmed) as Readonly<Ref<T>>,
    isPending: shallowReadonly(isPending) as Readonly<Ref<boolean>>,
    error: shallowReadonly(error) as Readonly<Ref<unknown>>,
    mutate,
    setConfirmed,
  }
}
