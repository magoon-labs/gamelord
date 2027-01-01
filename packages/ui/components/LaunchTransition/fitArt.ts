export interface Size {
  height: number;
  width: number;
}

export interface Rect extends Size {
  x: number;
  y: number;
}

/** The most that may be cropped off the art to fill the screen, as a fraction of it. */
const MAX_CROP = 0.25;

/** Whether art close enough to the screen's shape fills it. Other art, like tall boxes, is shown whole. */
export function fillsScreen(art: Size, screen: Size): boolean {
  const ratio = (art.width * screen.height) / (art.height * screen.width);
  // Art that failed to load has no size.
  return Number.isNaN(ratio) || 1 - Math.min(ratio, 1 / ratio) <= MAX_CROP;
}

/** Where the art goes on the screen. */
export function fitArt(art: Size, screen: Size): Rect {
  if (fillsScreen(art, screen)) {
    return { height: screen.height, width: screen.width, x: 0, y: 0 };
  }
  const scale = Math.min(screen.width / art.width, screen.height / art.height);
  const width = art.width * scale;
  const height = art.height * scale;
  return { height, width, x: (screen.width - width) / 2, y: (screen.height - height) / 2 };
}
