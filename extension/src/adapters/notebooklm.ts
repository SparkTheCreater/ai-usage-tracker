import {
  buildNotebookLMBatchExecuteBody,
  buildNotebookLMBatchExecuteUrl,
  buildNotebookLMCard,
  hasNotebookLMUsage,
  isNotebookLMHost,
  NOTEBOOKLM_GET_USER_SETTINGS_PARAMS,
  NOTEBOOKLM_GUIDANCE,
  NOTEBOOKLM_LIST_NOTEBOOKS_PARAMS,
  NOTEBOOKLM_LIST_QUOTA_SUMMARY_PARAMS,
  NOTEBOOKLM_ORIGINS,
  NOTEBOOKLM_RPC_IDS,
  parseBatchExecutePayload,
  parseNotebookLMAccountLimits,
  parseNotebookLMComputeMeteringEnabled,
  parseNotebookLMNotebookCount,
  parseNotebookLMPageTokens,
  parseNotebookLMQuotaSummary,
  unavailableCard,
  withUpdatedAt,
  type DiagnosticField,
  type NotebookLMPageTokens,
  type NotebookLMUsage,
  type ProviderCard,
} from "@ai-usage-tracker/shared";
import { hasNotebookLMSessionCookie } from "./notebooklm-session.js";

interface PageContextResult {
  origin?: string;
  tokens?: NotebookLMPageTokens;
  signedOut?: boolean;
}

interface RpcCallResult {
  ok: boolean;
  status: number;
  data?: unknown;
  error?: string;
}

function resolveEffectiveOrigin(responseUrl: string | undefined, fallbackOrigin: string): string {
  if (responseUrl && isNotebookLMHost(responseUrl)) {
    try {
      return new URL(responseUrl).origin;
    } catch {
      return fallbackOrigin;
    }
  }
  return fallbackOrigin;
}

function isRedirectedOutsideNotebookLM(responseUrl: string | undefined): boolean {
  if (!responseUrl) {
    return false;
  }
  return !isNotebookLMHost(responseUrl);
}

async function fetchNotebookLMPageContext(
  diagnostics: DiagnosticField[],
): Promise<PageContextResult> {
  for (const origin of NOTEBOOKLM_ORIGINS) {
    const response = await fetch(`${origin}/`, {
      method: "GET",
      credentials: "include",
      redirect: "follow",
    });
    diagnostics.push({ path: "notebooklm.page.status", value: response.status });
    if (isRedirectedOutsideNotebookLM(response.url)) {
      diagnostics.push({ path: "notebooklm.page.redirected", value: true });
      return { signedOut: true };
    }
    if (!response.ok) {
      continue;
    }
    const html = await response.text();
    const tokens = parseNotebookLMPageTokens(html);
    if (tokens) {
      return {
        origin: resolveEffectiveOrigin(response.url, origin),
        tokens,
      };
    }
  }
  return {};
}

async function callNotebookLMRpc(
  origin: string,
  tokens: NotebookLMPageTokens,
  rpcId: string,
  params: unknown,
  diagnostics: DiagnosticField[],
  diagName: string,
): Promise<RpcCallResult> {
  const url = buildNotebookLMBatchExecuteUrl(origin, rpcId, tokens);
  const body = buildNotebookLMBatchExecuteBody(rpcId, params, tokens.csrfToken);
  const response = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
    },
    body: body.toString(),
  });
  diagnostics.push({ path: `${diagName}.status`, value: response.status });
  if (!response.ok) {
    return { ok: false, status: response.status };
  }
  const text = await response.text();
  const parsed = parseBatchExecutePayload(text, rpcId);
  if (!parsed.ok && parsed.error) {
    diagnostics.push({ path: `${diagName}.error`, value: parsed.error });
  }
  return {
    ok: parsed.ok,
    status: response.status,
    data: parsed.data,
    error: parsed.error,
  };
}

