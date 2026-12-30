// Shapes the API returns (see v2/api/src). Only what the dashboard uses.
export type ConceptStatus = "idea" | "planned" | "to_shoot" | "shot" | "in_review" | "approved" | "posted" | "dropped";
export type Kind = "reel" | "post" | "story";
export type DealStatus = "new" | "confirmed" | "hold" | "closed" | "declined";
export type DealType = "collab" | "ugc" | "pr" | "campaign" | "shoutout";

export interface Stage { stage: string; label: string; detail?: string; owed: Record<string, { owed: number; posted: number }>; delivered: boolean; late: boolean }
export interface DealListItem { id: number; brand_id: number; brand: string; logo: string | null; type: DealType; package: string | null; fee: number | null; status: DealStatus; stage: Stage; post_by: string | null; payment_due: string | null; next_date: string | null; updated_at: string; created_at: string; agency_id: number | null; agency: string | null; paid_by: "brand" | "agency"; created_by?: string | null }
export interface Concept {
  id: number; deal_id: number | null; account: string; kind: Kind; title: string; idea: string | null; tag: string | null; inspiration_url: string | null; script: string | null; notes: string | null;
  status: ConceptStatus; status_label?: string; shoot_on: string | null; post_on: string | null; position: number; created_at: string; updated_at: string;
  brand?: string | null; products?: number; reel_url?: string | null;
}
export interface ConceptFull extends Concept { product_ids: number[]; trials: { id: number; url: string | null; day: string | null; note: string | null }[]; reel: { id: number; url: string; posted_at: string; cover: string | null } | null; steps: ConceptStatus[]; moves: ConceptStatus[]; needs_approval: boolean }
export interface HistoryLine { id: number; entity_type: string; entity_id: number; at: string; kind: "system" | "status" | "note"; text: string; files: string[] }
export interface Brand { id: number; slug: string; name: string; number: string | null; instagram: string | null; website: string | null; ad_library: string | null; landing_url: string | null; go_code: string | null; logo: string | null; followers: number | null; coupon: { code: string; offer: string; until?: string } | null; coupon_code: string | null; coupon_offer: string | null; coupon_until: string | null; notes: string | null; target: string | null; deals?: number; products?: number; created_by?: string | null; legal_name?: string | null; address?: string | null; gstin?: string | null; billing_email?: string | null; phone?: string | null; email?: string | null; payment_days?: number | null }
export interface Product { id: number; name: string; brand_id: number | null; brand: string | null; hidden: boolean; visible?: boolean; coupon: { code: string; offer: string; until?: string } | null; links: { label: string | null; url: string; image: string | null; price: string | null }[]; categories: string[]; created_at: string }
export interface Reel { id: number; kind: Kind; ig_code: string | null; url: string; concept_id: number | null; title: string | null; cover: string | null; posted_at: string | null; views: number | null; on_site: boolean; product_ids: number[] }
export interface Earning { id: number; source: "fee" | "product" | "affiliate" | "amazon" | "other"; deal_id: number | null; brand_id: number | null; brand?: string | null; agency_id?: number | null; agency?: string | null; amount: number; label: string | null; earned_on: string; due_on: string | null; status: "pending" | "received" | "cancelled"; received_at: string | null; ref: string | null; batch: string | null; deal_type?: string | null }
export interface CategoryNode { id: string; name: string; emoji: string | null; theme: boolean; keywords: string[]; cover: string | null; sub: CategoryNode[] }
export interface Deliverable { id?: number; kind: "reel" | "post" | "story" | "other"; qty: number; label: string | null; done?: number | boolean; rate?: number | string | null }
export interface DealItem { id?: number; product_id: number | null; name: string | null; url: string | null; worth: number | null; affiliate_url: string | null }
export interface Contact { name: string | null; role: string | null; phone: string | null; email: string | null; instagram?: string | null }
export interface Deal {
  id: number; brand_id: number; status: DealStatus; hold_from: DealStatus | null; type: DealType; source: string | null; package: string | null; fee: number | null; affiliate_pct: number | null;
  requires_approval: number; needs_product: number; product_dispatched_at: string | null; product_received_at: string | null; return_product: number; returned_at: string | null; collab_added_at: string | null;
  shoot_by: string | null; post_by: string | null; payment_due: string | null; brief_script: string | null; brief_rules: string | null; email: string | null; instagram: string | null; message: string | null; notes: string | null;
  show_in_kit: number; kit_views: string | null; pitched_reel_id: number | null; agency_id: number | null; paid_by: "brand" | "agency"; agency_cut: number | null;
  handover_via: "drive" | "whatsapp" | "email" | "instagram" | "not_required" | null; handover_url: string | null; handover_at: string | null; created_at: string; updated_at: string;
}
export interface Agency { id: number; name: string; logo?: string | null; created_by?: string | null; phone?: string | null; email?: string | null; payment_days?: number | null; website: string | null; instagram: string | null; notes: string | null; legal_name?: string | null; address?: string | null; gstin?: string | null; billing_email?: string | null; deals?: number; pocs?: number; created_at: string }
export interface Poc { id: number; brand_id: number | null; agency_id: number | null; name: string; role: string | null; phone: string | null; email: string | null; instagram: string | null; notes: string | null }
export interface DealView { deal: Deal; brand: Brand; agency: Agency | null; stage: Stage; deliverables: Deliverable[]; items: DealItem[]; pocs: Poc[]; poc_options: Poc[]; concepts: Concept[]; earnings: Earning[]; history: HistoryLine[]; agreements: { id: number; token: string; active: number; signed_name: string | null; signed_at: string | null; created_at: string }[] }
export interface Package { id: number; audience: "public" | "private" | "ugc"; name: string; price: string | null; items: string[]; deliverables: Deliverable[]; position: number }
