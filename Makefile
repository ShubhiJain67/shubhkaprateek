# Usage:  make ship m="What you changed"
#   1. saves (commits) your changes   2. pulls   3. builds the dashboard (v2/admin → admin/) and the site's data copy
#   4. pushes to GitHub (site updates in ~1 min)   5. deploys the API (v2/api) to Cloudflare
# One command joined with `\`, so the single `cd` at the top applies to every step; `&&` stops at the first failure.
.PHONY: ship deploy-api test

ship:
	@test -n "$(m)" || { echo "Add a message:  make ship m=\"What you changed\""; exit 1; }
	cd ~/Desktop/shubhkaprateek && \
	git add -A && \
	{ git diff --cached --quiet && echo "Nothing new to commit — just syncing." || git commit -m "$(m)"; } && \
	git pull --no-rebase --no-edit && \
	(cd v2/admin && npm ci --silent && npm run build --silent) && \
	(cd v2/api && npm ci --silent && npx tsc --noEmit && npx wrangler deploy) && \
	node tools/build.mjs && \
	git add -A && \
	{ git diff --cached --quiet || git commit --no-edit -m "Build dashboard + site data"; } && \
	git push && \
	echo "✅ Done. Site updates in about a minute; the API is live now."

deploy-api:
	cd ~/Desktop/shubhkaprateek/v2/api && npm ci --silent && npx tsc --noEmit && npx wrangler deploy

test:
	cd ~/Desktop/shubhkaprateek/v2/api && npm ci --silent && npm test && node --test test/api.test.mjs
