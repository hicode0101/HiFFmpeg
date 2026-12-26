import { reactive } from "vue";
import { PRESETS, defaultValues, presetById, type Values } from "@/lib/presets";

/**
 * Draft settings of the task dialog. The dialog opens a preset with the
 * values it had last time a task of that type was added; a cancelled dialog
 * puts them back.
 */
export const presetState = reactive({
  values: Object.fromEntries(PRESETS.map((p) => [p.id, defaultValues(p)])) as Record<string, Values>,
  /** Output folder; empty = next to the source. */
  outputDir: "",
  overwrite: true,
  /** Whether the folded "advanced" fields are visible. */
  showAdvanced: false,
});

/** Draft field values of a preset (created on first use so they persist). */
export function currentValues(presetId: string): Values {
  if (!presetState.values[presetId]) {
    presetState.values[presetId] = defaultValues(presetById(presetId));
  }
  return presetState.values[presetId];
}
