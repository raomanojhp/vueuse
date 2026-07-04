---
category: State
---

# useOptimisticUpdate

Reactive optimistic UI state. Apply a value instantly, run an async commit, and confirm it on success or automatically roll back to the last confirmed value on failure — with reactive `isPending` and `error` state and deterministic handling of overlapping mutations.

This is the classic "optimistic UI" pattern (a like button, an inline rename, a toggle) packaged as a reusable, typed, SSR-safe composable. It is **not** a data-fetching/caching layer — the commit function is caller-supplied and simply returns a promise.

## Usage

```ts
import { useOptimisticUpdate } from '@vueuse/core'

const { value, confirmed, isPending, error, mutate } = useOptimisticUpdate(false)

async function toggleLike() {
  // `value` flips instantly; `confirmed` only updates once the request resolves.
  await mutate(!value.value, () => api.setLike(!value.value))
  // On rejection, `value` rolls back to `confirmed` and `error` is populated.
}
```

### Return Values

| Property    | Description                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------- |
| `value`     | The value the UI should render. Updates optimistically the moment `mutate` is called, then settles or rolls back          |
| `confirmed` | The last successfully committed value. Untouched until a commit resolves, so it is a safe rollback target                 |
| `isPending` | `true` while at least one commit is in flight (ref-counted across overlapping mutations)                                  |
| `error`     | The error from the latest rejected commit, or `null` when the latest mutation succeeded. Reset to `null` on each `mutate` |
| `mutate`    | Apply an optimistic value and run the async commit; resolves to the confirmed value or `undefined` on failure/supersede   |

### Concurrency

Overlapping mutations are reconciled with a monotonic **sequence token**. Every call to `mutate` bumps and captures a token; when its commit settles, it may only confirm state or roll back if its token is still the latest. A slow mutation `A` that resolves _after_ a newer mutation `B` has already confirmed is therefore ignored — it can never clobber the newer confirmed value. This means the confirmed state always reflects the most recently _started_ mutation that resolved, never a stale straggler.

Rollback always targets the last **confirmed** value, not the pre-optimistic render value, so intervening successful mutations are preserved.

`isPending` is ref-counted: it is `true` whenever any commit is in flight and returns to `false` only once every overlapping commit has settled.

### Callbacks

```ts
const { mutate } = useOptimisticUpdate(0, {
  // Fired only for the latest mutation when its commit succeeds
  onSuccess(value) {
    console.log('confirmed', value)
  },
  // Fired when the latest commit rejects, after the value rolls back
  onError(error) {
    console.error(error)
  },
})
```