async function fetchComputeQuota(
  origin: string,
  tokens: NotebookLMPageTokens,
  computeMeteringEnabled: boolean | undefined,
  diagnostics: DiagnosticField[],
): Promise<Pick<NotebookLMUsage, "status" | "fiveHour" | "weekly">> {
  if (computeMeteringEnabled === false) {
    return {};
  }
  const quotaRes = await callNotebookLMRpc(
    origin,
    tokens,
    NOTEBOOKLM_RPC_IDS.LIST_QUOTA_SUMMARY,
    NOTEBOOKLM_LIST_QUOTA_SUMMARY_PARAMS,
    diagnostics,
    "notebooklm.quota_summary",
  );
  if (!quotaRes.ok) {
    return {};
  }
  const parsed = parseNotebookLMQuotaSummary(quotaRes.data);
  if (parsed.status !== undefined) {
    diagnostics.push({ path: "notebooklm.quota_summary.rpc_status", value: parsed.status });
  }
  return parsed;
}

async function fetchNotebookCountFallback(
  origin: string,
  tokens: NotebookLMPageTokens,
  notebookLimit: number | undefined,
  diagnostics: DiagnosticField[],
): Promise<number | undefined> {
  if (!notebookLimit) {
    return undefined;
  }
  const listRes = await callNotebookLMRpc(
    origin,
    tokens,
    NOTEBOOKLM_RPC_IDS.LIST_NOTEBOOKS,
    NOTEBOOKLM_LIST_NOTEBOOKS_PARAMS,
    diagnostics,
    "notebooklm.list_notebooks",
  );
  return listRes.ok ? parseNotebookLMNotebookCount(listRes.data) : undefined;
}

export async function collectNotebookLM(now: Date = new Date()): Promise<ProviderCard> {
  const diagnostics: DiagnosticField[] = [];
  try {
    const hasCookie = await hasNotebookLMSessionCookie();
    if (!hasCookie) {
      return withUpdatedAt(
        unavailableCard("notebooklm", NOTEBOOKLM_GUIDANCE, { unofficial: true }),
        now,
      );
    }

    const page = await fetchNotebookLMPageContext(diagnostics);
    if (page.signedOut || !page.tokens || !page.origin) {
      return withUpdatedAt(
        unavailableCard("notebooklm", NOTEBOOKLM_GUIDANCE, { unofficial: true }),
        now,
      );
    }

    const [accountRes, settingsRes] = await Promise.all([
      callNotebookLMRpc(
        page.origin,
        page.tokens,
        NOTEBOOKLM_RPC_IDS.GET_ACCOUNT,
        [],
        diagnostics,
        "notebooklm.get_account",
      ),
      callNotebookLMRpc(
        page.origin,
        page.tokens,
        NOTEBOOKLM_RPC_IDS.GET_USER_SETTINGS,
        NOTEBOOKLM_GET_USER_SETTINGS_PARAMS,
        diagnostics,
        "notebooklm.user_settings",
      ),
    ]);

    const computeMeteringEnabled = accountRes.ok
      ? parseNotebookLMComputeMeteringEnabled(accountRes.data)
      : undefined;
    const limits = settingsRes.ok ? parseNotebookLMAccountLimits(settingsRes.data) : {};
    const quota = await fetchComputeQuota(
      page.origin,
      page.tokens,
      computeMeteringEnabled,
      diagnostics,
    );

    const hasMeter = quota.fiveHour !== undefined || quota.weekly !== undefined;
    const notebookCount = hasMeter
      ? undefined
      : await fetchNotebookCountFallback(
          page.origin,
          page.tokens,
          limits.notebookLimit,
          diagnostics,
        );

    const usage: NotebookLMUsage = {
      ...quota,
      computeMeteringEnabled,
      notebookCount,
      notebookLimit: limits.notebookLimit,
      sourceLimit: limits.sourceLimit,
      tierName: limits.tierName,
    };

    if (!hasNotebookLMUsage(usage)) {
      return withUpdatedAt(
        unavailableCard("notebooklm", NOTEBOOKLM_GUIDANCE, { unofficial: true }),
        now,
      );
    }

    return buildNotebookLMCard(usage, { diagnostics, now });
  } catch (error) {
    return withUpdatedAt(
      unavailableCard(
        "notebooklm",
        `${error instanceof Error ? error.message : "读取失败"}。${NOTEBOOKLM_GUIDANCE}`,
        { unofficial: true },
      ),
      now,
    );
  }
}
