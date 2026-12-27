// Types for miuzhuan.js: 缪篆 seal characters laid out as one face and carved
// into outlines. x to the right, y downwards.

/** How the data writes a character. */
export type GlyphKind =
  /** The 《说文》 form of the character itself. */
  | 'own'
  /** Put together from components, because 《说文》 does not have it (她、涛). */
  | 'made'
  /** Written with `as`, another form of the same character (东 → 東). */
  | 'alias'
  /** Written with `as`, a customary loan in seal carving (太 → 泰). */
  | 'loan';

/** A skeleton in slots: w, h and the strokes' points, with `sway` off each stroke. */
export interface GlyphSkeleton { w: number; h: number; s: Array<Array<number[]> & { sway?: number[][] }>; }

export interface LoadedGlyph {
  ch: string;
  /** null: the data does not have this character. */
  kind: GlyphKind | null;
  /** The character whose form is used, for 'alias' and 'loan'. */
  as: string | null;
  /** The form that is used was put together from components. */
  made: boolean;
  glyph: GlyphSkeleton | null;
}

export interface GlyphSource {
  load(ch: string): Promise<LoadedGlyph>;
  loadMany(text: string): Promise<LoadedGlyph[]>;
}

export interface LoaderOptions {
  /** Folder that serves the files of data/seal/, ending in a slash. */
  baseUrl?: string;
  /** Replaces fetch: resolves to the parsed file number `index` (0..63). */
  fetchChunk?(index: number): Promise<unknown> | unknown;
}

export function createLoader(options?: LoaderOptions): GlyphSource;
/** The number (0..63) of the data file that holds a character. */
export function chunkOf(ch: string): number;

export interface Box { x: number; y: number; w: number; h: number; }

export interface CarveOptions {
  /** Where the characters may go, in any unit. Results use the same unit. */
  box: Box;
  /** zhu: red strokes; bai: white strokes, a little closer together. Default zhu. */
  style?: 'zhu' | 'bai';
  /** rtl: columns, from the right (default). ltr: rows, from the top. */
  order?: 'rtl' | 'ltr';
  /** Same characters, options and seed give the same outlines. Default 1. */
  seed?: number;
  /** 0..1, stroke width as a share of the line spacing. Default 0.62. */
  weight?: number;
  /** 0..1, how much loose ends fold into empty space (盘曲). Default 0.3. */
  folds?: number;
  /** 0..1, round turns instead of square ones, and wider arcs in inner corners. Default 0.4. */
  round?: number;
  /** 0..1, how much of the bends and slants of small seal script remain. Default 0.7. */
  flow?: number;
  /** 0..1, how far the hand and the knife stray. Default 0.5. */
  hand?: number;
  /** How much wider strokes may be cut where there is room beside them. Default 0.35 for zhu, 0.8 for bai. */
  swell?: number;
  /** Leaves room between the characters for grid lines. */
  grid?: boolean;
  /** Space between the box and the ink, as a multiple of the usual one gap. Default 1. */
  pad?: number;
  /** Samples across the box; more is finer and slower. Default 800. */
  detail?: number;
}

export interface CarvedGlyph {
  ch: string;
  /** The part of the box set aside for this character. */
  cell: Box;
  /** Closed outlines (M, L, Z) around the centre of the ink at 0, 0. Empty when the glyph is missing. */
  d: string;
  /** Centre of the ink. */
  cx: number;
  cy: number;
  /** Size of the ink. */
  w: number;
  h: number;
}

export interface CarvedSeal {
  /** In reading order. */
  glyphs: CarvedGlyph[];
  /** Lines between neighbouring characters, out to the edge of the box. */
  guides: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  /** Character indexes per column (per row when order is ltr). */
  rows: number[][];
  /** Distance between neighbouring lines, the same all over the face. */
  spacing: number;
  /** Stroke width. */
  stroke: number;
}

/** Lays out one to nine characters and carves them. Glyphs may be null. */
export function carveSeal(chars: ReadonlyArray<{ ch: string; glyph: GlyphSkeleton | null }>, options: CarveOptions): CarvedSeal;

/** Closed outlines where the samples turn positive, as [x0, y0, x1, y1, ...] each. */
export function contour(field: ArrayLike<number>, width: number, height: number): number[][];
/** Drops points within `tolerance` of the line through their neighbours. */
export function simplify(loop: number[], tolerance: number): number[];
/** SVG path data for loops, after x -> (x - ox) * scale. */
export function pathData(loops: number[][], scale?: number, ox?: number, oy?: number): string;

/** Seeded random numbers in 0..1. */
export function rng(seed: number): () => number;
/** Smooth noise, about -1..1, one feature per unit. */
export function gradNoise(seed: number): (x: number, y: number) => number;

/** The four ink pastes of the web page, as thin, full and deep RGB colours. */
export const INKS: Record<'zhusha' | 'zhubiao' | 'chen' | 'mo', { name: string; thin: number[]; full: number[]; deep: number[] }>;

/** The layout behind renderSeal and carveSeal. */
export function layoutSeal(chars: ReadonlyArray<{ ch: string; glyph: GlyphSkeleton | null }>, options: Record<string, unknown>): any;
/** Draws a finished print, frame, wear and ink included, as the web page does. */
export function renderSeal(canvas: any, chars: ReadonlyArray<{ ch: string; glyph: GlyphSkeleton | null }>, options: Record<string, unknown>): any;
