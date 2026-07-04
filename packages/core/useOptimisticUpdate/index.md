---
category: State
---

# useOptimisticUpdate

Reactive optimistic UI state with automatic rollback and deterministic concurrency. Apply a value instantly, run an async commit, and let the composable confirm the success path or roll back on failure — without stale commits ever clobbering newer state.

## Usage

```ts
import { useOptimisticUpdate } from '@vueuse/core'

async function saveLikes(next: number): Promise<number> {
  const res = await fetch('/api/likes', {
    method: 'POST',
    body: JSON.stringify({ count: next }),
  })
  if (!res.ok)
    throw new Error('save failed')
  return (await res.json()).count as number
}

const { value, confirmed, isPending, error, mutate } = useOptimisticUpdate(
  0,
  saveLikes,
)

// Instantly bumps `value` to `value.value + 1`, then runs `saveLikes`.
// On success, the resolved server value becomes the confirmed value.
// On failure, `value` snaps back to `confirmed` and `error` is populated.
mutate(value.value + 1)
```

Bind `value` in your template to render the optimistic state; use `confirmed` when you specifically need the last known-good server value.

## Concurrency strategy

Overlapping mutations are reconciled by **monotonic sequence tokens**. Every call to `mutate` is stamped with an incrementing token, and only the resolution of the most-recently issued token is allowed to update `value`, `confirmed`, or `error`. All earlier tokens are considered stale on resolve.

This makes the classic ordering hazard deterministic:

1. `mutate('A')` starts — slow request.
2. `mutate('B')` starts — fast request, resolves first, confirms `'B'`.
3. `mutate('A')` finally resolves — its token is stale, so it does **not** overwrite `'B'`.

The same rule applies to rejections: a late-rejecting stale commit is swallowed for state purposes (it does not set `error` or roll back), though the promise returned from that specific `mutate()` call still rejects so callers awaiting it observe their own outcome. Rollback always targets the **last confirmed value**, which may have been advanced by intervening successful mutations.

`isPending` is ref-counted across all in-flight mutations — it stays `true` until every issued commit has settled.

## Options

```ts
useOptimisticUpdate(initial, commitFn, {
  // Fired only when the LATEST (non-stale) commit succeeds.
  onSuccess: (value) => { console.log('confirmed', value) },
  // Fired only when the LATEST (non-stale) commit rejects.
  onError: (err) => { console.error('rolled back', err) },
  // If true (default), the confirmed value is the value RESOLVED by the
  // commit (server truth). If false, the value the caller passed to
  // `mutate()` is used instead.
  useResolvedValue: true,
})
```

## SSR

The composable performs no `window`/`document`/timer access at module scope and is safe to import and call during server-side rendering. Its cleanup uses `tryOnScopeDispose` so it also cleans up properly inside a Vue component's effect scope.
