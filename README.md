# ShubhKaPrateek

shubhkaprateek.com: every product from our reels in one place, plus the media kit, brand report pages, terms signing and
the dashboard we run the business from.

## What's where

| Folder / file | What it is |
|---|---|
| `index.html`, `404.html`, `assets/` | The website (GitHub Pages). `404.html` serves `/product/…`, `/reel/…` and `/go/…` |
| `mediakit.html` | The media kit. `collab.html` and `ugc.html` are copies made by `make ship`, so only edit `mediakit.html` |
| `brand.html`, `terms.html` | A brand's live report page (`/brand/<number>`) and the terms page brands sign (`/terms?t=…`) |
| `assets/js/config.js` | The API address every page uses, and how its data is shaped for the pages |
| `admin/` | The dashboard (shubhkaprateek.com/admin). **Built** from `v2/admin` by `make ship`, so don't edit it by hand |
| `v2/api/` | The API on Cloudflare (TypeScript, Hono, D1). See `v2/DESIGN.md` |
| `v2/admin/` | The dashboard's source (React + Vite) |
| `tools/build.mjs` | Run by `make ship`: website data copy, media kit backup, page copies |

All data lives in the database: products, reels, brands, categories, deals, content, earnings and media kit text.
Edit it in the dashboard; nothing is edited in files.

## Commands

```
make ship m="What you changed"   # commit → build dashboard + site data → push → deploy the API
make deploy-api                  # deploy only the API
make test                        # API tests (rules + every endpoint, on a local database)
```

## First-time setup of the API

`cd v2/api && bash setup.sh` creates the database, deploys and sets the secrets, then copies the data over from the old
database. See `v2/DESIGN.md` → Cutover.
