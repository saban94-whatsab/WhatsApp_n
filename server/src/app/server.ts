import { bootstrapServer } from './bootstrap.ts';
import { loadServerConfig } from './config.ts';

async function main(): Promise<void> {
  const config = loadServerConfig();
  const booted = await bootstrapServer(config);
  const httpServer = await booted.start();

  booted.lifecycle.installSignalHandlers((code) => {
    process.exit(code);
  });

  const addr = httpServer.address();
  const boundPort = typeof addr === 'object' && addr ? addr.port : config.port;
  console.log(
    `[NOA AI Server v3.0.0] Listening on http://${config.host}:${boundPort} (brain=${booted.engine.providerRouter.getActiveProviderName()})`,
  );
}

main().catch((err) => {
  console.error('[NOA AI Server] Failed to start:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
