import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  ExternalPlaybookDraft,
  ExternalUpdatePlaybookDraftRequest,
  PlaybookTestCase,
} from "@pc/shared";

export interface LocalPlaybookManifest {
  code: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  testCases: PlaybookTestCase[];
}

export async function writePlaybookWorkspace(
  targetDir: string,
  draft: ExternalPlaybookDraft,
): Promise<{ dir: string; files: string[] }> {
  const resolvedDir = path.resolve(targetDir);
  await mkdir(resolvedDir, { recursive: true });

  const manifest: LocalPlaybookManifest = {
    code: draft.code,
    name: draft.name,
    description: draft.description,
    inputSchema: draft.inputSchema,
    outputSchema: draft.outputSchema,
    testCases: draft.testCases,
  };

  const manifestPath = path.join(resolvedDir, "playbook.json");
  const codePath = path.join(resolvedDir, "index.ts");
  const sopPath = path.join(resolvedDir, "SOP.md");

  await writeFile(
    manifestPath,
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  await writeFile(
    codePath,
    draft.sourceCode.endsWith("\n")
      ? draft.sourceCode
      : `${draft.sourceCode}\n`,
    "utf8",
  );
  await writeFile(
    sopPath,
    draft.sop.endsWith("\n") ? draft.sop : `${draft.sop}\n`,
    "utf8",
  );

  return {
    dir: resolvedDir,
    files: [manifestPath, codePath, sopPath],
  };
}

async function readOptionalUtf8(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

export async function readPlaybookWorkspace(targetDir: string): Promise<{
  dir: string;
  code: string;
  payload: ExternalUpdatePlaybookDraftRequest;
}> {
  const resolvedDir = path.resolve(targetDir);
  const manifestPath = path.join(resolvedDir, "playbook.json");
  const rawManifest = await readOptionalUtf8(manifestPath);
  if (rawManifest === undefined) {
    throw new Error(`未找到剧本清单文件：${manifestPath}`);
  }

  let parsed: Partial<LocalPlaybookManifest>;
  try {
    parsed = JSON.parse(rawManifest) as Partial<LocalPlaybookManifest>;
  } catch {
    throw new Error(`剧本清单 JSON 格式非法：${manifestPath}`);
  }

  const code = typeof parsed.code === "string" ? parsed.code.trim() : "";
  if (!code) {
    throw new Error(`剧本清单缺少有效的 code 字段：${manifestPath}`);
  }

  const sourceCode = await readOptionalUtf8(path.join(resolvedDir, "index.ts"));
  const sop = await readOptionalUtf8(path.join(resolvedDir, "SOP.md"));

  return {
    dir: resolvedDir,
    code,
    payload: {
      ...(typeof parsed.name === "string" ? { name: parsed.name } : {}),
      ...(typeof parsed.description === "string"
        ? { description: parsed.description }
        : {}),
      ...(sop !== undefined ? { sop } : {}),
      ...(sourceCode !== undefined ? { sourceCode } : {}),
      ...(parsed.inputSchema && typeof parsed.inputSchema === "object"
        ? { inputSchema: parsed.inputSchema }
        : {}),
      ...(parsed.outputSchema && typeof parsed.outputSchema === "object"
        ? { outputSchema: parsed.outputSchema }
        : {}),
      ...(Array.isArray(parsed.testCases)
        ? { testCases: parsed.testCases }
        : {}),
    },
  };
}
