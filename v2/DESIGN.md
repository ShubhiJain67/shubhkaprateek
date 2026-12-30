# ShubhKaPrateek v2 — design

The current system grew card by card. State lives in several places at once (a deal's reel link, its pieces, its
"posted content"), and code keeps them in sync. v2 stores every fact once and works the rest out.

## Rules the whole system follows

1. **One fact, one place.** Nothing is copied to "keep in sync". If two screens show the same thing, they read the same row.
2. **Store what you did, derive what it means.** You record actions: confirmed, shot, posted, paid. "Delivered",
   "late" and "visible on the website" are worked out from them.
3. **Every status change goes through one function per entity** (`move`). It checks the rules, applies all side
   effects in one transaction and writes the history line. There is no other way to change a status.
4. **Every change leaves an Event.** History is one table for every entity.
5. **Pages read aggregates.** The dashboard never stitches entities together itself. Each page has one endpoint that
   returns everything it needs.
6. **Money is stored as integer rupees.** Dates are `YYYY-MM-DD`; moments are ISO UTC.

## Entities

| Entity | Is | Owns / links |
|---|---|---|
| **Brand** | A company we work with or feature | many Deals, many Products, many POCs |
| **Agency** | Brings us brand deals | many POCs, many Deals |
| **POC** | One person at a brand or at an agency (name, role, phone, email) | Brand **or** Agency |
| **Category** | One node of the website's category tree (themes too) | parent Category |
| **Product** | Something we link to and sell | Brand, Categories, Links (variants) |
| **Deal** | One agreement with a brand: paid / barter / UGC / PR | Brand, ≤1 Agency, POCs (its brand's or agency's), Deliverables, Items, Concepts, Earnings, Agreement |
| **Concept** | One piece of content from idea to posted: reel, post or story | Deal (optional), Products, Trial reels |
| **Reel** | Something live on Instagram (kind: reel / post / story) | Concept, Products |
| **Invoice** | A bill to a brand / agency: draft → issued (numbered, frozen) → cancelled; paid is derived | Deal (optional), Lines |
| **Earning** | One line of money: fee, product worth, affiliate, Amazon | Deal / Brand (optional) |
| **Event** | One line of history on any entity, with optional files | entity_type + entity_id |
| Media | A stored image or PDF (logos, covers, note files) | — |
| Package | A priced offer on the media kit (public / private / UGC) | — |
| Setting | Media kit content, terms template, featured products | — |

**Calendar and Today are views**, not entities. They are built from Concept dates, Deal deadlines and Earnings due dates.

## States

### Concept — `move(concept, to, {url})`

```
idea → planned → to_shoot → shot → in_review → approved → posted
                                  └────────(no approval needed)───────┘
any open state → dropped        dropped → idea
```

- `in_review` / `approved` apply only when the concept's Deal has `requires_approval`. Without it, `shot → posted`.
- A **story** may go `planned → posted` directly (no shoot or edit).
- Back one step is always allowed until posted.
- **posted** needs the Instagram URL. It then, in one transaction:
  - creates the **Reel** (reel / post / story) with the concept's products, so they become visible;
  - writes the Event (shown on the concept and on its deal).

### Deal — `move(deal, to)`

You set only these by hand:

```
new → confirmed → closed           new → declined → new           any open → hold → (where it was)
```

The production stage is **worked out**, never stored:

| Shown as | When |
|---|---|
| Waiting for product | confirmed, needs a product, `product_received_at` empty |
| In production | confirmed and an owed Deliverable isn't posted yet (label follows the least-advanced concept: to shoot / shot / in review) |
| Delivered | every Deliverable's quantity is met by posted concepts of that kind |
| Late | `post_by` passed and not delivered |
| Payment due | delivered, fee Earning still pending |

**closed** needs: delivered, and the fee Earning received (or the deal has no fee).

### Product visibility (derived)

A product is visible on the website when:
- it isn't hidden by hand, **and**
- it isn't waiting on content. "Waiting" means it's attached to a concept that isn't posted, and no posted Reel links it yet.

## Agencies

A deal can come through one agency. Per deal: `paid_by` (brand / agency) says who pays us — when the agency pays, the fee's earnings lines carry `agency_id`.
`agency_cut` is the ₹ the agency keeps, stored only when they tell us (empty = not told); the fee stays what we get. Taking the agency off a deal sets it back to paid by brand
and removes the agency's people from it. A deal's POCs must belong to its brand or its agency. (The old per-deal contacts became brand POCs in migration 0003.)

## Invoices

Drafts are edited freely. **Issue** gives the next number in the Indian financial year (`<prefix>/26-27/001`, restarting each April), copies your
business details (Settings → invoice_profile) into the invoice and makes its private link `shubhkaprateek.com/invoice?t=…` (Download PDF = print).
Issued invoices never change: cancel (the number stays used) and copy as a new draft. Paid / part paid / overdue come from the deal's received fee
lines, shared across the deal's issued invoices oldest first. TDS % (optional) lowers the payable amount. "Make invoice" on a deal bills whoever pays
(agency or brand), its POC, one fee line with the deliverables and the posted links in the notes. A draft shows the brand's / agency's saved billing details
(legal name, address, GSTIN, billing email) wherever it leaves them empty, and lists what's missing; issuing is refused until your name, PAN, address, a way to pay
and one priced line are there, and freezes the details it shows. Your details live under 👤 My details (setting `invoice_profile`).

