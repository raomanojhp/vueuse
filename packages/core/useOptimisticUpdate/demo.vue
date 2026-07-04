<script setup lang="ts">
import { useOptimisticUpdate } from '@vueuse/core'
import { shallowRef } from 'vue'

// Simulated server: holds the "real" liked state and can be told to fail.
const serverLiked = shallowRef(false)
const latency = shallowRef(1000)

const { value, confirmed, isPending, error, mutate } = useOptimisticUpdate(false)

function commit(next: boolean, shouldFail: boolean) {
  return new Promise<boolean>((resolve, reject) => {
    setTimeout(() => {
      if (shouldFail) {
        reject(new Error('Server rejected the update'))
      }
      else {
        serverLiked.value = next
        resolve(next)
      }
    }, latency.value)
  })
}

// Success path: optimistic flip that the server accepts.
function toggleSuccess() {
  const next = !value.value
  mutate(next, () => commit(next, false))
}

// Failure path: optimistic flip that the server rejects → auto rollback.
function toggleFailure() {
  const next = !value.value
  mutate(next, () => commit(next, true))
}
</script>

<template>
  <div>
    <note>value (what the UI shows): <b>{{ value }}</b></note>
    <note>confirmed (last committed): <b>{{ confirmed }}</b></note>
    <note>server state: <b>{{ serverLiked }}</b></note>
    <note>isPending: <b>{{ isPending }}</b></note>
    <note v-if="error" class="text-red-500">
      error: {{ (error as Error).message }}
    </note>

    <div class="mt-2">
      <button @click="toggleSuccess">
        Toggle (succeeds)
      </button>
      <button class="ml-2 orange" @click="toggleFailure">
        Toggle (fails → rollback)
      </button>
    </div>
  </div>
</template>
