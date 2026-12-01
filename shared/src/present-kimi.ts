import type { CardStatus, ProviderCard } from "./types.js";

export const MOONSHOT_OPTIONAL_MESSAGE = "可选：填写 API Key 查看开放平台余额";
export const MOONSHOT_GUIDE_MESSAGE =
  "填写开放平台 API Key，或在浏览器登录 kimi.com 查看网页会员用量";

const SUCCESSFUL: CardStatus[] = ["ok", "estimated", "degraded"];

export function isMembershipUseful(membership?: ProviderCard): boolean {
  return Boolean(membership && SUCCESSFUL.includes(membership.status));
}

/** 没填开放平台 Key 时，避免在会员数据已可用的情况下显示刺眼的错误状态。 */
export function adjustMoonshotCardWithoutKey(
  card: ProviderCard,
  membership?: ProviderCard,
): ProviderCard {
  if (card.id !== "moonshot" || card.status !== "not-configured") {
    return card;
  }
  return {
    ...card,
    message: isMembershipUseful(membership) ? MOONSHOT_OPTIONAL_MESSAGE : MOONSHOT_GUIDE_MESSAGE,
  };
}

export function resolveKimiMembershipEnabled(stored: {
  kimiMembershipEnabled?: unknown;
  kimiMembershipMigrated?: unknown;
}): { enabled: boolean; shouldPersistMigration: boolean } {
  if (stored.kimiMembershipMigrated === true) {
    return {
      enabled: stored.kimiMembershipEnabled !== false,
      shouldPersistMigration: false,
    };
  }
  return { enabled: true, shouldPersistMigration: true };
}