## Conversations (leads)

Every brand / agency chat is a **lead**, recorded as **steps of intent**, not raw messages: who (them / us / note), when, the intent (enquiry, brief, rates asked, rates sent,
counter-offer, agreed, details, product shipped, content sent, feedback, payment, follow-up, declined), a plain-words summary, and the facts pulled out (₹, deliverables,
deadline, product). The inbox job (7:34 AM / PM) writes them from Instagram (only newer steps are taken; a chat that is unread gets a preview-only step that the next run
replaces — hidden, never deleted). You add WhatsApp / email / call steps or notes by hand, and conversations that started outside Instagram.

Worked out, never stored: **ball** — reply needed (they wrote last) / follow-up due (we wrote last, no answer for 3 days, again at 7) / waiting; **stage** — lead / converted
(approved) / declined / not relevant; **facts** (latest ₹, deliverables, deadline, product); **ready to convert** (an "agreed" step, nothing declined after). Approve / Convert
makes the agency, brand, POCs and a New deal carrying the agreed fee, deliverables, post-by and product. The chat shows inside the deal's / brand's / agency's history.
Each job run is logged (`job_runs`) and shown on Today and Conversations. `GET /leads?ball=&stage=`, `GET|POST /leads/:id/steps`, `POST /leads` (manual), `POST /leads/:id/outcome`,
`GET /leads/steps?deal_id=|brand_id=|agency_id=`, `GET|POST /job-runs`.

## Earnings

- **Deal fee**: created when a deal is confirmed (pending, due on `payment_due`). Received = date + transaction ref. This replaces `paid_on` / `txn_id`.
- **Product worth** (barter): one line per Deal Item, earned when the product is received. Not counted when the product goes back to the brand.
- **Affiliate (deal)**: entered by hand, linked to the deal.
- **Amazon**: monthly import of the Associates earnings CSV. Each row is one Earning (source `amazon`), keyed by tracking tag and ASIN. Rows are matched to Products by ASIN in their buy URL. Re-importing the same month replaces that month.

## API (`/api/v1`, JSON, header `X-Passcode`)

**Basic read and write** for each entity: `GET /x` (filters), `GET /x/:id`, `POST /x`, `PATCH /x/:id`, `DELETE /x/:id`.

```
brands  agencies  pocs (?brand_id= | ?agency_id=)  categories (PUT /categories = save the whole tree, POST /categories/:id/cover)  products  deals  concepts
reels  earnings  packages  events (GET ?entity=deal:12)  media (POST upload)
```

**Status changes**:

```
POST /concepts/:id/move     {to, url?, at?}
POST /deals/:id/move        {to}
POST /deals/:id/receive     {at}                 product received → product-worth earnings
POST /earnings/:id/receive  {at, ref}
POST /earnings/import/amazon  multipart CSV, {month}
POST /reels/from-url        {url, product_ids}   a reel that didn't come from a concept
POST /events                {entity, text, at, files[]}
POST /deals/:id/agreement   → private terms link;   public: GET/POST /terms/:token
```

**Combined views**, one per page:

```
GET /views/today                 to shoot · to post · in review · late · payments due · this month's money
GET /views/calendar?from&to      concept shoot / post days, deal post-by, payment due
GET /views/deals?status          list with derived stage, next date, money
GET /views/deals/:id             deal + brand + deliverables progress + concepts + earnings + events + agreement
GET /views/concepts?filter       list with deal badge and next date
GET /views/concepts/:id          concept + deal brief + products + reel + events
GET /views/brands/:id            brand + deals + reels + products + clicks + code copies + earnings
GET /views/earnings?from&to      totals by source / type / month + lines
GET /views/catalogue             products + categories + brands for the editors
```

**Public**, cached and cleared on writes:

```
GET  /public/site       categories, visible products, reels, brands (link + code only), featured
GET  /public/mediakit   packages, best reels, brands worked with, stats
POST /public/enquiry    media kit form → new Deal + Brand (found or created)
POST /public/hit        clicks / views / code copies (analytics)
GET  /go/:code          tracked brand link
GET  /media/:key
```

## Code layout

```
v2/api/                 Cloudflare Worker (TypeScript, Hono, D1)
  migrations/           numbered SQL files — the only way the schema changes
  src/index.ts          routes
  src/db.ts             small typed query helpers
  src/modules/<entity>/ repo.ts (SQL) · service.ts (rules, move) · routes.ts
  src/views/            the combined-view endpoints
  src/migrate-legacy.ts one-time copy from the old database
  test/                 runs against a local D1
v2/admin/               the dashboard (React + Vite + TypeScript), built into /admin by make ship
```

## Cutover (one time)

1. `cd v2/api && bash setup.sh`. It creates the `skp` database and its tables, deploys the API and sets the secrets,
   then copies everything from the old database (`LEGACY` binding, read only). The copy can be re-run: it empties v2 first.
2. `make ship m="Switch to v2"`. The website, media kit, brand pages, terms page and the new dashboard (`/admin`) now read the API.
3. Check the site and the dashboard. Then retire the old Worker: `npx wrangler delete shubhkaprateek-bot`. After that,
   delete `src/migrate-legacy.ts`, its route in `src/index.ts`, and the `LEGACY` block in `wrangler.toml`.
   The old database `skp-stats` can stay as a backup.
