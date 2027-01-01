import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  ExternalPlaybookDraft,
  ExternalUpdatePlaybookDraftRequest,
  PlaybookDependencies,
  PlaybookDiagram,
  PlaybookTestCase,
} from "@pc/shared";

export interface LocalPlaybookManifest {
  code: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  dependencies?: PlaybookDependencies;
  diagram?: PlaybookDiagram | null;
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
    inputSchema: draft.design.inputSchema,
    outputSchema: draft.design.outputSchema,
    dependencies: draft.design.dependencies,
    ...(draft.design.diagram !== undefined
      ? { diagram: draft.design.diagram }
      : {}),
    testCases: draft.test.cases,
  };

  const manifestPath = path.join(resolvedDir, "playbook.json");
  const codePath = path.join(resolvedDir, "index.ts");
  const requirementsPath = path.join(resolvedDir, "REQUIREMENTS.md");

  await writeFile(
    manifestPath,
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  await writeFile(
    codePath,
    draft.develop.code.endsWith("\n")
      ? draft.develop.code
      : `${draft.develop.code}\n`,
    "utf8",
  );
  await writeFile(
    requirementsPath,
    draft.requirements.endsWith("\n")
      ? draft.requirements
      : `${draft.requirements}\n`,
    "utf8",
  );

  return {
    dir: resolvedDir,
    files: [manifestPath, codePath, requirementsPath],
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

  const developCode = await readOptionalUtf8(
    path.join(resolvedDir, "index.ts"),
  );
  const requirements = await readOptionalUtf8(
    path.join(resolvedDir, "REQUIREMENTS.md"),
  );

  const hasDesign =
    (parsed.inputSchema && typeof parsed.inputSchema === "object") ||
    (parsed.outputSchema && typeof parsed.outputSchema === "object") ||
    (parsed.dependencies && typeof parsed.dependencies === "object") ||
    parsed.diagram !== undefined;

  return {
    dir: resolvedDir,
    code,
    payload: {
      ...(typeof parsed.name === "string" ? { name: parsed.name } : {}),
      ...(typeof parsed.description === "string"
        ? { description: parsed.description }
        : {}),
      ...(requirements !== undefined ? { requirements } : {}),
      ...(hasDesign
        ? {
            design: {
              ...(parsed.inputSchema && typeof parsed.inputSchema === "object"
                ? { inputSchema: parsed.inputSchema }
                : {}),
              ...(parsed.outputSchema && typeof parsed.outputSchema === "object"
                ? { outputSchema: parsed.outputSchema }
                : {}),
              ...(parsed.dependencies && typeof parsed.dependencies === "object"
                ? { dependencies: parsed.dependencies }
                : {}),
              ...(parsed.diagram !== undefined
                ? { diagram: parsed.diagram }
                : {}),
            },
          }
        : {}),
      ...(developCode !== undefined ? { develop: { code: developCode } } : {}),
      ...(Array.isArray(parsed.testCases)
        ? { testCases: parsed.testCases }
        : {}),
    },
  };
}
