import { describe, expect, it } from "vitest";
import {
  SHANGHAI_OFFSET_SECONDS,
  createCalendarMonthPeriod,
  formatShanghaiDate,
  formatShanghaiDateTime,
  formatShanghaiShortDate,
  getShanghaiCalendarMonth,
  getShanghaiDateTime,
  parseTimestamp,
  periodFromStartEnd,
  shanghaiLocalToDate,
  toShanghaiDateString,
} from "../src/index.js";

describe("Asia/Shanghai 周期计算", () => {
  it("把 UTC 时刻正确拆成上海墙上时间", () => {
    const newYear = getShanghaiDateTime(new Date("2026-11-30T16:00:00.000Z"));
    expect(newYear).toEqual({
      year: 2026,
      month: 12,
      day: 1,
      hour: 0,
      minute: 0,
      second: 0,
    });
  });

  it("上海时间与 UTC 始终相差 8 小时，且无夏令时", () => {
    expect(SHANGHAI_OFFSET_SECONDS).toBe(8 * 60 * 60);
    const july = shanghaiLocalToDate(2026, 7, 15, 12, 0, 0);
    expect(july.toISOString()).toBe("2026-07-15T04:00:00.000Z");
    const january = shanghaiLocalToDate(2026, 1, 15, 12, 0, 0);
    expect(january.toISOString()).toBe("2026-01-15T04:00:00.000Z");
  });

  it("在 12 月 1 日 00:00 上海时间进入新的自然月", () => {
    const range = getShanghaiCalendarMonth(new Date("2026-11-30T16:00:00.000Z"));
    expect(range.year).toBe(2026);
    expect(range.month).toBe(12);
    expect(range.start.toISOString()).toBe("2026-11-30T16:00:00.000Z");
    expect(range.end.toISOString()).toBe("2026-12-31T16:00:00.000Z");
    expect(range.startUnixSec).toBe(Math.floor(Date.parse("2026-11-30T16:00:00.000Z") / 1000));
    expect(range.endUnixSec).toBe(Math.floor(Date.parse("2026-12-31T16:00:00.000Z") / 1000));
    expect(range.startUnixSec * 1000).toBe(range.startMs);
    expect(range.dateLabel).toContain("12月1日");
    expect(range.dateLabel).toContain("12月31日");
  });

  it("12 月 31 日 23:59 仍属于当年 12 月周期", () => {
    const range = getShanghaiCalendarMonth(new Date("2026-12-31T15:59:59.000Z"));
    expect(range.year).toBe(2026);
    expect(range.month).toBe(12);
    expect(range.start.toISOString()).toBe("2026-11-30T16:00:00.000Z");
  });

  it("1 月 1 日 00:00 上海时间切换到新年自然月", () => {
    const range = getShanghaiCalendarMonth(new Date("2026-12-31T16:00:00.000Z"));
    expect(range.year).toBe(2027);
    expect(range.month).toBe(1);
    expect(range.start.toISOString()).toBe("2026-12-31T16:00:00.000Z");
    expect(range.end.toISOString()).toBe("2027-01-31T16:00:00.000Z");
  });

  it("闰年 2 月自然月结束于 3 月 1 日 00:00", () => {
    const range = getShanghaiCalendarMonth(new Date("2024-02-15T04:00:00.000Z"));
    expect(range.year).toBe(2024);
    expect(range.month).toBe(2);
    expect(range.start.toISOString()).toBe("2024-01-31T16:00:00.000Z");
    expect(range.end.toISOString()).toBe("2024-02-29T16:00:00.000Z");
  });

  it("非闰年 2 月自然月结束于 3 月 1 日 00:00", () => {
    const range = getShanghaiCalendarMonth(new Date("2025-02-15T04:00:00.000Z"));
    expect(range.end.toISOString()).toBe("2025-02-28T16:00:00.000Z");
  });

  it("创建自然月周期时标注 Asia/Shanghai 与 calendar-month", () => {
    const period = createCalendarMonthPeriod(new Date("2026-12-15T08:00:00.000Z"));
    expect(period.timeZone).toBe("Asia/Shanghai");
    expect(period.kind).toBe("calendar-month");
    expect(period.label).toContain("2026年12月");
  });

  it("格式化上海日期与时间", () => {
    const date = new Date("2026-12-01T01:05:00.000Z"); // 09:05 上海
    expect(toShanghaiDateString(date)).toBe("2026-12-01");
    expect(formatShanghaiDate(date)).toBe("2026年12月1日");
    expect(formatShanghaiDateTime(date)).toBe("2026年12月1日 09:05");
    expect(formatShanghaiShortDate(date)).toBe("12月1日");
    expect(formatShanghaiShortDate(new Date("2026-12-01T16:00:00.000Z"))).toBe("12月2日");
  });

  it("解析秒级、毫秒级时间戳和 ISO 字符串", () => {
    const iso = "2026-12-01T00:00:00.000+08:00";
    expect(parseTimestamp(iso)?.toISOString()).toBe("2026-11-30T16:00:00.000Z");
    expect(parseTimestamp(1764518400)?.toISOString()).toBe(parseTimestamp(1764518400 * 1000)?.toISOString());
    expect(parseTimestamp("not-a-date")).toBeNull();
    expect(parseTimestamp(undefined)).toBeNull();
    expect(parseTimestamp(Number.NaN)).toBeNull();
    expect(parseTimestamp(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

  it("shanghaiLocalToDate 默认时分秒为 0，并解析恰好 1e12 的毫秒时间戳", () => {
    expect(shanghaiLocalToDate(2026, 12, 1).toISOString()).toBe("2026-11-30T16:00:00.000Z");
    expect(parseTimestamp(1e12)?.toISOString()).toBe(new Date(1e12).toISOString());
    expect(parseTimestamp(1e12 - 1)?.toISOString()).toBe(new Date((1e12 - 1) * 1000).toISOString());
    expect(parseTimestamp("1764518400")?.toISOString()).toBe(parseTimestamp(1764518400)?.toISOString());
  });

  it("periodFromStartEnd 使用自定义标签，缺省时自动生成月份标签", () => {
    const custom = periodFromStartEnd(
      "2026-12-01T00:00:00+08:00",
      "2026-12-08T00:00:00+08:00",
      "subscription-cycle",
      "自定义周期",
    );
    expect(custom?.label).toBe("自定义周期");
    expect(custom?.kind).toBe("subscription-cycle");
    const auto = periodFromStartEnd(
      "2026-12-01T00:00:00+08:00",
      "2027-01-01T00:00:00+08:00",
      "calendar-month",
    );
    expect(auto?.label).toContain("12月1日");
    expect(auto?.label).toContain("12月31日");
    expect(periodFromStartEnd("bad", "2026-12-01", "calendar-month")).toBeUndefined();
  });
