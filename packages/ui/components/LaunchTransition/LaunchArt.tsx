import React from "react";
import { cn } from "../../utils";
import { TVStatic } from "../TVStatic";

export interface LaunchArtProps {
  /** Drawn on top of the art, inside its corners. */
  children?: React.ReactNode;
  className?: string;
  /** Cover art URL. Without one, the art is TV static with the title, like the game's card. */
  coverArt?: string;
  ref?: React.Ref<HTMLDivElement>;
  style?: React.CSSProperties;
  title: string;
}

/**
 * The picture that travels from the library card to the game window. Both windows
 * draw it with this component so the handover between them can't be seen.
 */
export const LaunchArt: React.FC<LaunchArtProps> = ({
  children,
  className,
  coverArt,
  ref,
  style,
  title,
}) => (
  <div className={cn("overflow-hidden bg-black", className)} ref={ref} style={style}>
    {coverArt ? (
      <img alt="" className="h-full w-full object-cover" src={coverArt} />
    ) : (
      <>
        <TVStatic active />
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-3 pb-3 pt-8">
          <span className="line-clamp-2 text-lg font-bold leading-tight text-white">{title}</span>
        </div>
      </>
    )}
    {children}
  </div>
);

/** Resolves once the art inside `element` has decoded and had a chance to paint. */
export async function whenArtPainted(element: HTMLElement): Promise<void> {
  try {
    await element.querySelector("img")?.decode();
  } catch {
    // A broken image must not hold up the game.
  }
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    // Hidden windows don't get animation frames.
    setTimeout(resolve, 100);
  });
}
