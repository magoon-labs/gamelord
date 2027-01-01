import { EventEmitter } from "node:events";

/**
 * Abstract base class for all emulator implementations.
 * Provides a unified interface for launching and controlling a game.
 */
export abstract class EmulatorCore extends EventEmitter {
  protected isRunning = false;
  protected romPath: string | null = null;

  constructor(
    public readonly name: string,
    public readonly emulatorPath: string,
  ) {
    super();
  }

  /**
   * Launch the emulator with the specified ROM
   */
  abstract launch(romPath: string, options?: EmulatorLaunchOptions): Promise<void>;

  /**
   * Save the current game state to a slot
   */
  abstract saveState(slot: number): Promise<void>;

  /**
   * Load a previously saved state from a slot
   */
  abstract loadState(slot: number): Promise<void>;

  /**
   * Take a screenshot of the current game
   */
  abstract screenshot(outputPath?: string): Promise<string>;

  /**
   * Pause the emulation
   */
  abstract pause(): Promise<void>;

  /**
   * Resume the emulation
   */
  abstract resume(): Promise<void>;

  /**
   * Reset the emulation
   */
  abstract reset(): Promise<void>;

  /**
   * Stop the emulator and clean up resources
   */
  abstract terminate(): Promise<void>;

  /**
   * Check if emulator is currently running
   */
  isActive(): boolean {
    return this.isRunning;
  }

  /**
   * Clean up resources after emulator exits
   */
  protected cleanup(): void {
    this.isRunning = false;
    this.emit("terminated");
  }
}

/**
 * Options for launching an emulator
 */
export interface EmulatorLaunchOptions {
  /** Path to the libretro core to use */
  corePath?: string;
}

/**
 * Emulator capabilities and metadata
 */
export interface EmulatorInfo {
  /** Features this emulator supports */
  features: EmulatorFeatures;

  /** Unique identifier for this emulator */
  id: string;

  /** Display name */
  name: string;

  /** Directory the emulator loads its cores from */
  path: string;

  /** Systems this emulator supports */
  supportedSystems: Array<string>;

  /** Emulator type (e.g. libretro-native) */
  type: string;
}

/**
 * Feature flags for emulator capabilities
 */
export interface EmulatorFeatures {
  cheats: boolean;
  fastForward: boolean;
  pauseResume: boolean;
  reset: boolean;
  rewind: boolean;
  saveStates: boolean;
  screenshots: boolean;
  shaders: boolean;
}
