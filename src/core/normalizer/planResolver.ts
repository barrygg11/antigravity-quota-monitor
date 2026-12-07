import { AccountPlanInfo, PlanTierKind, QuotaGroup } from '../types';

export interface RawPlanInput {
  tierId?: string;
  tierName?: string;
  tierDescription?: string;
  isPaid?: boolean;
  availableAICredits?: number;
  projectId?: string;
}

export function classifyPlanTier(rawId?: string, rawName?: string, isPaid?: boolean): PlanTierKind {
  const combined = `${rawId ?? ''} ${rawName ?? ''}`.trim().toLowerCase();
  if (!combined) {
    return isPaid ? 'pro' : 'unknown';
  }
  if (/ultra/.test(combined)) {
    return 'ultra';
  }
  if (/enterprise|workspace|business|team|corp/.test(combined)) {
    return 'enterprise';
  }
  if (/pro|premium|paid|g1[-_]?pro|ai[-_]?pro/.test(combined)) {
    return 'pro';
  }
  if (/free|individual|standard[-_]?free|starter|legacy/.test(combined)) {
    return isPaid ? 'pro' : 'free';
  }
  return isPaid ? 'pro' : 'unknown';
}

export function formatTierLabel(kind: PlanTierKind, rawName?: string, rawId?: string): string {
  switch (kind) {
    case 'ultra':
      return 'Google AI Ultra';
    case 'pro':
      return 'Google AI Pro';
    case 'free':
      return 'Free Plan';
    case 'enterprise':
      return rawName?.trim() || 'Enterprise';
    default:
      return rawName?.trim() || rawId?.trim() || 'Standard';
  }
}

export function resolveAccountPlan(
  input: RawPlanInput,
  groups: QuotaGroup[] = [],
): AccountPlanInfo {
  const tierKind = classifyPlanTier(input.tierId, input.tierName, input.isPaid);
  const detectedFiveHour = groups.some((g) => Boolean(g.fiveHourWindow));
  const detectedWeekly = groups.some((g) => Boolean(g.weeklyWindow));

  const hasFiveHourRefresh =
    detectedFiveHour || tierKind === 'pro' || tierKind === 'ultra' || tierKind === 'enterprise';
  const hasWeeklyCap = detectedWeekly || tierKind !== 'unknown';

  return {
    tierKind,
    tierId: input.tierId,
    tierLabel: formatTierLabel(tierKind, input.tierName, input.tierId),
    tierDescription: input.tierDescription,
    hasFiveHourRefresh,
    hasWeeklyCap,
    availableAICredits: input.availableAICredits,
    projectId: input.projectId,
  };
}
