<script setup lang="ts">
import { computed } from "vue";
import { NButton } from "naive-ui";
import { useI18n } from "vue-i18n";
import { useReport } from "@/lib/useReport";
import { chooseType } from "@/stores/newTask";
import { ui } from "@/stores/ui";
import DialogCard from "./DialogCard.vue";
import TaskTypeGrid from "./TaskTypeGrid.vue";

// Files were dropped or picked without a task type: pick one to continue
// in its settings dialog.
const { t } = useI18n();
const { ignored } = useReport();

const open = computed({
  get: () => ui.typeChooserOpen,
  set: (value: boolean) => {
    if (!value) {
      ui.typeChooserOpen = false;
      ui.typeChooserPaths = [];
    }
  },
});

const count = computed(() => ui.typeChooserPaths.length);

async function onChoose(presetId: string): Promise<void> {
  const pending = chooseType(presetId);
  if (pending) ignored(await pending);
}
</script>

<template>
  <DialogCard
    v-model:open="open"
    :title="t('picker.title')"
    :aria-label="t('picker.title')"
    :close-label="t('picker.cancel')"
    :width="620"
    :min-width="520"
    :min-height="300"
    :initial-height="330"
  >
    <p class="picker-hint">
      {{ count ? t("picker.hint", { count }) : t("picker.hintEmpty") }}
    </p>
    <TaskTypeGrid :grouped="false" @select="onChoose" />

    <template #footer>
      <NButton @click="open = false">{{ t("picker.cancel") }}</NButton>
    </template>
  </DialogCard>
</template>

<style scoped>
.picker-hint {
  margin: 0 0 14px;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--text-secondary);
}
</style>
