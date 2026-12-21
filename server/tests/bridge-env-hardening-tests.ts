import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { formatEnvDiagnosticLine, loadAnchoredEnvFile, loadServerConfig } from '../src/app/config.ts';
import { constantTimeTokenEqual } from '../src/middleware/bridge-auth.ts';

const VALID_MUSE_TOKEN = 'muse-sole-bridge-token-2026-alpha-9876543210';
const DUPLICATE_MUSE_TOKEN_B = 'muse-duplicate-bridge-token-2026-beta-11223344';
const DEPRECATED_READ_TOKEN = 'legacy-noa-bridge-read-token-2026-do-not-use-999';
const CONTROL_WRITE_TOKEN = 'rami-control-write-token-2026-separate-xyz12345';
const WRONG_TOKEN = 'wrong-token-value-2026-00000000000000000000000';

function sha256Hex(v: string): string {
  return crypto.createHash('sha256').update(v, 'utf8').digest('hex');
}

function assertNoSecretLeak(text: string, secrets: string[]): void {
  for (const secret of secrets) {
    assert.ok(!text.includes(secret), 'Diagnostic output leaked full secret value');
    if (secret.length >= 10) {
      assert.ok(!text.includes(secret.slice(0, 10)), 'Diagnostic output leaked secret prefix');
      assert.ok(!text.includes(secret.slice(-10)), 'Diagnostic output leaked secret suffix');
    }
    assert.ok(!text.includes(sha256Hex(secret)), 'Diagnostic output leaked secret hash');
  }
}

