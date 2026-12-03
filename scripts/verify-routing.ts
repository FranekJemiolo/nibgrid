import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface RoutingAuditFile {
  readonly path: string;
  readonly content: string;
}

export interface RoutingAuditViolation {
  readonly file: string;
  readonly line: number;
  readonly rule: 'direct-resolve-adapter' | 'direct-provider-config' | 'unrouted-model-fetch';
  readonly message: string;
}

export interface RoutingAuditReport {
  readonly ok: boolean;
  readonly scannedFiles: number;
  readonly violations: readonly RoutingAuditViolation[];
}

const DB_AND_SCHEMA_ALLOWLIST = new Set(['src/db/database.ts', 'src/domain/schemas.ts']);

const MODEL_ENDPOINT_PATTERN =
  /(generativelanguage|\/v1\/chat|\/v1\/images|\/v1\/models|\/interactions|:generateContent|11434|1234|8188)/i;

function normalizeRelPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

function getLineNumber(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (content.charCodeAt(i) === 10) line++;
  }
  return line;
}

function stripCommentsAndEmptyContext(line: string): string {
  return line.replace(/^\s*\/\/.*$/, '');
}

/**
 * Audits all `src/**` files outside `src/providers/` for bypassed routing invariants:
 * 1. Direct `resolveProviderAdapter(...)` calls outside `src/providers/`
 * 2. Direct `ProviderConfig` construction outside `src/providers/` (and DB/schema definitions)
 * 3. `fetch(...)` calls to model endpoints (or non-static assets) outside `src/providers/`
 */
export function evaluateRoutingAudit(files: readonly RoutingAuditFile[]): RoutingAuditReport {
  const violations: RoutingAuditViolation[] = [];

  for (const file of files) {
    const rel = normalizeRelPath(file.path);
    if (!rel.startsWith('src/') || rel.startsWith('src/providers/')) {
      continue;
    }
    if (!/\.(ts|tsx)$/.test(rel)) {
      continue;
    }

    const lines = file.content.split(/\r?\n/);

    // 1. Disallow resolveProviderAdapter(...) calls outside src/providers/
    const resolveCallRe = /\bresolveProviderAdapter\s*\(/g;
    let match: RegExpExecArray | null;
    while ((match = resolveCallRe.exec(file.content)) !== null) {
      const lineNo = getLineNumber(file.content, match.index);
      const rawLine = lines[lineNo - 1] ?? '';
      if (!stripCommentsAndEmptyContext(rawLine)) continue;
      violations.push({
        file: rel,
        line: lineNo,
        rule: 'direct-resolve-adapter',
        message:
          'Call getProviderForTask(...) instead of resolveProviderAdapter(...) outside src/providers/.',
      });
    }

    // 2. Disallow direct ProviderConfig construction outside src/providers/
    if (!DB_AND_SCHEMA_ALLOWLIST.has(rel)) {
      const directCfgRe =
        /\b(?:ProviderConfigSchema\.parse|createDefaultMockProviderConfig)\s*\(|:\s*ProviderConfig\s*=\s*\{|as\s+ProviderConfig\b/g;
      while ((match = directCfgRe.exec(file.content)) !== null) {
        const lineNo = getLineNumber(file.content, match.index);
        const rawLine = lines[lineNo - 1] ?? '';
        if (!stripCommentsAndEmptyContext(rawLine)) continue;
        violations.push({
          file: rel,
          line: lineNo,
          rule: 'direct-provider-config',
          message:
            'Resolve ProviderConfig through getProviderForTask(...) rather than constructing it directly outside src/providers/.',
        });
      }
    }

    // 3. Disallow unrouted fetch(...) against model endpoints (or outside static BASE_URL asset loads)
    const fetchCallRe = /\bfetch\s*\(/g;
    while ((match = fetchCallRe.exec(file.content)) !== null) {
      const lineNo = getLineNumber(file.content, match.index);
      const rawLine = lines[lineNo - 1] ?? '';
      if (!stripCommentsAndEmptyContext(rawLine)) continue;
      const windowSnippet = file.content.slice(
        match.index,
        Math.min(file.content.length, match.index + 280),
      );
      const hitsModelEndpoint = MODEL_ENDPOINT_PATTERN.test(windowSnippet);
      const isStaticAssetFetch =
        windowSnippet.includes('import.meta.env.BASE_URL') && !hitsModelEndpoint;
      if (!isStaticAssetFetch) {
        violations.push({
          file: rel,
          line: lineNo,
          rule: 'unrouted-model-fetch',
          message:
            'Direct fetch() against model/network endpoint outside src/providers/ must go through getProviderForTask().',
        });
      }
    }
  }

  return {
    ok: violations.length === 0,
    scannedFiles: files.length,
    violations,
  };
}

async function collectSrcFiles(rootDir: string, currentDir: string): Promise<RoutingAuditFile[]> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  const results: RoutingAuditFile[] = [];
  for (const entry of entries) {
    const abs = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      const nested = await collectSrcFiles(rootDir, abs);
      results.push(...nested);
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      const content = await readFile(abs, 'utf8');
      results.push({
        path: normalizeRelPath(relative(rootDir, abs)),
        content,
      });
    }
  }
  return results;
}

export async function runRoutingVerification(
  repoRoot = process.cwd(),
): Promise<RoutingAuditReport> {
  const root = resolve(repoRoot);
  const files = await collectSrcFiles(root, join(root, 'src'));
  return evaluateRoutingAudit(files);
}

const isCliEntry =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isCliEntry) {
  const report = await runRoutingVerification();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    process.exitCode = 1;
  }
}
