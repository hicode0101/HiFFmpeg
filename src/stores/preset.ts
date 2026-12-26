import { reactive } from "vue";
import { DEFAULT_PRESET_ID, PRESETS, defaultValues, presetById, type Values } from "@/lib/presets";

/** Selected scenario, its field values and the shared output settings. */
export const presetState = reactive({
  currentId: DEFAULT_PRESET_ID,
  values: Object.fromEntries(PRESETS.map((p) => [p.id, defaultValues(p)])) as Record<string, Values>,
  /** Output folder; empty = next to the source. */
  outputDir: "",
  overwrite: true,
  /** Whether the folded "advanced" fields are visible. */
  showAdvanced: false,
});

/** Field values of a preset (created on first use so they persist while switching). */
export function currentValues(presetId: string): Values {
  if (!presetState.values[presetId]) {
    presetState.values[presetId] = defaultValues(presetById(presetId));
  }
  return presetState.values[presetId];
}
