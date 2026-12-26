<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { PRESET_CATEGORIES, PRESETS, type Preset } from "@/lib/presets";
import Icon from "./Icon.vue";

// The supported task types as tiles (icon over name), grouped by category.
// A tile is a drop target for files (`data-drop-preset`); clicking it opens
// the task settings dialog.
const props = defineProps<{
  /** Grouped by category with headings (the page), or one flat grid (the chooser dialog). */
  grouped?: boolean;
  /** Preset whose tile is under dragged files. */
  dropTarget?: string | null;
}>();
const emit = defineEmits<{ select: [presetId: string] }>();

const { t } = useI18n();

interface Section {
  id: string;
  /** Empty for the single section of the flat grid. */
  nameKey: string;
  presets: Preset[];
}

// Standalone presets (the recorders) have their own tabs and are never offered here.
const gridPresets = computed(() => PRESETS.filter((preset) => !preset.standalone));

const sections = computed<Section[]>(() =>
  props.grouped
    ? PRESET_CATEGORIES.map((category) => ({
        id: category.id,
        nameKey: category.nameKey,
        presets: gridPresets.value.filter((preset) => preset.category === category.id),
      })).filter((section) => section.presets.length > 0)
    : [{ id: "all", nameKey: "", presets: gridPresets.value }],
);
</script>

<template>
  <div class="type-grid" :class="{ flat: !grouped }">
    <section v-for="group in sections" :key="group.id" class="type-group">
      <div v-if="group.nameKey" class="group-title">{{ t(group.nameKey) }}</div>
      <div class="tiles">
        <button
          v-for="preset in group.presets"
          :key="preset.id"
          type="button"
          class="type-tile"
          :class="{ 'drop-target': dropTarget === preset.id }"
          :data-drop-preset="preset.id"
          :title="t(preset.descKey)"
          :aria-label="t(preset.nameKey)"
          @click="emit('select', preset.id)"
        >
          <span class="tile-icon"><Icon :name="preset.icon" :size="22" /></span>
          <span class="tile-name">{{ t(preset.nameKey) }}</span>
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.type-grid {
  padding: 6px 18px 20px;
}
.type-grid.flat {
  padding: 0;
}

.type-group + .type-group {
  margin-top: 14px;
}

.group-title {
  margin: 0 0 6px 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-tertiary);
}

.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  gap: 4px;
}
.type-grid.flat .tiles {
  grid-template-columns: repeat(auto-fill, minmax(124px, 1fr));
}

.type-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  min-height: 88px;
  padding: 14px 6px 12px;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-primary);
  font-family: inherit;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.type-tile:hover {
  background: var(--bg-hover);
}
.type-tile:active {
  background: var(--bg-active);
}
/* Files dragged over this tile would become tasks of its type */
.type-tile.drop-target {
  background: var(--accent-subtle-bg);
  border-color: var(--accent);
}

.tile-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: var(--radius-md);
  background: var(--accent-subtle-bg);
  color: var(--accent);
  transition: background 0.15s ease, box-shadow 0.15s ease;
}
/* Fluent card feel: the icon lifts onto its own layer while hovered */
.type-tile:hover .tile-icon {
  background: var(--bg-layer);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.14);
}
.type-tile.drop-target .tile-icon {
  background: var(--bg-layer);
}

.tile-name {
  font-size: 12.5px;
  line-height: 1.3;
  text-align: center;
}
</style>
