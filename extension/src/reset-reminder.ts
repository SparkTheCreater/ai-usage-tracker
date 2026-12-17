import { evaluateResetReminders, type ResetReminder, type UsageSnapshot } from "@ai-usage-tracker/shared";
import { loadCache, saveCache, type ExtensionSettings } from "./storage.js";

const POPUP_CHANNEL = "popup";
const EMAIL_CHANNEL = "email";
const EMAIL_TIMEOUT_MS = 10_000;

function safeNotificationId(key: string): string
{
  return key.replace(/[^A-Za-z0-9:._-]/g, "_");
}

function parseEmailWebhookUrl(rawUrl: string): URL | null
{
  let url: URL;
  try
  {
    url = new URL(rawUrl.trim());
  }
  catch
  {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
  {
    return null;
  }
  if (url.username || url.password)
  {
    return null;
  }
  return url;
}

function pruneResetReminderNotified(
  notified: Record<string, string>,
  nowMs: number,
): boolean
{
  let changed = false;
  for (const recordedKey of Object.keys(notified))
  {
    const channelSeparatorIndex = recordedKey.indexOf(":");
    const remainder =
      channelSeparatorIndex >= 0 ? recordedKey.slice(channelSeparatorIndex + 1) : "";
    const periodEndSeparatorIndex = remainder.indexOf(":");
    const periodEnd =
      periodEndSeparatorIndex >= 0 ? remainder.slice(periodEndSeparatorIndex + 1) : "";
    const periodEndMs = periodEnd ? Date.parse(periodEnd) : Number.NaN;
    if (!Number.isFinite(periodEndMs) || periodEndMs <= nowMs)
    {
      delete notified[recordedKey];
      changed = true;
    }
  }
  return changed;
}

async function sendPopupReminder(reminder: ResetReminder): Promise<boolean>
{
  const notificationsApi = (globalThis as { chrome?: typeof chrome }).chrome?.notifications;
  if (!notificationsApi || typeof notificationsApi.create !== "function")
  {
    return false;
  }
  try
  {
    await notificationsApi.create(safeNotificationId(reminder.key), {
      type: "basic",
      iconUrl: "icons/icon128.png",
      title: reminder.title,
      message: reminder.message,
    });
    return true;
  }
  catch
  {
    console.warn(`[reset-reminder] 弹窗提醒发送失败：${reminder.providerId}`);
    return false;
  }
}

interface ResetReminderEmailPayload
{
  subject: string;
  text: string;
  reminders: ResetReminder[];
}

function buildEmailPayload(reminders: ResetReminder[]): ResetReminderEmailPayload
{
  const first = reminders[0];
  const subject =
    reminders.length === 1 && first
      ? `额度即将重置提醒：${first.title}`
      : `额度即将重置提醒（${reminders.length} 项）`;
  return {
    subject,
    text: reminders.map((reminder) => reminder.message).join("\n"),
    reminders,
  };
}

async function sendEmailReminders(reminders: ResetReminder[], url: URL): Promise<boolean>
{
  try
  {
    const response = await fetch(url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildEmailPayload(reminders)),
      signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
    });
    if (!response.ok)
    {
      console.warn(`[reset-reminder] 邮件提醒发送失败：HTTP ${response.status}`);
      return false;
    }
    return true;
  }
  catch
  {
    console.warn("[reset-reminder] 邮件提醒发送失败");
    return false;
  }
}

/**
 * 评估并发送重置提醒，逐 channel 去重记账。本函数不抛错：
 * 单个提醒失败不记账（下次刷新重试），整体失败不中断刷新与缓存写入。
 */
async function dispatchResetReminders(
  snapshot: UsageSnapshot,
  settings: ExtensionSettings,
  now?: Date,
): Promise<void>
{
  const effectiveNow = now && Number.isFinite(now.getTime()) ? now : new Date();
  const nowMs = effectiveNow.getTime();
  const nowIso = effectiveNow.toISOString();
  let notified: Record<string, string> = {};
  let dirty = false;
  const flush = async (): Promise<void> =>
  {
    if (!dirty)
    {
      return;
    }
    try
    {
      await saveCache({ resetReminderNotified: { ...notified } });
      dirty = false;
    }
    catch
    {
      console.warn("[reset-reminder] 保存去重记录失败");
    }
  };
  try
  {
    const cache = await loadCache();
    notified = { ...cache.resetReminderNotified };
    dirty = pruneResetReminderNotified(notified, nowMs);
    const reminders = evaluateResetReminders(
      snapshot,
      {
        leadHours: settings.resetReminderLeadHours,
        remainingThresholdPercent: settings.resetReminderRemainingThresholdPercent,
      },
      effectiveNow,
    );
    if (settings.resetReminderPopupEnabled)
    {
      for (const reminder of reminders)
      {
        const channelKey = `${POPUP_CHANNEL}:${reminder.key}`;
        if (channelKey in notified)
        {
          continue;
        }
        if (await sendPopupReminder(reminder))
        {
          notified[channelKey] = nowIso;
          dirty = true;
          await flush();
        }
      }
    }
    const webhookRaw = String(settings.emailReminderWebhookUrl || "").trim();
    if (webhookRaw)
    {
      const pending = reminders.filter(
        (reminder) => !(`${EMAIL_CHANNEL}:${reminder.key}` in notified),
      );
      if (pending.length > 0)
      {
        const webhookUrl = parseEmailWebhookUrl(webhookRaw);
        if (!webhookUrl)
        {
          console.warn("[reset-reminder] 邮件 Webhook URL 不合法或含凭据，已跳过邮件提醒");
        }
        else if (await sendEmailReminders(pending, webhookUrl))
        {
          for (const reminder of pending)
          {
            notified[`${EMAIL_CHANNEL}:${reminder.key}`] = nowIso;
          }
          dirty = true;
        }
      }
    }
    await flush();
  }
  catch
  {
    console.warn("[reset-reminder] 重置提醒处理失败，已跳过本次提醒");
  }
}

let dispatchTail: Promise<void> = Promise.resolve();

export function sendResetReminders(
  snapshot: UsageSnapshot,
  settings: ExtensionSettings,
  now?: Date,
): Promise<void>
{
  const run = dispatchTail.then(() => dispatchResetReminders(snapshot, settings, now));
  dispatchTail = run.catch(() => undefined);
  return run;
}
