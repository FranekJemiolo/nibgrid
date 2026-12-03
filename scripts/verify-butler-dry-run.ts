import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import {
  buildButlerPushCommand,
  parseItchTarget,
  type ReleasePlatformSpec,
} from '../src/export/releasePipeline.ts';
import { sanitizeReleaseLog } from '../src/providers/githubReleaseTransport.ts';

function jsonResponse(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

async function startLoopbackWharfMock(targetGame: string, channel: string) {
  const requests: string[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const rawUrl = req.url ?? '/';
    const urlPath = rawUrl.split('?')[0] ?? '/';
    requests.push(`${req.method ?? 'GET'} ${urlPath}`);

    if (urlPath.includes('/wharf/status')) {
      jsonResponse(res, 200, {
        success: true,
        channel: {
          name: channel,
          game: {
            id: 1,
            title: targetGame,
            url: 'http://127.0.0.1',
          },
        },
      });
      return;
    }
    if (urlPath.includes('/wharf/builds') && urlPath.includes('/files')) {
      jsonResponse(res, 200, {
        success: true,
        file: {
          id: 3001,
          state: 'uploaded',
          type: 'archive',
          sub_type: 'default',
        },
      });
      return;
    }
    if (urlPath.includes('/wharf/builds')) {
      jsonResponse(res, 200, {
        success: true,
        build: {
          id: 1001,
          upload_id: 2001,
          state: 'started',
          version: 1,
          user_version: '0.1.0',
          files: [],
        },
      });
      return;
    }
    if (urlPath.includes('/wharf/channels/')) {
      jsonResponse(res, 200, {
        success: true,
        channel: {
          name: channel,
          game: { id: 1, title: targetGame, url: 'http://127.0.0.1' },
        },
      });
      return;
    }
    if (urlPath.endsWith('/me')) {
      jsonResponse(res, 200, {
        user: { id: 1, username: 'nibgrid-ci', display_name: 'Nibgrid CI' },
      });
      return;
    }
    jsonResponse(res, 200, { success: true });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed binding loopback Wharf mock port.');
  }
  return {
    port: addr.port,
    requests,
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}

async function main() {
  const butlerBinArg = process.argv[2]?.trim();
  const buildDirArg = process.argv[3]?.trim();
  const itchTargetArg = process.argv[4]?.trim() || 'nibgrid-ci/crimson-whisker';
  const channelArg = (process.argv[5]?.trim() || 'html5') as ReleasePlatformSpec['itchChannel'];

  if (!butlerBinArg || !buildDirArg) {
    console.error(
      'Usage: node --experimental-strip-types scripts/verify-butler-dry-run.ts <butlerBin> <buildDir> [itchTarget] [channel]',
    );
    process.exit(1);
  }

  const butlerBin = resolve(butlerBinArg);
  const buildDir = resolve(buildDirArg);
  if (!existsSync(butlerBin)) {
    throw new Error(`Missing butler binary at ${butlerBin}`);
  }
  if (!existsSync(buildDir) || !statSync(buildDir).isDirectory()) {
    throw new Error(`Missing build directory at ${buildDir}`);
  }

  const parsedTarget = parseItchTarget(itchTargetArg);
  const useRealItch =
    process.env.USE_REAL_ITCH === 'true' && Boolean(process.env.BUTLER_API_KEY?.trim());
  const effectiveKey = process.env.BUTLER_API_KEY?.trim() || 'nibgrid_ephemeral_butler_dry_run_key';

  let mockServer: Awaited<ReturnType<typeof startLoopbackWharfMock>> | null = null;
  try {
    let addressUrl: string | undefined;
    if (!useRealItch) {
      mockServer = await startLoopbackWharfMock(parsedTarget.game, channelArg);
      addressUrl = `http://127.0.0.1:${mockServer.port}`;
    }

    const cmd = buildButlerPushCommand({
      butlerBin,
      buildDir,
      itchTarget: itchTargetArg,
      channel: channelArg,
      dryRun: true,
      ...(addressUrl ? { address: addressUrl } : {}),
    });

    const [bin, ...args] = cmd;
    console.log(`[butler-dry-run] Running: ${sanitizeReleaseLog(cmd.join(' '), [effectiveKey])}`);
    const res = spawnSync(bin!, args, {
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        ...process.env,
        BUTLER_API_KEY: effectiveKey,
      },
    });

    const stdoutClean = sanitizeReleaseLog(res.stdout ?? '', [effectiveKey]);
    const stderrClean = sanitizeReleaseLog(res.stderr ?? '', [effectiveKey]);
    if (stdoutClean.trim()) console.log(stdoutClean.trim());
    if (stderrClean.trim()) console.error(stderrClean.trim());

    if (res.status !== 0) {
      throw new Error(`butler push --dry-run exited with status ${String(res.status)}`);
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: useRealItch ? 'live-itch' : 'loopback-wharf-mock',
          target: `${parsedTarget.user}/${parsedTarget.game}:${channelArg}`,
          mockRequests: mockServer?.requests ?? [],
        },
        null,
        2,
      ),
    );
  } finally {
    if (mockServer) {
      await mockServer.close();
    }
  }
}

void main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
