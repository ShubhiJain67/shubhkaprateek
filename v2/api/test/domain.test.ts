import { test } from "node:test";
import assert from "node:assert/strict";
import { checkMove, nextMoves, stepsFor, validPostUrl } from "../src/domain/concept-flow.ts";
import { deriveStage, checkDealMove } from "../src/domain/deal-stage.ts";

const collab = { kind: "reel" as const, needsApproval: true }, own = { kind: "reel" as const, needsApproval: false };

test("steps depend on kind and approval", () => {
  assert.deepEqual(stepsFor(own), ["idea", "planned", "to_shoot", "shot", "posted"]);
  assert.ok(stepsFor(collab).includes("approved"));
  assert.deepEqual(stepsFor({ kind: "story", needsApproval: true }), ["idea", "planned", "posted"]);
});

test("approval can't be skipped", () => {
  assert.deepEqual(nextMoves("planned", collab).filter(s => s !== "dropped"), ["to_shoot", "shot", "in_review", "idea"]);
  assert.deepEqual(nextMoves("in_review", collab), ["approved", "shot", "dropped"]);
  assert.deepEqual(nextMoves("approved", collab), ["posted", "in_review", "dropped"]);
  assert.match(checkMove("shot", "posted", collab, "https://www.instagram.com/reel/ABCDE12/") || "", /Can't go/);
  assert.equal(checkMove("shot", "posted", own, "https://www.instagram.com/reel/ABCDE12/"), null);
});

test("posted needs the right link", () => {
  assert.match(checkMove("approved", "posted", collab, "") || "", /link/);
  assert.equal(validPostUrl("story", "https://www.instagram.com/stories/shubhkaprateek/3412/"), true);
  assert.equal(validPostUrl("reel", "https://www.instagram.com/stories/shubhkaprateek/3412/"), false);
  assert.equal(validPostUrl("post", "https://www.instagram.com/p/DhUthKSaPn/"), true);
});

test("a status from another flow still moves sensibly", () => {
  // deal stopped needing approval while the reel was in review
  assert.ok(nextMoves("in_review", own).includes("posted"));
  assert.deepEqual(nextMoves("dropped", own), ["idea"]);
  assert.deepEqual(nextMoves("posted", own), []);
});

const deal = (o: object = {}) => ({ status: "confirmed" as const, needs_product: 1, product_received_at: "2026-12-01", post_by: "2026-12-20",
  deliverables: [{ kind: "reel", qty: 2 }, { kind: "story", qty: 1 }], concepts: [] as any[], fee: { status: "pending" as const }, ...o });

test("deal stage is derived", () => {
  assert.equal(deriveStage(deal({ product_received_at: null }), "2026-12-10").stage, "waiting_product");
  const p = deriveStage(deal({ concepts: [{ kind: "reel", status: "posted" }, { kind: "reel", status: "shot" }, { kind: "story", status: "planned" }] }), "2026-12-10");
  assert.equal(p.stage, "in_production"); assert.equal(p.detail, "Planned"); assert.deepEqual(p.owed.reel, { owed: 2, posted: 1 });
  const d = deriveStage(deal({ concepts: [{ kind: "reel", status: "posted" }, { kind: "reel", status: "posted" }, { kind: "story", status: "posted" }] }), "2026-12-30");
  assert.equal(d.stage, "payment_due"); assert.equal(d.late, false);
  assert.equal(deriveStage(deal(), "2026-12-30").late, true);
  assert.equal(deriveStage(deal({ status: "new" }), "2026-12-30").stage, "new");
});

test("closing needs delivery and payment", () => {
  const notDone = deriveStage(deal(), "2026-12-10");
  assert.match(checkDealMove("confirmed", "closed", notDone, true) || "", /Not delivered/);
  const done = deriveStage(deal({ deliverables: [], concepts: [{ kind: "post", status: "posted" }] }), "2026-12-10");
  assert.match(checkDealMove("confirmed", "closed", done, true) || "", /payment/);
  assert.equal(checkDealMove("confirmed", "closed", done, false), null);
});
