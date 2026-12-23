import type { SafetyTier } from "../types";

export interface FuzzyDuplicateItem {
  path: string;
  name: string;
  sizeBytes: number;
  ageDays: number;
  modifiedAt: string;
  keepRecommended: boolean;
  excluded: boolean;
  safety: SafetyTier;
  matchTag: string;
}

export interface FuzzyDuplicateGroup {
  id: string;
  baseLabel: string;
  ext: string;
  reason: string;
  reclaimableBytes: number;
  items: FuzzyDuplicateItem[];
}
