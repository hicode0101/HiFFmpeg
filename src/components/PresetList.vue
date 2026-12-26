<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { PRESET_CATEGORIES, PRESETS } from "@/lib/presets";
import { presetState } from "@/stores/preset";
import Icon from "./Icon.vue";

const { t } = useI18n();

const groups = computed(() =>
  PRESET_CATEGORIES.map((category) => ({
    ...category,
    presets: PRESETS.filter((preset) => preset.category === category.id),
  })),
);
</script>

<template>
  <nav class="preset-list" :aria-label="t('app.presetList')">
    <div v-for="group in groups" :key="group.id" class="preset-group">
      <div class="group-title">{{ t(group.nameKey) }}</div>
      <button
        v-for="preset in group.presets"
        :key="preset.id"
        type="button"
        class="preset-item"
        :class="{ active: presetState.currentId === preset.id }"
        :title="t(preset.descKey)"
        @click="presetState.currentId = preset.id"
      >
        <span class="item-icon"><Icon :name="preset.icon" :size="17" /></span>
        <span class="item-label">{{ t(preset.nameKey) }}</span>
      </button>
    </div>
  </nav>
</template>

<style scoped>
.preset-list {
  flex: 0 0 188px;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 6px 12px;
  border-right: 1px solid var(--stroke);
  background: var(--bg-window);
}

.preset-group + .preset-group {
  margin-top: 10px;
}

.group-title {
  padding: 4px 10px 4px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-tertiary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.preset-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 7px 10px 7px 12px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font-family: inherit;
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease;
}
.preset-item:hover {
  background: var(--bg-hover);
}
.preset-item:active {
  background: var(--bg-active);
}
/* Fluent NavigationView: active row gets a subtle fill and an accent bar */
.preset-item.active {
  background: var(--accent-subtle-bg);
  color: var(--accent);
}
.preset-item.active::before {
  content: "";
  position: absolute;
  left: 0;
  top: 8px;
  bottom: 8px;
  width: 3px;
  border-radius: 2px;
  background: var(--accent);
}

.item-icon {
  display: inline-flex;
  color: var(--text-secondary);
}
.preset-item.active .item-icon {
  color: var(--accent);
}

.item-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
