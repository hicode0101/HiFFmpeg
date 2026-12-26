/**
 * Fluent-style inline SVG icons (24x24 grid, 1.6px rounded strokes).
 * Rendered by Icon.vue via v-html on an <svg> host.
 */
export const icons: Record<string, string> = {
  // scaffold chrome
  settings: `<path d="M4 7h8.2M16.8 7H20M4 17h3.2M11.8 17H20"/><circle cx="14.5" cy="7" r="2.3"/><circle cx="9.5" cy="17" r="2.3"/>`,
  dismiss: `<path d="M6 6l12 12M18 6 6 18"/>`,
  minimize: `<path d="M5 12h14"/>`,
  maximize: `<rect x="5.5" y="5.5" width="13" height="13" rx="1.8"/>`,
  restore: `<rect x="5" y="8.2" width="10.8" height="10.8" rx="1.6"/><path d="M8.6 5.8h8.6A1.6 1.6 0 0 1 18.8 7.4v8.6"/>`,
  terminal: `<path d="M5 7l5 5-5 5"/><path d="M12 17h7"/>`,
  globe: `<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.7 2.3 4 5.2 4 8.5s-1.3 6.2-4 8.5c-2.7-2.3-4-5.2-4-8.5s1.3-6.2 4-8.5z"/>`,
  moon: `<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>`,
  sun: `<circle cx="12" cy="12" r="4"/><path d="M12 2.8v1.8M12 19.4v1.8M2.8 12h1.8M19.4 12h1.8M5.2 5.2l1.3 1.3M17.5 17.5l1.3 1.3M18.8 5.2l-1.3 1.3M6.5 17.5l-1.3 1.3"/>`,
  info: `<circle cx="12" cy="12" r="8.5"/><path d="M12 11.2v4.6"/><path d="M12 8h.01"/>`,

  // generic actions
  plus: `<path d="M12 5v14M5 12h14"/>`,
  folder: `<path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4.2l2 2.2H19a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19.2H5a1.5 1.5 0 0 1-1.5-1.5z"/>`,
  file: `<path d="M6.5 3.5h7l5 5v11a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><path d="M13.5 3.5v5h5"/>`,
  trash: `<path d="M5 7h14M10 7V5.2h4V7M7 7l.8 12h8.4L17 7M10 10.5v5.5M14 10.5v5.5"/>`,
  copy: `<rect x="8" y="8" width="11" height="11" rx="1.8"/><path d="M16 8V6a1.8 1.8 0 0 0-1.8-1.8H6A1.8 1.8 0 0 0 4.2 6v8.2A1.8 1.8 0 0 0 6 16h2"/>`,
  save: `<path d="M5 4.5h11l3.5 3.5v11a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1v-13.5a1 1 0 0 1 1-1z"/><path d="M8 4.5v5h7v-5M8 19.5v-6h8v6"/>`,
  play: `<path d="M8 5.5v13l10-6.5z"/>`,
  stop: `<rect x="6" y="6" width="12" height="12" rx="1.5"/>`,
  link: `<path d="M10 14a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1"/><path d="M14 10a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1"/>`,
  check: `<path d="M5 12.5l4.5 4.5L19 7.5"/>`,
  warning: `<path d="M12 4 3.5 19h17z"/><path d="M12 10v4M12 16.5h.01"/>`,
  error: `<circle cx="12" cy="12" r="8.5"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7"/>`,
  clock: `<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5.2l3.2 2"/>`,
  refresh: `<path d="M19 12a7 7 0 1 1-2-4.9"/><path d="M19 4.5V8h-3.5"/>`,
  external: `<path d="M14 5h5v5M19 5l-8 8"/><path d="M17 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 5 18.5v-9A1.5 1.5 0 0 1 6.5 8H11"/>`,
  chevronDown: `<path d="M7 10l5 5 5-5"/>`,
  chevronUp: `<path d="M7 14l5-5 5 5"/>`,
  chevronRight: `<path d="M10 7l5 5-5 5"/>`,
  eraser: `<path d="M14.5 5.5 20 11l-7.5 7.5H8l-4-4z"/><path d="M9 10.5 14.5 16M11 18.5h9"/>`,
  book: `<path d="M5 5.5A1.5 1.5 0 0 1 6.5 4H19v15.5H6.5A1.5 1.5 0 0 0 5 21z"/><path d="M5 18.5A1.5 1.5 0 0 1 6.5 17H19"/>`,
  download: `<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>`,
  edit: `<path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17z"/><path d="M13.5 8.5l3 3"/>`,
  list: `<path d="M8 6h12M8 12h12M8 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>`,
  stack: `<path d="M12 3.5 3.5 8 12 12.5 20.5 8z"/><path d="M3.5 12.5 12 17l8.5-4.5"/><path d="M3.5 17 12 21.5 20.5 17"/>`,

  // presets
  repeat: `<path d="M4 9a2 2 0 0 1 2-2h12.5"/><path d="M15.5 4 19 7l-3.5 3"/><path d="M20 15a2 2 0 0 1-2 2H5.5"/><path d="M8.5 20 5 17l3.5-3"/>`,
  scissors: `<circle cx="6.5" cy="7" r="2.5"/><circle cx="6.5" cy="17" r="2.5"/><path d="M8.6 8.4 20 18M8.6 15.6 20 6"/>`,
  rotate: `<path d="M19 12a7 7 0 1 1-7-7h5"/><path d="M14 2 17 5l-3 3"/>`,
  merge: `<path d="M4 6h3a4 4 0 0 1 4 4v4a4 4 0 0 0 4 4h5"/><path d="M4 18h3a4 4 0 0 0 4-4"/><path d="M17 15l3 3-3 3"/>`,
  music: `<path d="M9 17.5V6.2l10-2v11.3"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>`,
  musicOff: `<path d="M9 17.5V6.2l10-2v11.3"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/><path d="M4 4l16 16"/>`,
  text: `<path d="M5 6.5V5h14v1.5M12 5v14M9 19h6"/>`,
  gif: `<rect x="3.5" y="5" width="17" height="14" rx="1.8"/><path d="M9.3 10.4a1.5 1.5 0 1 0 .3 2.5v-.9h-.6"/><path d="M12.3 10v4M14.8 10h2M14.8 10v4"/>`,
  image: `<rect x="4" y="5" width="16" height="14" rx="1.8"/><circle cx="9" cy="10" r="1.6"/><path d="M4.5 17l4.5-4.5 3 3 2.5-2.5 4.5 4.5"/>`,
  film: `<rect x="3.5" y="5" width="17" height="14" rx="1.8"/><path d="M8 5v14M16 5v14M3.5 9.5H8M3.5 14.5H8M16 9.5h4.5M16 14.5h4.5"/>`,
  monitor: `<rect x="3.5" y="5" width="17" height="12" rx="1.8"/><path d="M9 20.5h6M12 17v3.5"/>`,
  cast: `<path d="M5 8.5A1.5 1.5 0 0 1 6.5 7h11A1.5 1.5 0 0 1 19 8.5v7a1.5 1.5 0 0 1-1.5 1.5H12"/><path d="M4.5 12a7.5 7.5 0 0 1 7.5 7.5M4.5 16a3.5 3.5 0 0 1 3.5 3.5"/><path d="M4.5 19.5h.01"/>`,
};
