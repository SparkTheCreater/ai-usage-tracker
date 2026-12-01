import { usageSourceLabel } from "./present-source.js";
import type { UsageMetric } from "./types.js";

export function joinedMetricNote(parts: Array<string | undefined>): string | undefined {
  const notes = parts.filter((part): part is string => Boolean(part));
  return notes.length > 0 ? notes.join(" · ") : undefined;
}

function sourceNote(spendSource?: string): string | undefined {
  const label = usageSourceLabel(spendSource);
  return label ? `来源：${label}` : undefined;
}

export function buildSpendMetric(input: {
  value?: number;
  currency: string;
  estimated?: boolean;
  spendNote?: string;
  spendSource?: string;
  extraNotes?: Array<string | undefined>;
}): UsageMetric {
  return {
    id: "spend",
    label: "本月花费",
    kind: "spend",
    value: input.value,
    unit: input.currency,
    estimated: input.estimated || undefined,
    note: joinedMetricNote([
      input.spendNote,
      sourceNote(input.spendSource),
      ...(input.extraNotes ?? []),
    ]),
    text: input.value === undefined ? "暂无数据" : undefined,
  };
}
