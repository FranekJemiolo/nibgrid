import { redactSecrets } from './errors';

export interface GitHubContentsParams {
  readonly owner: string;
  readonly repo: string;
  readonly branch: string;
  readonly path: string;
  readonly token: string;
}

export interface GitHubUploadBackupParams extends GitHubContentsParams {
  readonly bytes: Uint8Array;
  readonly commitMessage: string;
}

export interface GitHubUploadBackupResult {
  readonly htmlUrl: string;
  readonly commitSha: string;
  readonly path: string;
  readonly sha256: string;
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, '');
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(cleaned, 'base64'));
  }
  const binary = atob(cleaned);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function buildGitHubContentsUrl(params: {
  readonly owner: string;
  readonly repo: string;
  readonly path: string;
  readonly branch?: string;
}): string {
  const owner = encodeURIComponent(params.owner.trim());
  const repo = encodeURIComponent(params.repo.trim());
  const cleanPath = params.path
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const base = `https://api.github.com/repos/${owner}/${repo}/contents/${cleanPath}`;
  return params.branch ? `${base}?ref=${encodeURIComponent(params.branch.trim())}` : base;
}

function buildAuthHeaders(token: string, hasBody = false): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  };
  if (token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  if (hasBody) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

/**
 * Uploads a `.nibgrid.zip` project backup into a user-owned GitHub repository via the GitHub
 * Contents API (`PUT /repos/:owner/:repo/contents/:path`), transmitting the personal access
 * token strictly in the `Authorization: Bearer` header and redacting secrets from all errors.
 */
export async function uploadGitHubBackupBlob(
  params: GitHubUploadBackupParams,
): Promise<GitHubUploadBackupResult> {
  if (!params.owner.trim() || !params.repo.trim() || !params.path.trim()) {
    throw new Error('GitHub owner, repository, and backup file path are required.');
  }
  if (!params.token.trim()) {
    throw new Error('GitHub Personal Access Token is required to upload a repository backup.');
  }

  const getUrl = buildGitHubContentsUrl({
    owner: params.owner,
    repo: params.repo,
    path: params.path,
    branch: params.branch,
  });

  let existingSha: string | undefined;
  try {
    const headRes = await fetch(getUrl, {
      method: 'GET',
      headers: buildAuthHeaders(params.token),
    });
    if (headRes.ok) {
      const json = (await headRes.json()) as { sha?: string };
      if (typeof json.sha === 'string' && json.sha.length > 0) {
        existingSha = json.sha;
      }
    } else if (headRes.status !== 404) {
      const errText = await headRes.text().catch(() => '');
      throw new Error(
        `GitHub backup lookup failed (HTTP ${headRes.status}): ${redactSecrets(errText, [params.token])}`,
      );
    }
  } catch (err) {
    throw new Error(
      redactSecrets(err instanceof Error ? err.message : String(err), [params.token]),
    );
  }

  const putUrl = buildGitHubContentsUrl({
    owner: params.owner,
    repo: params.repo,
    path: params.path,
  });

  const payload: Record<string, unknown> = {
    message: params.commitMessage,
    content: uint8ToBase64(params.bytes),
    branch: params.branch.trim() || 'main',
  };
  if (existingSha) {
    payload.sha = existingSha;
  }

  let res: Response;
  try {
    res = await fetch(putUrl, {
      method: 'PUT',
      headers: buildAuthHeaders(params.token, true),
      body: JSON.stringify(payload),
    });
  } catch (err) {
    throw new Error(
      redactSecrets(err instanceof Error ? err.message : 'GitHub backup network upload failed.', [
        params.token,
      ]),
    );
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(
      redactSecrets(`GitHub backup upload rejected (HTTP ${res.status}): ${text}`, [params.token]),
    );
  }

  const json = (await res.json()) as {
    content?: { html_url?: string; sha?: string; path?: string };
    commit?: { sha?: string };
  };

  return {
    htmlUrl: json.content?.html_url ?? '',
    commitSha: json.commit?.sha ?? json.content?.sha ?? '',
    path: json.content?.path ?? params.path,
    sha256: json.content?.sha ?? '',
  };
}

/**
 * Downloads a `.nibgrid.zip` project backup from a GitHub repository via Contents API.
 */
export async function downloadGitHubBackupBlob(params: {
  readonly owner: string;
  readonly repo: string;
  readonly branch: string;
  readonly path: string;
  readonly token?: string;
}): Promise<Uint8Array> {
  if (!params.owner.trim() || !params.repo.trim() || !params.path.trim()) {
    throw new Error('GitHub owner, repository, and backup file path are required.');
  }

  const secretList = params.token ? [params.token] : [];
  const url = buildGitHubContentsUrl({
    owner: params.owner,
    repo: params.repo,
    path: params.path,
    branch: params.branch,
  });

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: buildAuthHeaders(params.token ?? ''),
    });
  } catch (err) {
    throw new Error(
      redactSecrets(
        err instanceof Error ? err.message : 'Failed downloading GitHub backup.',
        secretList,
      ),
    );
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(
      redactSecrets(`GitHub backup download failed (HTTP ${res.status}): ${text}`, secretList),
    );
  }

  const json = (await res.json()) as { content?: string; encoding?: string };
  if (typeof json.content !== 'string' || !json.content.trim()) {
    throw new Error('GitHub response did not contain base64 backup content.');
  }
  return base64ToUint8(json.content);
}
