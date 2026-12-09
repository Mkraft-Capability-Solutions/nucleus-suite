import type { LinePolicyIssue } from "./policy";
import type { DeskAction } from "./workflow";

/**
 * Response shapes of the travel & expense desk API (`/api/v1/travel-expense/**`), shared by the server
 * module that builds them and the screens that render them. Amounts are integer minor units with the
 * record's ISO 4217 currency.
 */

export type PersonRef = { id: string; code: string | null; name: string | null };

/** One decision on the chain: who took it, when, in what capacity and with what comment. */
export type ApprovalStamp = { byName: string | null; at: string; comment: string | null; actingAs: string };
export type ApprovalTrail = { manager: ApprovalStamp | null; finance: ApprovalStamp | null };

export type SettlementView = { advancePaidMinor: number; claimedMinor: number; netMinor: number; outcome: "payable" | "recoverable" | "nil"; recoveryMinor: number; period: string | null; at: string };

export type TravelView = {
  id: string; version: number; kind: "travel"; status: string; employee: PersonRef | null; currency: string | null;
  requestType: string; purpose: string; origin: string; destination: string; startDate: string; endDate: string;
  transport: string; accommodation: string | null; estimatedCostMinor: number; advanceMinor: number; contactPhone: string | null;
  approvals: ApprovalTrail;
  advance: { paidMinor: number; paymentReference: string; paidAt: string } | null;
  settlement: SettlementView | null;
  claims: { count: number; pendingCount: number; claimedMinor: number; passedMinor: number };
  createdAt: string; updatedAt: string;
  availableActions: DeskAction[];
};

export type ClaimLineView = {
  expenseDate: string; category: string; amountMinor: number; description: string;
  billNumber: string | null; vendor: string | null; vendorGstin: string | null; receiptDocumentId: string | null; justification: string | null;
  limitMinor: number | null; overLimit: boolean; receiptRequired: boolean; issues: LinePolicyIssue[];
};

export type ClaimView = {
  id: string; version: number; kind: "claim"; status: string; employee: PersonRef | null; currency: string | null;
  title: string; travelId: string | null; lines: ClaimLineView[]; totalMinor: number; approvedAmountMinor: number | null;
  /** Blocking policy issues across the lines; a claim with any cannot be submitted. */
  blockingIssues: number;
  payroll: { period: string; scheduledAt: string } | null;
  payment: { reference: string; paidAt: string } | null;
  approvals: ApprovalTrail;
  createdAt: string; updatedAt: string;
  availableActions: DeskAction[];
};

export type DeskCapabilitiesView = {
  canFile: boolean; canFileOnBehalf: boolean; canApproveTeam: boolean; canApproveAll: boolean; canReadAll: boolean;
};

export type DeskContextView = {
  employee: PersonRef | null;
  /** The caller's legal-entity currency (the currency their claims and requests are raised in). */
  currency: string | null;
  policy: {
    configured: boolean; currency: string | null; limitEnforcement: "block" | "flag" | null;
    categoryLimitsMinor: Record<string, number>; receiptRequiredAboveMinor: number | null; advanceMaxPercent: number | null;
  };
  receipts: { maxBytes: number; mimeTypes: string[] };
  capabilities: DeskCapabilitiesView;
  categories: string[]; requestTypes: string[]; transportModes: string[];
};
