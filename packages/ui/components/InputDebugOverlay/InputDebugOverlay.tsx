import type React from "react";

/** A key that is down right now. */
export interface DebugKey {
  /** `KeyboardEvent.code`, e.g. "KeyX". */
  code: string;
  /** The game button it presses, or null if it isn't mapped. */
  gameButton: string | null;
}

export interface DebugController {
  /** Gamepad API slot. */
  index: number;
  name: string;
  /** "unsupported" controllers don't report the standard layout, so games ignore them. */
  mapping: "standard" | "remapped" | "unsupported";
  /** The player it controls, or null if games ignore it. */
  player: number | null;
  /** In Gamepad API order. */
  buttons: ReadonlyArray<{ gameButton: string | null; pressed: boolean; value: number }>;
  axes: ReadonlyArray<number>;
}

export interface InputDebugOverlayProps {
  system: string;
  /** Libretro core ID, e.g. "fceumm". */
  coreId: string | null;
  isPaused: boolean;
  speedMultiplier: number;
  keys: ReadonlyArray<DebugKey>;
  controllers: ReadonlyArray<DebugController>;
}

const MAPPING_LABELS: Record<DebugController["mapping"], string> = {
  remapped: "Standard layout, remapped",
  standard: "Standard layout",
  unsupported: "Unknown layout",
};

const AXIS_LABELS = ["LX", "LY", "RX", "RY"];

function Heading({ children }: { children: React.ReactNode }) {
  return <h2 className="text-white/50">{children}</h2>;
}

function Mapped({ from, to }: { from: string; to: string | null }) {
  return (
    <li className={to ? "text-green-400" : "text-white/50"}>
      {from} → {to ?? "not mapped"}
    </li>
  );
}

function Controller({ controller }: { controller: DebugController }) {
  const { axes, buttons, index, mapping, name, player } = controller;
  const pressed = buttons.flatMap((button, i) => (button.pressed ? [{ ...button, i }] : []));

  return (
    <section
      aria-label={`Controller ${index + 1}`}
      className="animate-overlay-fade-in border-t border-white/10 pt-2"
    >
      <h2 className="truncate text-white">{name}</h2>
      <p className={player === null ? "text-amber-400" : "text-white/50"}>
        {player === null ? "Not used" : `Player ${player}`} · {MAPPING_LABELS[mapping]}
      </p>
      <ol aria-label="Buttons" className="mt-1 grid grid-cols-6 gap-0.5">
        {buttons.map((button, i) => (
          <li
            // Buttons have no identity beyond their position.
            key={i}
            className={`flex justify-between rounded-sm px-1 ${
              button.pressed ? "bg-green-400 text-black" : "bg-white/10 text-white/50"
            }`}
          >
            <span>{i}</span>
            <span>{formatButtonValue(button.value)}</span>
          </li>
        ))}
      </ol>
      <ol aria-label="Axes" className="mt-1 grid grid-cols-2 gap-x-3">
        {axes.map((value, i) => (
          <li key={i} className="flex justify-between text-white/80">
            <span className="text-white/50">{AXIS_LABELS[i] ?? `Axis ${i}`}</span>
            <span>{value.toFixed(2)}</span>
          </li>
        ))}
      </ol>
      <ul aria-label="Pressed buttons" className="mt-1 flex min-h-4 flex-wrap gap-x-3">
        {pressed.map(({ gameButton, i }) => (
          <Mapped key={i} from={String(i)} to={gameButton} />
        ))}
      </ul>
    </section>
  );
}

/** "0", "1", or ".42" for a half-pressed trigger. */
function formatButtonValue(value: number): string {
  const text = value.toFixed(2);
  return value > 0 && value < 1 && text !== "1.00" ? text.slice(1) : String(Math.round(value));
}

/**
 * Live input state drawn over the game. It's read-only: clicks pass through to
 * the game window, and nothing in it can take focus.
 */
export const InputDebugOverlay: React.FC<InputDebugOverlayProps> = ({
  controllers,
  coreId,
  isPaused,
  keys,
  speedMultiplier,
  system,
}) => {
  const status = isPaused
    ? "Paused"
    : speedMultiplier > 1
      ? `Fast-forward ${speedMultiplier}x`
      : "Playing";

  return (
    <section
      aria-label="Input debug"
      className="animate-overlay-fade-in pointer-events-none flex w-72 flex-col gap-2 rounded bg-black/75 p-2 font-mono text-xs leading-4 tabular-nums select-none"
    >
      <div>
        <p className="text-white">{system}</p>
        <p className="text-white/50">
          {coreId ?? "Unknown core"} · {status}
        </p>
      </div>
      <div className="border-t border-white/10 pt-2">
        <Heading>Keyboard</Heading>
        <ul aria-label="Pressed keys" className="flex min-h-4 flex-wrap gap-x-3">
          {keys.map(({ code, gameButton }) => (
            <Mapped key={code} from={code} to={gameButton} />
          ))}
          {keys.length === 0 && <li className="text-white/50">No keys pressed</li>}
        </ul>
      </div>
      {controllers.map((controller) => (
        <Controller key={controller.index} controller={controller} />
      ))}
      {controllers.length === 0 && (
        <div className="border-t border-white/10 pt-2">
          <Heading>Controllers</Heading>
          <p className="text-white/50">None found. Press a button on one to connect it.</p>
        </div>
      )}
    </section>
  );
};
