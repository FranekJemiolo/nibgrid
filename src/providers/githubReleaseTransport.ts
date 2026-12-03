import { z } from 'zod';
import { GenreSchema } from '../domain/genre';
import { ProviderConfigSchema, type ProviderConfig } from '../domain/schemas';
import { redactSecrets } from './errors';

export const GITHUB_RELEASE_VAULT_ID = 'github-release-vault';

export const ReleaseDispatchInputSchema = z.object({
  owner: z.string().trim().min(1, 'GitHub repository owner is required'),
  repo: z.string().trim().min(1, 'GitHub repository name is required'),
  ref: z.string().trim().min(1).default('main'),
  workflowFile: z.string().trim().min(1).default('export-game.yml'),
  projectLabel: z.string().trim().min(1).max(80),
  template: GenreSchema.default('side-platformer'),
  releaseVersion: z.string().trim().min(1).max(40).default('0.1.0'),
  itchTarget: z.string().trim().max(120).default(''),
  itchDryRun: z.boolean().default(true),
  token: z.string().trim().min(1, 'GitHub Release PAT is required'),
});
export type ReleaseDispatchInput = z.input<typeof ReleaseDispatchInputSchema>;

export interface ReleaseDispatchResult {
  readonly ok: boolean;
  readonly statusCode: number;
  readonly workflowUrl: string;
  readonly dispatchedAt: string;
  readonly inputs: {
    readonly project_label: string;
    readonly template: string;
    readonly release_version: string;
    readonly itch_target: string;
    readonly itch_dry_run: string;
  };
}

/**
 * Redacts sensitive tokens (GitHub PATs, itch.io Butler API keys) from any release log string.
 */
export function sanitizeReleaseLog(text: string, secrets: readonly string[]): string {
  return redactSecrets(text, secrets);
}

/**
 * Builds a Vault `ProviderConfig` record dedicated to storing the user's GitHub Release PAT
 * inside local Dexie (`providerConfigs`) with M71 AES-256-GCM + PBKDF2 encryption support.
 */
export function createGitHubReleaseVaultProviderConfig(token: string): ProviderConfig {
  return ProviderConfigSchema.parse({
    id: GITHUB_RELEASE_VAULT_ID,
    kind: 'custom-http',
    displayName: 'GitHub Release Token (Vault)',
    modelId: 'github-actions-release',
    endpointUrl: 'https://api.github.com',
    apiKey: token.trim(),
    enabled: false,
    capabilities: {
      supportsInpaint: false,
      supportsMultiRef: false,
      supportsSeed: false,
      isLocal: false,
    },
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Dispatches `.github/workflows/export-game.yml` via the GitHub Actions REST API,
 * passing the GitHub PAT exclusively via the `Authorization: Bearer` header and redacting
 * the token from every thrown error or message.
 */
export async function dispatchGitHubReleaseWorkflow(
  rawInput: ReleaseDispatchInput,
): Promise<ReleaseDispatchResult> {
  const input = ReleaseDispatchInputSchema.parse(rawInput);
  const secrets = [input.token];
  const owner = encodeURIComponent(input.owner);
  const repo = encodeURIComponent(input.repo);
  const workflowFile = encodeURIComponent(input.workflowFile);
  const endpoint = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${workflowFile}/dispatches`;
  const workflowUrl = `https://github.com/${owner}/${repo}/actions/workflows/${workflowFile}`;

  const dispatchInputs = {
    project_label: input.projectLabel,
    template: input.template,
    release_version: input.releaseVersion,
    itch_target: input.itchTarget,
    itch_dry_run: String(input.itchDryRun),
  } as const;

  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${input.token}`,
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({
        ref: input.ref,
        inputs: dispatchInputs,
      }),
    });
  } catch (err) {
    throw new Error(
      sanitizeReleaseLog(
        err instanceof Error ? err.message : 'Network error dispatching GitHub release workflow.',
        secrets,
      ),
    );
  }

  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    throw new Error(
      sanitizeReleaseLog(
        `GitHub workflow dispatch failed (HTTP ${res.status}): ${bodyText || res.statusText}`,
        secrets,
      ),
    );
  }

  return {
    ok: true,
    statusCode: res.status,
    workflowUrl,
    dispatchedAt: new Date().toISOString(),
    inputs: dispatchInputs,
  };
}
