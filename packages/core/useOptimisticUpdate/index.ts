import type { MaybeRefOrGetter, Ref } from 'vue'
import { tryOnScopeDispose } from '@vueuse/shared'
import { shallowReadonly, shallowRef, toValue } from 'vue'

export interface UseOptimisticUpdateOptions<T> {
  /**
   * Called when a commit succeeds and its value is confirmed.
   *
   * Only fired for the latest in-flight mutation; stale commits are ignored.
   */
  onSuccess?: (value: T) => void

  /**
   * Called when the latest commit rejects, right after the value rolls back
   * to the last confirmed state.
   */
  onError?: (error: unknown) => void
}

export interface UseOptimisticUpdateReturn<T> {
  /**
   * The value the UI should render. Reflects the optimistic value the moment
   * `mutate` is called, then settles to the confirmed value on success or
   * rolls back to the last confirmed value on failure.
   */
  value: Readonly<Ref<T>>

  /**
   * The last value that was successfully committed. Optimistic updates do not
   * touch this until their commit resolves, so it is a safe rollback target.
   */
  confirmed: Readonly<Ref<T>>

  /**
   * `true` while at least one commit is in flight (ref-counted across
   * overlapping mutations).
   */
  isPending: Readonly<Ref<boolean>>

  /**
   * The error from the latest rejected commit, or `null` when the latest
   * mutation settled successfully. Reset to `null` when a new mutation starts.
   */
  error: Readonly<Ref<unknown>>

  /**
   * Apply an optimistic value immediately and run the async `commit`.
   *
   * On success the optimistic value is confirmed; on failure the value rolls
   * back to the last confirmed state and `error` is populated. Only the latest
   * mutation may confirm state — a slow commit that resolves after a newer one
   * is ignored so it cannot clobber the newer confirmed value.
   *
   * @param optimisticValue The value to show immediately (a value or getter).
   * @param commit          Caller-supplied async work; its resolved value, if
   *                        any, becomes the confirmed value (falls back to the
   *                        optimistic value when it resolves `undefined`).
   * @returns The confirmed value on success, or `undefined` if this mutation
   *          failed or was superseded by a newer one.
   */
  mutate: (
    optimisticValue: MaybeRefOrGetter<T>,
    commit: () => Promise<T | void>,
  ) => Promise<T | undefined>
}

/**
 * Reactive optimistic UI state: apply a value instantly, run an async commit,
 * confirm on success or automatically roll back on failure.
 *
 * @see https://vueuse.org/useOptimisticUpdate
 * @param initialValue The initial confirmed value (a value or getter).
 * @param options
 */
export function useOptimisticUpdate<T>(
  initialValue: MaybeRefOrGetter<T>,
  options: UseOptimisticUpdateOptions<T> = {},
): UseOptimisticUpdateReturn<T> {
  const { onSuccess, onError } = options

  const initial = toValue(initialValue)
  const value = shallowRef<T>(initial)
  const confirmed = shallowRef<T>(initial)
  const error = shallowRef<unknown>(null)
  const pendingCount = shallowRef(0)
  const isPending = shallowRef(false)

  // Monotonic sequence token. Every mutation captures the value it bumps this
  // to; only the mutation whose token still equals `latestSeq` on resolve is
  // allowed to confirm/rollback state. This is what makes a slow commit that
  // resolves after a newer one a no-op, so it can never overwrite the newer
  // confirmed value.
  let latestSeq = 0

  // `disposed` guards against a commit resolving after the owning scope is
  // gone, so we never touch refs post-teardown.
  let disposed = false
  tryOnScopeDispose(() => {
    disposed = true
  })

  async function mutate(
    optimisticValue: MaybeRefOrGetter<T>,
    commit: () => Promise<T | void>,
  ): Promise<T | undefined> {
    const seq = ++latestSeq
    const isLatest = () => !disposed && seq === latestSeq

    // Apply optimistically and synchronously — the UI updates before we await.
    value.value = toValue(optimisticValue)
    error.value = null
    pendingCount.value += 1
    isPending.value = true

    try {
      const result = await commit()
      // A newer mutation started while we were awaiting — drop this result so
      // it cannot clobber the newer confirmed state.
      if (!isLatest())
        return undefined

      const next = (result === undefined ? value.value : result) as T
      confirmed.value = next
      value.value = next
      error.value = null
      onSuccess?.(next)
      return next
    }
    catch (err) {
      if (isLatest()) {
        // Roll back to the last CONFIRMED value, not the pre-optimistic render
        // value — intervening successful mutations may have advanced it.
        value.value = confirmed.value
        error.value = err
        onError?.(err)
      }
      return undefined
    }
    finally {
      if (!disposed) {
        pendingCount.value = Math.max(0, pendingCount.value - 1)
        isPending.value = pendingCount.value > 0
      }
    }
  }

  return {
    value: shallowReadonly(value) as Readonly<Ref<T>>,
    confirmed: shallowReadonly(confirmed) as Readonly<Ref<T>>,
    isPending: shallowReadonly(isPending),
    error: shallowReadonly(error),
    mutate,
  }
}
