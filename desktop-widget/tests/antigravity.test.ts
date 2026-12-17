import { describe, expect, it, vi } from "vitest";
import { ANTIGRAVITY_MISSING_USAGE_MESSAGE } from "@ai-usage-tracker/shared";
import {
  ANTIGRAVITY_CLI_ERROR_MESSAGE,
  ANTIGRAVITY_NOT_INSTALLED_MESSAGE,
  ANTIGRAVITY_NOT_LOGGED_IN_MESSAGE,
  ANTIGRAVITY_TIMEOUT_MESSAGE,
  candidateAgyCommands,
  collectAntigravityLocal,
  defaultCliRunner,
  type CliExecError,
} from "../src/antigravity.js";

const now = new Date("2026-12-17T07:30:00.000Z");

const SAMPLE_AGY_JSON = JSON.stringify({
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 0.2,
              reset_time: "2026-12-18T05:57:58Z",
            },
            {
              id: "gemini-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 0.5,
              reset_time: "2026-12-17T09:47:50Z",
            },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            {
              id: "3p-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 0.85,
              reset_time: "2026-12-24T05:38:08Z",
            },
          ],
        },
      ],
    },
  },
});

function enoentError(): CliExecError {
  const error = new Error("spawn agy ENOENT") as CliExecError;
  error.code = "ENOENT";
  return error;
}

