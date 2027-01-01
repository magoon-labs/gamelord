import React, { useState } from "react";
import { cn } from "../../utils";
import { TVStatic } from "../TVStatic";
import { fillsScreen } from "./fitArt";

interface LaunchArtProps {
  className?: string;
  /** Cover art URL. Without one, the art is TV static with the title, like the game's card. */
  coverArt?: string;
  /** This element is the whole screen, so art of a very different shape is shown whole on it. */
  onScreen?: boolean;
  ref?: React.Ref<HTMLDivElement>;
  style?: React.CSSProperties;
  title: string;
}

/**
 * The picture that travels from the library card to the game window. Both windows
 * draw it with this component so the handover between them can't be seen.
 */
export const LaunchArt: React.FC<LaunchArtProps> = ({
  className,
  coverArt,
  onScreen = false,
  ref,
  style,
  title,
}) => {
  const [isWhole, setIsWhole] = useState(false);
  return (
    <div className={cn("overflow-hidden bg-black", className)} ref={ref} style={style}>
      {coverArt ? (
        <img
          alt=""
          className={cn("h-full w-full", isWhole ? "object-contain" : "object-cover")}
          // Paint the art together with what's around it, never a frame later.
          decoding="sync"
          onLoad={({ currentTarget: image }) => {
            const art = { height: image.naturalHeight, width: image.naturalWidth };
            const screen = { height: image.clientHeight, width: image.clientWidth };
            setIsWhole(onScreen && !fillsScreen(art, screen));
          }}
          src={coverArt}
        />
      ) : (
        <>
          <TVStatic active />
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-3 pb-3 pt-8">
            <span className="line-clamp-2 text-lg font-bold leading-tight text-white">{title}</span>
          </div>
        </>
      )}
    </div>
  );
};

/** Resolves once the art inside `element` is ready to paint. */
export async function whenArtDecoded(element: HTMLElement): Promise<void> {
  try {
    await element.querySelector("img")?.decode();
  } catch {
    // A broken image must not hold up the game.
  }
}

/** Resolves once the page has had a chance to paint its latest changes. */
export function whenPainted(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    // Hidden windows don't get animation frames.
    setTimeout(resolve, 100);
  });
}
