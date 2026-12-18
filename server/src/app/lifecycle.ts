export type ShutdownHook = () => Promise<void> | void;

export class LifecycleManager {
  private hooks: Array<{ name: string; fn: ShutdownHook }> = [];
  private shuttingDown = false;
  private signalHandlersInstalled = false;

  register(name: string, fn: ShutdownHook): void {
    this.hooks.push({ name, fn });
  }

  isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  async shutdown(reason = 'manual'): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;

    const reversed = [...this.hooks].reverse();
    for (const hook of reversed) {
      try {
        await hook.fn();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[Lifecycle] shutdown hook "${hook.name}" failed (${reason}): ${msg}`);
      }
    }
  }

  installSignalHandlers(onComplete?: (exitCode: number) => void): void {
    if (this.signalHandlersInstalled) return;
    this.signalHandlersInstalled = true;

    const handle = (signal: NodeJS.Signals) => {
      void this.shutdown(signal).finally(() => {
        if (onComplete) onComplete(0);
      });
    };

    process.once('SIGINT', handle);
    process.once('SIGTERM', handle);
  }
}
