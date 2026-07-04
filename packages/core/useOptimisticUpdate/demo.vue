<script setup lang="ts">
import { useOptimisticUpdate } from '@vueuse/core'
import { shallowRef } from 'vue'

// Toggle to force the next commit to reject — lets the demo show BOTH the
// success (confirm) path and the failure (rollback) path interactively.
const failNext = shallowRef(false)

// Simulated server-side "like count". Delay is randomized so overlapping
// clicks meaningfully test the stale-resolve concurrency guarantee.
async function commitLikes(next: number): Promise<number> {
  const delay = 400 + Math.random() * 900
  await new Promise(r => setTimeout(r, delay))
  if (failNext.value) {
    failNext.value = false
    throw new Error('Server rejected the update')
  }
  return next
}

const { value, confirmed, isPending, error, mutate } = useOptimisticUpdate(
  0,
  commitLikes,
)

function bump(delta: number) {
  // Read from the visible value so rapid clicks compound optimistically.
  void mutate(value.value + delta).catch(() => { /* handled reactively */ })
}
</script>

<template>
  <div>
    <note>
      Click <b>Like</b> repeatedly to fire overlapping commits — the display
      updates instantly, and only the latest confirms. Flip <b>fail next</b>
      to watch the value roll back to the last confirmed state.
    </note>

    <p>Displayed value: <b>{{ value }}</b></p>
    <p>Confirmed value: <b>{{ confirmed }}</b></p>
    <p>Pending: <b>{{ isPending }}</b></p>
    <p v-if="error" class="text-red">
      Error: {{ (error as Error).message }}
    </p>

    <button @click="bump(1)">
      Like (+1)
    </button>
    <button @click="bump(-1)">
      Unlike (-1)
    </button>
    <label class="ml-2">
      <input v-model="failNext" type="checkbox">
      Fail next commit
    </label>
  </div>
</template>
