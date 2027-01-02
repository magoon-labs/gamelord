import type { EmulationWorkerClient } from "../emulator/EmulationWorkerClient";

/** Keeps one running game's cheats in step with the cheats switched on for it. */
export class CheatSession {
  /** Settles when the last update is done, so updates never overlap. */
  private lastUpdate: Promise<unknown> = Promise.resolve();

  /**
   * @param getEnabledCodes - The codes that should be on now. Read at the start
   *   of each update, so an update that had to wait still applies the latest.
   */
  constructor(
    readonly gameId: string,
    readonly workerClient: Pick<EmulationWorkerClient, "cheatReset" | "cheatSet">,
    private readonly getEnabledCodes: () => ReadonlyArray<string>,
  ) {}

  /**
   * Clear the core's cheats and apply the enabled ones in slots 0, 1, 2…
   *
   * Switching off one slot isn't enough: most cores ignore the request (fceumm,
   * snes9x) or even switch the cheat on (mgba, nestopia). Every supported core
   * that accepts cheats clears them all on reset. Some also need slots without
   * gaps (pcsx_rearmed).
   */
  update(): Promise<void> {
    const update = this.lastUpdate.then(async () => {
      await this.workerClient.cheatReset();
      for (const [slot, code] of this.getEnabledCodes().entries()) {
        await this.workerClient.cheatSet(slot, true, code);
      }
    });
    this.lastUpdate = update.catch(() => {});
    return update;
  }
}
