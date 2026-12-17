import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  ANTIGRAVITY_MISSING_USAGE_MESSAGE,
  buildAntigravityCard,
  errorCard,
  hasAntigravityUsage,
  notConfiguredCard,
  parseAntigravityUsage,
  unavailableCard,
  withUpdatedAt,
  type DiagnosticField,
  type ProviderCard,
} from "@ai-usage-tracker/shared";

export const ANTIGRAVITY_NOT_INSTALLED_MESSAGE =
  "未检测到本机 agy CLI，请先安装并登录 Antigravity。";
export const ANTIGRAVITY_NOT_LOGGED_IN_MESSAGE =
  "Antigravity CLI 未登录，请先在终端运行 agy 完成登录。";
export const ANTIGRAVITY_TIMEOUT_MESSAGE =
  "读取本机 Antigravity 用量超时，请稍后重试。";
export const ANTIGRAVITY_CLI_ERROR_MESSAGE =
  "无法通过本机 agy CLI 读取 Antigravity 用量，请确认已安装并登录。";

const CLI_TIMEOUT_MS = 15_000;
const CLI_MAX_BUFFER_BYTES = 2 * 1024 * 1024;
const AUTH_ERROR_PATTERN =
  /(not\s+logged\s+in|unauthenticated|unauthorized|sign\s+in|please\s+login|login\s+required|authenticate)/i;

export interface CliExecError extends Error {
  code?: string | number;
  killed?: boolean;
  stderr?: string;
}

export type CliRunner = (
  command: string,
  args: string[],
) => Promise<{ stdout: string; stderr: string }>;

export interface CollectAntigravityLocalOptions {
  now?: Date;
  runner?: CliRunner;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

export function defaultCliRunner(
  command: string,
  args: string[],
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        timeout: CLI_TIMEOUT_MS,
        maxBuffer: CLI_MAX_BUFFER_BYTES,
        windowsHide: true,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (error) {
          const enriched = error as CliExecError;
          enriched.stderr = typeof stderr === "string" ? stderr : "";
          reject(enriched);
          return;
        }
        resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
      },
    );
  });
}

export function candidateAgyCommands(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = homedir(),
): string[] {
  const candidates: string[] = [];
  const custom = env.AI_USAGE_TRACKER_AGY_BIN?.trim();
  if (custom) {
    candidates.push(custom);
  }
  candidates.push("agy");
  if (platform === "win32") {
    if (env.LOCALAPPDATA?.trim()) {
      candidates.push(join(env.LOCALAPPDATA.trim(), "agy", "bin", "agy.exe"));
    }
  } else {
    candidates.push(join(homeDir, ".local", "bin", "agy"));
    candidates.push("/opt/homebrew/bin/agy");
    candidates.push("/usr/local/bin/agy");
  }
  return [...new Set(candidates)];
}

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as CliExecError).code === "ENOENT"
  );
}

function isTimeoutError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const err = error as CliExecError;
  return err.killed === true || err.code === "ETIMEDOUT";
}

function isAuthError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const err = error as CliExecError;
  const text = `${err.message || ""}\n${err.stderr || ""}`;
  return AUTH_ERROR_PATTERN.test(text);
}

function errorDiagnostics(error: unknown): DiagnosticField[] {
  if (typeof error !== "object" || error === null) {
    return [{ path: "cli.error", value: "unknown" }];
  }
  const err = error as CliExecError;
  const code = err.code !== undefined ? String(err.code) : "error";
  return [{ path: "cli.code", value: code }];
}

async function runAgyUsage(
  runner: CliRunner,
  commands: string[],
): Promise<{ stdout: string; stderr: string } | { notFound: true }> {
  for (const command of commands) {
    try {
      return await runner(command, ["usage", "--json"]);
    } catch (error) {
      if (isNotFoundError(error)) {
        continue;
      }
      throw error;
    }
  }
  return { notFound: true };
}

function parseUsageJson(stdout: string): unknown | null {
  const trimmed = stdout.trim();
  if (!trimmed) {
    return null;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

export async function collectAntigravityLocal(
  options: CollectAntigravityLocalOptions = {},
): Promise<ProviderCard> {
  const now = options.now ?? new Date();
  const runner = options.runner ?? defaultCliRunner;
  const commands = candidateAgyCommands(options.platform, options.env, options.homeDir);

  try {
    const result = await runAgyUsage(runner, commands);
    if ("notFound" in result) {
      return withUpdatedAt(
        notConfiguredCard("antigravity", ANTIGRAVITY_NOT_INSTALLED_MESSAGE),
        now,
      );
    }

    const parsed = parseUsageJson(result.stdout);
    if (!parsed) {
      return withUpdatedAt(
        unavailableCard("antigravity", ANTIGRAVITY_CLI_ERROR_MESSAGE),
        now,
      );
    }

    const usage = parseAntigravityUsage(parsed);
    if (!hasAntigravityUsage(usage)) {
      const message =
        usage.status && usage.status.toUpperCase() !== "SUCCESS"
          ? ANTIGRAVITY_CLI_ERROR_MESSAGE
          : ANTIGRAVITY_MISSING_USAGE_MESSAGE;
      return withUpdatedAt(unavailableCard("antigravity", message), now);
    }

    return buildAntigravityCard(usage, {
      now,
      diagnostics: [{ path: "cli.buckets", value: usage.buckets.length }],
    });
  } catch (error) {
    if (isTimeoutError(error)) {
      return withUpdatedAt(
        unavailableCard("antigravity", ANTIGRAVITY_TIMEOUT_MESSAGE),
        now,
      );
    }
    if (isAuthError(error)) {
      return withUpdatedAt(
        notConfiguredCard("antigravity", ANTIGRAVITY_NOT_LOGGED_IN_MESSAGE),
        now,
      );
    }
    return withUpdatedAt(
      errorCard("antigravity", ANTIGRAVITY_CLI_ERROR_MESSAGE, {
        diagnostics: errorDiagnostics(error),
      }),
      now,
    );
  }
}
