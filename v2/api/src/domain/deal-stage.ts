// A deal's stage. You set only new / confirmed / hold / closed / declined; everything in between is worked out here.
import { type ConceptStatus, type ContentKind, CONCEPT_LABEL, isOpen, progress } from "./concept-flow.ts";

export const DEAL_STATUSES = ["new", "confirmed", "hold", "closed", "declined"] as const;
export type DealStatus = (typeof DEAL_STATUSES)[number];

export type Stage =
  | "new" | "hold" | "declined" | "closed"
  | "waiting_product" | "in_production" | "delivered" | "payment_due";

export const STAGE_LABEL: Record<Stage, string> = {
  new: "New", hold: "On hold", declined: "Declined", closed: "Closed",
  waiting_product: "Waiting for product", in_production: "In production", delivered: "Delivered", payment_due: "Payment due",
};

export interface DealFacts {
  status: DealStatus;
  needs_product: number | boolean;
  product_received_at?: string | null;
  post_by?: string | null;
  deliverables: { kind: string; qty: number }[];
  concepts: { kind: ContentKind; status: ConceptStatus }[];
  fee?: { status: "pending" | "received" | "cancelled" } | null;
}

export interface DerivedStage {
  stage: Stage; label: string;
  /** e.g. "Shot" — the least advanced open concept, while in production */
  detail?: string;
  owed: Record<string, { owed: number; posted: number }>;
  delivered: boolean;
  late: boolean;
}

/** what's owed vs posted, per kind (reel / post / story) */
export function owedVsPosted(f: Pick<DealFacts, "deliverables" | "concepts">) {
  const out: Record<string, { owed: number; posted: number }> = {};
  for (const d of f.deliverables) if (d.kind !== "other") (out[d.kind] ??= { owed: 0, posted: 0 }).owed += d.qty;
  for (const c of f.concepts) if (c.status === "posted") (out[c.kind] ??= { owed: 0, posted: 0 }).posted += 1;
  return out;
}

export function deriveStage(f: DealFacts, todayIso: string): DerivedStage {
  const owed = owedVsPosted(f);
  const kinds = Object.values(owed);
  const anyPosted = f.concepts.some(c => c.status === "posted");
  // delivered = every owed kind is met; a deal with nothing listed is delivered once something is posted
  const delivered = kinds.some(k => k.owed > 0) ? kinds.every(k => k.posted >= k.owed) : anyPosted;
  const late = !!f.post_by && f.post_by < todayIso && !delivered && (f.status === "confirmed" || f.status === "hold");
  const base = { owed, delivered, late };

  if (f.status !== "confirmed") return { ...base, stage: f.status, label: STAGE_LABEL[f.status] };
  if (delivered) {
    const unpaid = f.fee && f.fee.status === "pending";
    return { ...base, stage: unpaid ? "payment_due" : "delivered", label: STAGE_LABEL[unpaid ? "payment_due" : "delivered"] };
  }
  if (f.needs_product && !f.product_received_at && !anyPosted) return { ...base, stage: "waiting_product", label: STAGE_LABEL.waiting_product };
  const open = f.concepts.filter(c => isOpen(c.status)).sort((a, b) => progress(a.status) - progress(b.status));
  return { ...base, stage: "in_production", label: STAGE_LABEL.in_production, detail: open[0] ? CONCEPT_LABEL[open[0].status] : "Not planned yet" };
}

/** allowed manual moves */
export function checkDealMove(from: DealStatus, to: DealStatus, s: DerivedStage, feePending: boolean): string | null {
  if (from === to) return null;
  const ok: Record<DealStatus, DealStatus[]> = {
    new: ["confirmed", "hold", "declined"], confirmed: ["hold", "closed", "new"], hold: ["new", "confirmed", "declined"],
    closed: ["confirmed"], declined: ["new"],
  };
  if (!ok[from].includes(to)) return `Can't go from ${from} to ${to}`;
  if (to === "closed" && !s.delivered) return "Not delivered yet — post everything that's owed first";
  if (to === "closed" && feePending) return "The payment isn't received yet — mark it received first";
  return null;
}
