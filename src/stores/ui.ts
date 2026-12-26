import { reactive } from "vue";

/** The two main pages of the window. */
export type MainTab = "create" | "queue";

/** Transient UI state (not persisted). */
export const ui = reactive({
  settingsOpen: false,
  aboutOpen: false,
  /** The console is folded down to its header; the workspace takes the room. */
  consoleCollapsed: false,
  tab: "create" as MainTab,
  /** The "choose a task type" dialog, opened for files dropped on no tile in particular. */
  typeChooserOpen: false,
  /** Paths waiting in that dialog for the user to pick a type. */
  typeChooserPaths: [] as string[],
  /** "Clear the task list" asks for confirmation before it acts. */
  clearConfirmOpen: false,
});
