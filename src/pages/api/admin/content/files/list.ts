import type { APIRoute } from 'astro';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  createAdminJsonErrorResponse,
  createAdminJsonResponse
} from '../../../../../lib/admin-console/admin-api';
import {
  requireDevOnly
} from '../../../../../lib/admin-console/security/dev-only';
import { getMimeTypeFromFileName } from '../../../../../lib/admin-console/image-cloud-storage';
import {
  isAdminProjectRelativePathSafe,
  resolveAdminProjectPath
} from '../../../../../lib/admin-console/security/path-boundary';
import { getProjectRoot } from '../../../../../lib/project-root';

type FileItem = {
  path: string;
  value: string;
  owner: string;
  fileName: string;
  size: number;
  mimeType: string | null;
  referenceCount: number;
  referenced: boolean;
};

const readMarkdownSources = async (): Promise<string[]> => {
  const sources: string[] = [];
  const visit = async (directory: string) => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(fullPath);
      } else if (entry.name.toLowerCase().endsWith('.md')) {
        sources.push(await readFile(fullPath, 'utf8'));
      }
    }
  };
  await visit(path.join(getProjectRoot(), 'content'));
  return sources;
};

const countFileReferences = (
  sources: readonly string[],
  relativePath: string,
  value: string,
  fileName: string
): number =>
  sources.reduce((count, source) => {
    let total = count;
    for (const pattern of [relativePath, value, `./${relativePath}`, fileName]) {
      if (!pattern) continue;
      total += source.split(pattern).length - 1;
    }
    return total;
  }, 0);

const listFiles = async (directory: string, files: FileItem[] = []): Promise<FileItem[]> => {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return files;
  }

  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'images' || entry.name === 'assets') continue;
      await listFiles(fullPath, files);
      continue;
    }
    if (entry.name === 'index.md' || entry.name.toLowerCase().endsWith('.md')) continue;

    const relativePath = path.relative(getProjectRoot(), fullPath).replace(/\\/g, '/');
    if (!relativePath.startsWith('content/')) continue;
    const owner = relativePath.split('/').slice(0, 3).join('/');
    const fileStat = await stat(fullPath);
    const value = `./${relativePath.split('/').slice(3).join('/')}`;
    const referenceCount = countFileReferences(await readMarkdownSources(), relativePath, value, entry.name);
    files.push({
      path: relativePath,
      value,
      owner,
      fileName: entry.name,
      size: fileStat.size,
      mimeType: getMimeTypeFromFileName(fullPath),
      referenceCount,
      referenced: referenceCount > 0
    });
  }
  return files;
};

const handleGet: APIRoute = async ({ url }) => {
  const owner = (url.searchParams.get('owner') ?? '').trim().replace(/\/+$/, '');
  // 前缀只说明「以 content/ 开头」，`content/../../..` 仍能通过；
  // 真正拼路径前统一按项目根做 containment（审计 SEC-10），同时要求收敛回 content/ 内。
  const ownerPath = owner ? resolveAdminProjectPath(owner) : null;
  if (
    owner
    && (
      !owner.startsWith('content/')
      || !ownerPath?.ok
      || !ownerPath.relativePath.startsWith('content/')
    )
  ) {
    return createAdminJsonErrorResponse(400, ['owner 必须是项目根内 content/ 下的条目路径']);
  }

  const root = path.join(getProjectRoot(), 'content');
  const files = await listFiles(ownerPath?.ok ? ownerPath.absolutePath : root);
  const filtered = files.filter((file) =>
    (owner ? file.owner === owner : true)
    && isAdminProjectRelativePathSafe(file.path)
  );

  return createAdminJsonResponse({ ok: true, result: { owner, items: filtered } });
};

export const GET: APIRoute = requireDevOnly(handleGet);

