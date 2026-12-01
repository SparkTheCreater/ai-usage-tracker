function formatFixedMoney(value: number, symbol: string, locale: string): string {
  return `${symbol}${value.toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatYuan(value: number): string {
  return formatFixedMoney(value, "¥", "zh-CN");
}

export function formatUsd(value: number): string {
  return formatFixedMoney(value, "$", "en-US");
}

export function formatPercent(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`;
}

export function formatCurrency(value: number, currency?: string): string {
  const normalized = (currency ?? "").toUpperCase();
  if (normalized === "USD" || normalized === "US$") {
    return formatUsd(value);
  }
  return formatYuan(value);
}
