/** Shared canvas constants (WEBSOCKET_PROTOCOL 12a, CONTRACT_DECISIONS I5). Change ratio / limits here only. */

/** The ONE place the canvas aspect ratio lives (width / height). Fixed 4:3 logical area, letterboxed in the pane. */
export const CANVAS_RATIO = 4 / 3;
/** Wire size units: canvas width = 1000, so rendered px = size * canvasWidthPx / SIZE_UNITS. */
export const SIZE_UNITS = 1000;

export const TOOLS = ['pen', 'eraser', 'line', 'rect', 'ellipse'];
export const SHAPE_TOOLS = new Set(['line', 'rect', 'ellipse']);
export const TOOL_LABELS = { pen: 'Pen', eraser: 'Eraser', line: 'Line', rect: 'Rectangle', ellipse: 'Ellipse' };

/** Six muted inks, absolute hex shared by every client (readable on both the dark and the light pane). */
export const INKS = [
  { hex: '#E8E4DC', name: 'Chalk' },
  { hex: '#E2724A', name: 'Ember' },
  { hex: '#D9A441', name: 'Ochre' },
  { hex: '#5FA97F', name: 'Moss' },
  { hex: '#5B8FB9', name: 'Slate blue' },
  { hex: '#B07CA8', name: 'Mauve' },
];
export const DEFAULT_INK = INKS[1].hex;

export const MIN_SIZE = 1;
export const MAX_SIZE = 32;
export const DEFAULT_SIZE = 6;

export const BATCH_MS = 60;               // move frames no more often than this
export const MAX_POINTS_PER_FRAME = 100;  // 200 numbers
export const MAX_POINTS_PER_STROKE = 1000;
export const REMOTE_STALE_MS = 10000;     // drop a remote in-flight stroke after this long without a frame
export const SWEEP_MS = 1000;
export const COORD_DECIMALS = 4;

export const STROKE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const DRAWABLE_ROOM_STATUS = new Set(['lobby', 'running']);