describe("本机 Antigravity CLI 采集", () => {
  it("按平台与环境变量生成候选命令并去重", () => {
    const winCommands = candidateAgyCommands(
      "win32",
      { AI_USAGE_TRACKER_AGY_BIN: "C:\\custom\\agy.exe", LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local" },
      "C:\\Users\\me",
    );
    expect(winCommands).toEqual([
      "C:\\custom\\agy.exe",
      "agy",
      expect.stringContaining("agy.exe"),
    ]);

    const winNoLocalAppData = candidateAgyCommands("win32", {}, "C:\\Users\\me");
    expect(winNoLocalAppData).toEqual(["agy"]);

    const macCommands = candidateAgyCommands("darwin", {}, "/Users/me");
    expect(macCommands).toContain("agy");
    expect(macCommands).toContain("/opt/homebrew/bin/agy");
    expect(macCommands).toContain("/usr/local/bin/agy");
  });

  it("成功解析 agy usage --json 输出并返回进度指标与重置时间", async () => {
    const runner = vi.fn(async () => ({ stdout: SAMPLE_AGY_JSON, stderr: "" }));
    const card = await collectAntigravityLocal({ now, runner, platform: "linux", env: {} });
    expect(runner).toHaveBeenCalledWith("agy", ["usage", "--json"]);
    expect(card.id).toBe("antigravity");
    expect(card.status).toBe("ok");
    expect(card.metrics.find((m) => m.id === "gemini-weekly")?.percent).toBeCloseTo(80, 1);
    expect(card.metrics.find((m) => m.id === "gemini-5h")?.percent).toBeCloseTo(50, 1);
    expect(card.metrics.find((m) => m.id === "3p-weekly")?.percent).toBeCloseTo(15, 1);
    expect(card.period?.end).toBe("2026-12-17T09:47:50.000Z");
    expect(card.diagnostics).toEqual([{ path: "cli.buckets", value: 3 }]);
    expect(card.updatedAt).toBe(now.toISOString());
  });

  it("agy 不在 PATH 时自动回退到标准安装路径；全部找不到则返回未配置", async () => {
    const fallbackRunner = vi
      .fn()
      .mockRejectedValueOnce(enoentError())
      .mockResolvedValueOnce({ stdout: SAMPLE_AGY_JSON, stderr: "" });
    const card = await collectAntigravityLocal({
      now,
      runner: fallbackRunner,
      platform: "darwin",
      env: {},
      homeDir: "/Users/me",
    });
    expect(card.status).toBe("ok");
    expect(fallbackRunner).toHaveBeenCalledTimes(2);

    const allMissingRunner = vi.fn().mockRejectedValue(enoentError());
    const missing = await collectAntigravityLocal({
      now,
      runner: allMissingRunner,
      platform: "win32",
      env: {},
    });
    expect(missing.status).toBe("not-configured");
    expect(missing.message).toBe(ANTIGRAVITY_NOT_INSTALLED_MESSAGE);
    expect(missing.metrics).toEqual([]);
  });

  it("区分超时、未登录、普通退出失败与非对象异常", async () => {
    const timeoutErr = Object.assign(new Error("killed"), { killed: true }) as CliExecError;
    const timeoutCard = await collectAntigravityLocal({
      now,
      runner: vi.fn().mockRejectedValue(timeoutErr),
      platform: "win32",
      env: {},
    });
    expect(timeoutCard.status).toBe("unavailable");
    expect(timeoutCard.message).toBe(ANTIGRAVITY_TIMEOUT_MESSAGE);

    const authErr = Object.assign(new Error("exit 1"), {
      code: 1,
      stderr: "Error: user is not logged in, please sign in first",
    }) as CliExecError;
    const authCard = await collectAntigravityLocal({
      now,
      runner: vi.fn().mockRejectedValue(authErr),
      platform: "win32",
      env: {},
    });
    expect(authCard.status).toBe("not-configured");
    expect(authCard.message).toBe(ANTIGRAVITY_NOT_LOGGED_IN_MESSAGE);

    const genericErr = Object.assign(new Error("boom"), { code: 2 }) as CliExecError;
    const genericCard = await collectAntigravityLocal({
      now,
      runner: vi.fn().mockRejectedValue(genericErr),
      platform: "win32",
      env: {},
    });
    expect(genericCard.status).toBe("error");
    expect(genericCard.message).toBe(ANTIGRAVITY_CLI_ERROR_MESSAGE);
    expect(genericCard.diagnostics).toEqual([{ path: "cli.code", value: "2" }]);

    const unknownCard = await collectAntigravityLocal({
      now,
      runner: vi.fn().mockRejectedValue("non-object-failure"),
      platform: "win32",
      env: {},
    });
    expect(unknownCard.status).toBe("error");
    expect(unknownCard.diagnostics).toEqual([{ path: "cli.error", value: "unknown" }]);

    const noCodeErr = new Error("plain failure");
    const noCodeCard = await collectAntigravityLocal({
      now,
      runner: vi.fn().mockRejectedValue(noCodeErr),
      platform: "win32",
      env: {},
    });
    expect(noCodeCard.diagnostics).toEqual([{ path: "cli.code", value: "error" }]);
  });

  it("输出为空、非 JSON、非 SUCCESS 或缺少额度时不编造数字", async () => {
    for (const stdout of ["", "not-json"]) {
      const card = await collectAntigravityLocal({
        now,
        runner: vi.fn(async () => ({ stdout, stderr: "" })),
        platform: "win32",
        env: {},
      });
      expect(card.status).toBe("unavailable");
      expect(card.message).toBe(ANTIGRAVITY_CLI_ERROR_MESSAGE);
      expect(card.metrics).toEqual([]);
    }

    const failedStatus = await collectAntigravityLocal({
      now,
      runner: vi.fn(async () => ({ stdout: JSON.stringify({ status: "ERROR" }), stderr: "" })),
      platform: "win32",
      env: {},
    });
    expect(failedStatus.status).toBe("unavailable");
    expect(failedStatus.message).toBe(ANTIGRAVITY_CLI_ERROR_MESSAGE);

    const emptyGroups = await collectAntigravityLocal({
      now,
      runner: vi.fn(async () => ({
        stdout: JSON.stringify({ status: "SUCCESS", command: { data: { groups: [] } } }),
        stderr: "",
      })),
      platform: "win32",
      env: {},
    });
    expect(emptyGroups.status).toBe("unavailable");
    expect(emptyGroups.message).toBe(ANTIGRAVITY_MISSING_USAGE_MESSAGE);
  });

  it("defaultCliRunner 能正常执行本机命令并在失败时返回错误", async () => {
    const ok = await defaultCliRunner(process.execPath, ["-e", 'process.stdout.write("{\\"ok\\":true}")']);
    expect(ok.stdout).toBe('{"ok":true}');

    await expect(
      defaultCliRunner(process.execPath, ["-e", 'process.stderr.write("bad"); process.exit(1)']),
    ).rejects.toMatchObject({ stderr: "bad" });
  });
});
