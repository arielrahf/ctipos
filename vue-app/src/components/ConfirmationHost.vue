<script setup>
import { nextTick, ref, watch } from "vue";
import { activeConfirmation, resolveConfirmation } from "../domain/confirmation.js";
import { translate } from "../domain/language.js";

const cancelButton = ref(null);

watch(activeConfirmation, async confirmation => {
  if (!confirmation) return;
  await nextTick();
  cancelButton.value?.focus();
});

function onKeydown(event) {
  if (event.key !== "Escape") return;
  event.preventDefault();
  resolveConfirmation(false);
}
</script>

<template>
  <Teleport to="body">
    <Transition name="confirmation-popup">
      <div
        v-if="activeConfirmation"
        class="confirmation-overlay"
        tabindex="-1"
        @click.self="resolveConfirmation(false)"
        @keydown="onKeydown"
      >
        <section
          class="confirmation-dialog"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="app-confirmation-title"
          aria-describedby="app-confirmation-message"
        >
          <div class="confirmation-heading">
            <span class="confirmation-icon" :class="activeConfirmation.tone" aria-hidden="true">!</span>
            <div>
              <h2 id="app-confirmation-title">{{ translate(activeConfirmation.title) }}</h2>
              <p id="app-confirmation-message">{{ translate(activeConfirmation.message) }}</p>
            </div>
          </div>
          <div class="confirmation-actions">
            <button ref="cancelButton" type="button" class="confirmation-cancel" @click="resolveConfirmation(false)">
              {{ translate(activeConfirmation.cancelLabel) }}
            </button>
            <button
              type="button"
              class="confirmation-accept"
              :class="activeConfirmation.tone"
              @click="resolveConfirmation(true)"
            >
              {{ translate(activeConfirmation.confirmLabel) }}
            </button>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.confirmation-overlay {
  position: fixed;
  z-index: 3100;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 18px;
  background: rgb(15 30 27 / 48%);
}

.confirmation-dialog {
  display: grid;
  width: min(100%, 440px);
  gap: 22px;
  padding: 22px;
  border: 1px solid #e3e9e7;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 20px 60px rgb(0 0 0 / 24%);
}

.confirmation-heading {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr);
  align-items: start;
  gap: 13px;
}

.confirmation-icon {
  display: grid;
  width: 42px;
  height: 42px;
  place-items: center;
  border-radius: 50%;
  font-size: 23px;
  font-weight: 800;
}

.confirmation-icon.warning {
  background: #fff3d8;
  color: #966000;
}

.confirmation-icon.danger {
  background: #ffeded;
  color: #a53131;
}

.confirmation-dialog h2,
.confirmation-dialog p {
  margin: 0;
}

.confirmation-dialog h2 {
  color: #172a33;
  font-size: 18px;
}

.confirmation-dialog p {
  margin-top: 6px;
  color: #617079;
  font-size: 14px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.confirmation-actions {
  display: flex;
  justify-content: flex-end;
  gap: 9px;
}

.confirmation-actions button {
  min-width: 92px;
  min-height: 40px;
  padding: 8px 14px;
  border: 1px solid #dfe7e6;
  border-radius: 9px;
  background: #fff;
  color: #263a40;
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 700;
}

.confirmation-actions button:focus-visible {
  outline: 3px solid rgb(22 115 95 / 30%);
  outline-offset: 2px;
}

.confirmation-actions .confirmation-accept {
  border-color: #16735f;
  background: #16735f;
  color: #fff;
}

.confirmation-actions .confirmation-accept.danger {
  border-color: #ad3636;
  background: #ad3636;
}

.confirmation-actions .confirmation-accept.warning {
  border-color: #16735f;
  background: #16735f;
}

.confirmation-popup-enter-active,
.confirmation-popup-leave-active {
  transition: opacity 0.18s ease;
}

.confirmation-popup-enter-active .confirmation-dialog,
.confirmation-popup-leave-active .confirmation-dialog {
  transition: opacity 0.18s ease, transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.confirmation-popup-enter-from,
.confirmation-popup-leave-to {
  opacity: 0;
}

.confirmation-popup-enter-from .confirmation-dialog,
.confirmation-popup-leave-to .confirmation-dialog {
  transform: translateY(12px) scale(0.96);
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .confirmation-popup-enter-active,
  .confirmation-popup-leave-active,
  .confirmation-popup-enter-active .confirmation-dialog,
  .confirmation-popup-leave-active .confirmation-dialog {
    transition-duration: 0.01ms;
  }
}
</style>
