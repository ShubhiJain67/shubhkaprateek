// A concept's life, idea → posted. Pure rules: no database here (tested in test/domain.test.ts).

export const CONCEPT_STATUSES = ["idea", "planned", "to_shoot", "shot", "in_review", "approved", "posted", "dropped"] as const;
export type ConceptStatus = (typeof CONCEPT_STATUSES)[number];
export type ContentKind = "reel" | "post" | "story";

export const CONCEPT_LABEL: Record<ConceptStatus, string> = {
  idea: "Idea", planned: "Planned", to_shoot: "To shoot", shot: "Shot",
  in_review: "Waiting for approval", approved: "Approved", posted: "Posted", dropped: "Dropped",
};

export interface FlowContext { kind: ContentKind; needsApproval: boolean }

/** the steps this concept goes through, in order (what the dashboard's step bar shows) */
export function stepsFor({ kind, needsApproval }: FlowContext): ConceptStatus[] {
  if (kind === "story") return ["idea", "planned", "posted"];
  return needsApproval
    ? ["idea", "planned", "to_shoot", "shot", "in_review", "approved", "posted"]
    : ["idea", "planned", "to_shoot", "shot", "posted"];
}

/** where it can go from here: forward to any later step, back one step, drop / bring back */
export function nextMoves(from: ConceptStatus, ctx: FlowContext): ConceptStatus[] {
  if (from === "dropped") return ["idea"];
  if (from === "posted") return [];
  const steps = stepsFor(ctx);
  // a status from a different flow (e.g. "in review" after the deal stopped needing approval) counts as the last step it has reached
  const at = steps.reduce((k, s, i) => (progress(s) <= progress(from) ? i : k), 0);
  // approval can't be skipped: before review you can jump ahead up to "in review", then only to "approved", then on
  let end = steps.length - 1;
  if (ctx.needsApproval) { const ir = steps.indexOf("in_review"), ap = steps.indexOf("approved"); if (at < ir) end = ir; else if (at < ap) end = ap; }
  const forward = steps.slice(at + 1, end + 1);
  const back = at > 0 ? [steps[at - 1]] : [];
  return [...new Set([...forward, ...back, "dropped" as ConceptStatus])];
}

export function checkMove(from: ConceptStatus, to: ConceptStatus, ctx: FlowContext, url?: string | null): string | null {
  if (from === to) return null;
  if (!nextMoves(from, ctx).includes(to)) return `Can't go from ${CONCEPT_LABEL[from]} to ${CONCEPT_LABEL[to]}`;
  if (to === "posted" && !validPostUrl(ctx.kind, url)) return `Add the ${ctx.kind}'s Instagram link to mark it posted`;
  return null;
}

const IG = /^https?:\/\/(?:www\.)?instagram\.com\//i;
export const igCode = (url?: string | null) => (String(url || "").match(/instagram\.com\/(?:[\w.]+\/)?(?:reel|reels|p|tv)\/([A-Za-z0-9_-]{5,})/i) || [])[1] || null;
export function validPostUrl(kind: ContentKind, url?: string | null): boolean {
  if (!url || !IG.test(url)) return false;
  return kind === "story" ? /\/(stories|s)\//i.test(url) : !!igCode(url);
}

/** open = still being worked on */
export const isOpen = (s: ConceptStatus) => s !== "posted" && s !== "dropped";
/** how far along, for "least advanced concept" labels */
export const progress = (s: ConceptStatus) => ({ idea: 0, planned: 1, to_shoot: 2, shot: 3, in_review: 4, approved: 5, posted: 6, dropped: -1 })[s];