export async function runBridgeEnvHardeningTests(): Promise<void> {
  const originalCwd = process.cwd();
  const repoRoot = originalCwd;
  const standaloneSrcPath = path.join(repoRoot, 'noa_server_v2_secure_bridge.mjs');

  const tempServerDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-bridge-server-dir-'));
  const otherCwdDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-bridge-other-cwd-'));
  const tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-bridge-env-data-'));

  const copiedStandalone = path.join(tempServerDir, 'noa_server_v2_secure_bridge.mjs');
  await fs.copyFile(standaloneSrcPath, copiedStandalone);

  const envPath = path.join(tempServerDir, '.env');
  let booted: Awaited<ReturnType<typeof bootstrapServer>> | null = null;

  try {
    // 1. Standalone subprocess: missing .env from a different cwd -> fail once with clear path, zero values.
    const missingEnvRun = spawnSync(process.execPath, [copiedStandalone], {
      cwd: otherCwdDir,
      encoding: 'utf8',
      env: { ...process.env, DISABLE_WHATSAPP_BOOT: 'true', MUSE_BRIDGE_TOKEN: '' },
    });
    assert.notEqual(missingEnvRun.status, 0, 'Standalone server must fail startup when anchored .env is missing');
    const missingOut = `${missingEnvRun.stdout}\n${missingEnvRun.stderr}`;
    assert.ok(missingOut.includes('FAIL ENV_DIAG'), 'Expected FAIL ENV_DIAG line for missing .env');
    assert.ok(missingOut.includes('env_file_missing'), 'Expected env_file_missing reason');
    assert.ok(missingOut.includes(envPath), 'Expected searched anchored .env path in failure output');

    // 2. Standalone subprocess: duplicate MUSE_BRIDGE_TOKEN -> fail startup, zero value/prefix/hash leaked.
    const dupEnvContent = [
      `MUSE_BRIDGE_TOKEN="${VALID_MUSE_TOKEN}"`,
      `MUSE_BRIDGE_TOKEN='${DUPLICATE_MUSE_TOKEN_B}'`,
      `NOA_CONTROL_WRITE_TOKEN="${CONTROL_WRITE_TOKEN}"`,
    ].join('\n');
    await fs.writeFile(envPath, dupEnvContent, 'utf8');

    const dupRun = spawnSync(process.execPath, [copiedStandalone], {
      cwd: otherCwdDir,
      encoding: 'utf8',
      env: { ...process.env, DISABLE_WHATSAPP_BOOT: 'true' },
    });
    assert.notEqual(dupRun.status, 0, 'Standalone server must fail startup on duplicate MUSE_BRIDGE_TOKEN');
    const dupOut = `${dupRun.stdout}\n${dupRun.stderr}`;
    assert.ok(dupOut.includes('FAIL ENV_DIAG'), 'Expected FAIL ENV_DIAG line for duplicate key');
    assert.ok(dupOut.includes('duplicate_env_key'), 'Expected duplicate_env_key reason');
    assert.ok(dupOut.includes('"duplicates":["MUSE_BRIDGE_TOKEN"]'), 'Expected duplicate key name reported');
    assertNoSecretLeak(dupOut, [VALID_MUSE_TOKEN, DUPLICATE_MUSE_TOKEN_B, CONTROL_WRITE_TOKEN]);

    // 3. Standalone subprocess: short MUSE_BRIDGE_TOKEN (< 32 chars) -> fail startup cleanly, zero leak.
    const shortToken = 'short-muse-token-123';
    await fs.writeFile(envPath, `MUSE_BRIDGE_TOKEN="${shortToken}"\n`, 'utf8');
    const shortRun = spawnSync(process.execPath, [copiedStandalone], {
      cwd: otherCwdDir,
      encoding: 'utf8',
      env: { ...process.env, DISABLE_WHATSAPP_BOOT: 'true' },
    });
    assert.notEqual(shortRun.status, 0, 'Standalone server must fail startup when MUSE_BRIDGE_TOKEN < 32 chars');
    const shortOut = `${shortRun.stdout}\n${shortRun.stderr}`;
    assert.ok(shortOut.includes('muse_bridge_token_too_short'));
    assertNoSecretLeak(shortOut, [shortToken]);

    // 4. Modular anchored loader: BOM + quotes + whitespace + deprecated NOA_BRIDGE_READ_TOKEN ignored + different cwd.
    const validEnvContent = `\uFEFF\n# Anchored bridge test env\nMUSE_BRIDGE_TOKEN = "  ${VALID_MUSE_TOKEN}  "\r\nNOA_CONTROL_WRITE_TOKEN = '${CONTROL_WRITE_TOKEN}'\r\nNOA_BRIDGE_READ_TOKEN = "${DEPRECATED_READ_TOKEN}"\r\n`;
    await fs.writeFile(envPath, validEnvContent, 'utf8');

    // Also confirm duplicate fails in modular loader without leaking values.
    const dupModEnvPath = path.join(tempServerDir, '.env.dup');
    await fs.writeFile(dupModEnvPath, dupEnvContent, 'utf8');
    const dupModDiag = loadAnchoredEnvFile(dupModEnvPath, {});
    assert.equal(dupModDiag.ok, false);
    assert.equal(dupModDiag.reason, 'duplicate_env_key');
    assert.deepEqual(dupModDiag.duplicates, ['MUSE_BRIDGE_TOKEN']);
    assertNoSecretLeak(formatEnvDiagnosticLine(dupModDiag), [VALID_MUSE_TOKEN, DUPLICATE_MUSE_TOKEN_B, CONTROL_WRITE_TOKEN]);

    // Load valid anchored .env while cwd is completely different.
    process.chdir(otherCwdDir);
    const isolatedEnv: NodeJS.ProcessEnv = { NODE_ENV: 'test' };
    const okDiag = loadAnchoredEnvFile(envPath, isolatedEnv);
    assert.equal(okDiag.ok, true, 'Anchored .env should load cleanly from a different cwd');
    assert.equal(okDiag.envPath, envPath);
    assert.equal(isolatedEnv.MUSE_BRIDGE_TOKEN, VALID_MUSE_TOKEN, 'BOM/whitespace/quotes must be stripped consistently');
    assert.equal(isolatedEnv.NOA_CONTROL_WRITE_TOKEN, CONTROL_WRITE_TOKEN);
    assert.equal(isolatedEnv.NOA_BRIDGE_READ_TOKEN, undefined, 'Deprecated NOA_BRIDGE_READ_TOKEN must NOT be loaded');
    assert.deepEqual(okDiag.deprecatedVarsFound, ['NOA_BRIDGE_READ_TOKEN']);
    assert.equal(okDiag.counts.MUSE_BRIDGE_TOKEN, 1);
    assert.equal(okDiag.lengths.MUSE_BRIDGE_TOKEN, VALID_MUSE_TOKEN.length);
    const okDiagLine = formatEnvDiagnosticLine(okDiag);
    assert.equal(okDiagLine.includes('\n'), false, 'ENV_DIAG must be a single line');
    assertNoSecretLeak(okDiagLine, [VALID_MUSE_TOKEN, CONTROL_WRITE_TOKEN, DEPRECATED_READ_TOKEN]);

    // Constant-time equality handles mismatched lengths and matches normalized valid tokens.
    assert.equal(constantTimeTokenEqual(VALID_MUSE_TOKEN, VALID_MUSE_TOKEN), true);
    assert.equal(constantTimeTokenEqual(`\uFEFF  ${VALID_MUSE_TOKEN} `, VALID_MUSE_TOKEN), true);
    assert.equal(constantTimeTokenEqual(VALID_MUSE_TOKEN, 'short'), false);
    assert.equal(constantTimeTokenEqual(VALID_MUSE_TOKEN, WRONG_TOKEN), false);

    // 5. Boot modular server from otherCwdDir using strictly values loaded from anchored .env.
    const prevMuseEnv = process.env.MUSE_BRIDGE_TOKEN;
    const prevCtrlEnv = process.env.NOA_CONTROL_WRITE_TOKEN;
    const prevLegacyEnv = process.env.NOA_BRIDGE_READ_TOKEN;
    try {
      process.env.MUSE_BRIDGE_TOKEN = isolatedEnv.MUSE_BRIDGE_TOKEN;
      process.env.NOA_CONTROL_WRITE_TOKEN = isolatedEnv.NOA_CONTROL_WRITE_TOKEN;
      process.env.NOA_BRIDGE_READ_TOKEN = DEPRECATED_READ_TOKEN; // must still be ignored by loadServerConfig!

      const cfg = loadServerConfig({
        port: 0,
        host: '127.0.0.1',
        dataDir: tempDataDir,
        rateLimitMaxRequests: 200,
      });
      assert.equal(cfg.bridgeReadOnlyToken, VALID_MUSE_TOKEN);

      booted = await bootstrapServer(cfg);
      const server = await booted.start();
      const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

      const bridgeRoutes = [
        '/bridge/v1/health',
        '/bridge/v1/inquiries',
        '/bridge/v1/exceptions',
        '/bridge/v1/order-monitors',
      ];

      const expectedConfigVersion = booted.engine.dynamicConfig.getState().version;

      for (const route of bridgeRoutes) {
        // Valid MUSE_BRIDGE_TOKEN -> 200
        const okRes = await fetch(`${baseUrl}${route}`, {
          headers: { Authorization: `Bearer ${VALID_MUSE_TOKEN}` },
        });
        assert.equal(okRes.status, 200, `Expected 200 on ${route} with valid MUSE_BRIDGE_TOKEN`);
        if (route === '/bridge/v1/health') {
          const healthBody = (await okRes.json()) as { configVersion: number; readOnly: boolean; personalDataFiltered: boolean };
          assert.equal(healthBody.readOnly, true);
          assert.equal(healthBody.personalDataFiltered, true);
          assert.equal(
            healthBody.configVersion,
            expectedConfigVersion,
            'health.configVersion must match live config version dynamically',
          );
          console.log(`BRIDGE_HEALTH_CONFIG_VERSION=${healthBody.configVersion}`);
        }

        // Wrong token -> 401
        const wrongRes = await fetch(`${baseUrl}${route}`, {
          headers: { Authorization: `Bearer ${WRONG_TOKEN}` },
        });
        assert.equal(wrongRes.status, 401, `Expected 401 on ${route} with wrong token`);

        // Deprecated NOA_BRIDGE_READ_TOKEN -> 401
        const legacyRes = await fetch(`${baseUrl}${route}`, {
          headers: { Authorization: `Bearer ${DEPRECATED_READ_TOKEN}` },
        });
        assert.equal(legacyRes.status, 401, `Expected 401 on ${route} with deprecated NOA_BRIDGE_READ_TOKEN`);

        // Control write token -> 403 or 401 (no access)
        const ctrlRes = await fetch(`${baseUrl}${route}`, {
          headers: { Authorization: `Bearer ${CONTROL_WRITE_TOKEN}` },
        });
        assert.ok(
          ctrlRes.status === 403 || ctrlRes.status === 401,
          `Expected 403/401 on ${route} with control write token, got ${ctrlRes.status}`,
        );
      }
    } finally {
      if (prevMuseEnv === undefined) delete process.env.MUSE_BRIDGE_TOKEN;
      else process.env.MUSE_BRIDGE_TOKEN = prevMuseEnv;
      if (prevCtrlEnv === undefined) delete process.env.NOA_CONTROL_WRITE_TOKEN;
      else process.env.NOA_CONTROL_WRITE_TOKEN = prevCtrlEnv;
      if (prevLegacyEnv === undefined) delete process.env.NOA_BRIDGE_READ_TOKEN;
      else process.env.NOA_BRIDGE_READ_TOKEN = prevLegacyEnv;
    }

    console.log('BRIDGE_ENV_HARDENING_TESTS_PASSED');
  } finally {
    process.chdir(originalCwd);
    if (booted) await booted.stop();
    await fs.rm(tempServerDir, { recursive: true, force: true });
    await fs.rm(otherCwdDir, { recursive: true, force: true });
    await fs.rm(tempDataDir, { recursive: true, force: true });
  }
}
