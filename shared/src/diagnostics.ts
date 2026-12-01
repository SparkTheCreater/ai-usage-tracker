import { isRecord } from "./parse-utils.js";
import { hasForbiddenKey } from "./sanitize.js";
import type { DiagnosticField } from "./types.js";

const MAX_STRING = 64;
const DEFAULT_MAX_ENTRIES = 48;
const TOKENISH = /^(sk-|eyJ|bearer\s)/i;

function isTokenishString(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length > MAX_STRING) {
    return true;
  }
  if (TOKENISH.test(trimmed)) {
    return true;
  }
  if (trimmed.split(".").length === 3 && trimmed.length > 40) {
    return true;
  }
  return false;
}

function joinPath(prefix: string, key: string): string {
  return prefix ? `${prefix}.${key}` : key;
}

function shouldStopWalk(value: unknown, depth: number, entries: DiagnosticField[], maxEntries: number): boolean {
  return entries.length >= maxEntries || depth > 8 || value === undefined;
}

function walkPrimitive(value: number | boolean | null, prefix: string, entries: DiagnosticField[]): void {
  if (typeof value === "number" && !Number.isFinite(value)) {
    return;
  }
  if (prefix) {
    entries.push({ path: prefix, value });
  }
}

function walkString(value: string, prefix: string, entries: DiagnosticField[]): void {
  if (prefix && !isTokenishString(value)) {
    entries.push({ path: prefix, value });
  }
}

function walkArray(
  value: unknown[],
  prefix: string,
  depth: number,
  entries: DiagnosticField[],
  maxEntries: number,
): void {
  if (value.length === 0 && prefix) {
    entries.push({ path: prefix, value: "[]" });
    return;
  }
  value.slice(0, 8).forEach((item, index) => {
    walk(item, `${prefix}[${index}]`, depth + 1, entries, maxEntries);
  });
}

function walkRecord(
  value: Record<string, unknown>,
  prefix: string,
  depth: number,
  entries: DiagnosticField[],
  maxEntries: number,
): void {
  for (const [key, item] of Object.entries(value)) {
    if (hasForbiddenKey(key)) {
      continue;
    }
    walk(item, joinPath(prefix, key), depth + 1, entries, maxEntries);
    if (entries.length >= maxEntries) {
      return;
    }
  }
}

function walkValue(
  value: unknown,
  prefix: string,
  depth: number,
  entries: DiagnosticField[],
  maxEntries: number,
): void {
  if (value === null || typeof value === "number" || typeof value === "boolean") {
    walkPrimitive(value, prefix, entries);
    return;
  }
  if (typeof value === "string") {
    walkString(value, prefix, entries);
    return;
  }
  if (Array.isArray(value)) {
    walkArray(value, prefix, depth, entries, maxEntries);
    return;
  }
  if (isRecord(value)) {
    walkRecord(value, prefix, depth, entries, maxEntries);
  }
}

function walk(
  value: unknown,
  prefix: string,
  depth: number,
  entries: DiagnosticField[],
  maxEntries: number,
): void {
  if (shouldStopWalk(value, depth, entries, maxEntries)) {
    return;
  }
  walkValue(value, prefix, depth, entries, maxEntries);
}

/** 抽取接口响应中的字段路径与数值摘要，自动跳过 Cookie、Token 等敏感值。 */
export function summarizeDiagnosticFields(
  value: unknown,
  options: { prefix?: string; maxEntries?: number } = {},
): DiagnosticField[] {
  const entries: DiagnosticField[] = [];
  walk(value, options.prefix ?? "", 0, entries, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
  return entries;
}

export function formatDiagnosticLines(fields: DiagnosticField[]): string[] {
  return fields.map((field) => `${field.path}: ${String(field.value)}`);
}
