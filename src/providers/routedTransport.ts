import type { ProviderKind } from '../domain/schemas';
import { classifyProviderError } from './errors';

export interface RoutedJsonPostOptions {
  readonly url: string;
  readonly payload: Record<string, unknown>;
  readonly apiKey: string;
  readonly providerId: string;
  readonly providerKind: ProviderKind;
  readonly signal?: AbortSignal;
}

/**
 * Shared routed JSON POST transport inside `src/providers/` ensuring all model-endpoint
 * network requests carry proper header auth and secret-redacted error classification.
 */
export async function postRoutedModelJson(
  opts: RoutedJsonPostOptions,
): Promise<{ readonly json: Record<string, unknown>; readonly latencyMs: number }> {
  const secrets = opts.apiKey.trim() ? [opts.apiKey.trim()] : [];
  const start = performance.now();
  let response: Response;
  try {
    response = await fetch(opts.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(opts.apiKey.trim() ? { 'x-goog-api-key': opts.apiKey.trim() } : {}),
      },
      body: JSON.stringify(opts.payload),
      signal: opts.signal,
    });
  } catch (err) {
    throw classifyProviderError(err, {
      providerId: opts.providerId,
      providerKind: opts.providerKind,
      endpointUrl: opts.url,
      secrets,
    });
  }

  if (!response.ok) {
    const responseText = await response.text().catch(() => '');
    throw classifyProviderError(
      { status: response.status, responseText },
      {
        providerId: opts.providerId,
        providerKind: opts.providerKind,
        endpointUrl: opts.url,
        secrets,
      },
    );
  }

  const json = (await response.json()) as Record<string, unknown>;
  return {
    json,
    latencyMs: Math.max(0, Math.round(performance.now() - start)),
  };
}
