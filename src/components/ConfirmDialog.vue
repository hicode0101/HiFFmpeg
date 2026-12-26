<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { NButton } from "naive-ui";
import DialogCard from "./DialogCard.vue";

// Small confirmation dialog for destructive actions: asks before the caller
// acts. Confirming is explicit (the button); the X closes without acting.
withDefaults(
  defineProps<{
    open: boolean;
    title: string;
    text: string;
    /** Confirm button as a destructive action (solid red instead of accent). */
    danger?: boolean;
    confirmText?: string;
    cancelText?: string;
  }>(),
  {
    danger: false,
    confirmText: "",
    cancelText: "",
  },
);

const emit = defineEmits<{
  "update:open": [value: boolean];
  confirm: [];
}>();

const { t } = useI18n();

function close(): void {
  emit("update:open", false);
}

function onConfirm(): void {
  emit("update:open", false);
  emit("confirm");
}
</script>

<template>
  <DialogCard
    class="confirm-card"
    :open="open"
    :title="title"
    :width="420"
    :resizable="false"
    :close-label="cancelText || t('confirmDialog.cancel')"
    @update:open="close"
  >
    <p class="confirm-text">{{ text }}</p>
    <template #footer>
      <NButton size="small" @click="close">{{ cancelText || t("confirmDialog.cancel") }}</NButton>
      <NButton size="small" :type="danger ? 'error' : 'primary'" @click="onConfirm">
        {{ confirmText || t("confirmDialog.confirm") }}
      </NButton>
    </template>
  </DialogCard>
</template>

<style scoped>
.confirm-text {
  margin: 6px 0 16px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-secondary);
  user-select: text;
}

/* DialogCard's footer has no gap of its own; other dialogs space with 10px */
.confirm-card :deep(.dialog-footer) {
  gap: 10px;
}
</style>
