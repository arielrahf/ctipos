<script setup>
import { activeToast } from "../domain/toast.js";
import { translate } from "../domain/language.js";
</script>

<template>
  <Teleport to="body">
    <div
      class="app-toast-host"
      :aria-live="activeToast?.type === 'error' ? 'assertive' : 'polite'"
      aria-atomic="true"
    >
      <Transition name="app-toast">
        <p
          v-if="activeToast"
          :key="activeToast.id"
          class="app-toast"
          :class="activeToast.type"
          :role="activeToast.type === 'error' ? 'alert' : 'status'"
        >
          {{ translate(activeToast.message) }}
        </p>
      </Transition>
    </div>
  </Teleport>
</template>

<style scoped>
.app-toast-host {
  position: fixed;
  z-index: 3000;
  top: calc(env(safe-area-inset-top, 0px) + 12px);
  left: 50%;
  width: min(560px, calc(100vw - 24px));
  transform: translateX(-50%);
  pointer-events: none;
}

.app-toast {
  width: 100%;
  margin: 0;
  padding: 13px 18px;
  border: 1px solid;
  border-radius: 12px;
  box-shadow: 0 10px 28px rgb(23 42 51 / 16%);
  font-size: 14px;
  font-weight: 650;
  text-align: center;
}

.app-toast.success {
  border-color: #d5e7df;
  background: #eff8f4;
  color: #245c4b;
}

.app-toast.error {
  border-color: #f0c9c6;
  background: #fff0ef;
  color: #9f3430;
}

.app-toast-enter-active,
.app-toast-leave-active {
  transition: transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.2s ease;
}

.app-toast-enter-from,
.app-toast-leave-to {
  transform: translate(-50%, -140%);
  opacity: 0;
}

.app-toast-enter-to,
.app-toast-leave-from {
  transform: translate(-50%, 0);
  opacity: 1;
}

@media (prefers-reduced-motion: reduce) {
  .app-toast-enter-active,
  .app-toast-leave-active {
    transition-duration: 0.01ms;
  }
}
</style>
