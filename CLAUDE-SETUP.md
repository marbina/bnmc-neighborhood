# Claude guide, release 0.3.0

No SQL changes are needed after community migration 009. This update adds an optional Claude-powered search to the existing chat. The current guide continues to work without a key. This is a read-only search assistant: it cannot submit, approve, publish, edit, or access private reports or accounts.

## Deployment (run these yourself)

From Terminal on your Mac:

```bash
scp "$HOME/Downloads/bnmc/bnmc-claude-update-0.3.zip" root@159.203.143.149:/tmp/
ssh root@159.203.143.149
```

On the droplet, edit the existing environment file. Preserve its existing Supabase, Mailgun and other settings:

```bash
nano /opt/bnmc/staging.env
```

Add these settings, replacing only the placeholder key:

```dotenv
ANTHROPIC_API_KEY=YOUR_ANTHROPIC_API_KEY
ANTHROPIC_MODEL=claude-haiku-5-5
CHAT_DAILY_REQUEST_LIMIT=200
CHAT_REQUESTS_PER_MINUTE=6
CHAT_TRUST_PROXY=true
```

Save with Control+O, Enter, and exit with Control+X. Do not share the key or paste it in chat. The key belongs only in this server file, never in public JavaScript, WordPress, a ZIP, or Git. For local development use `.env` with `npm start` instead.

`CHAT_TRUST_PROXY=true` is appropriate only for the existing single Nginx proxy and loopback-bound Docker port. It uses the last address added to X-Forwarded-For. Leave false if those conditions change; visitors will then share a rate limit behind the proxy.

Then, still on the droplet:

```bash
chmod 600 /opt/bnmc/staging.env
python3 -m zipfile -e /tmp/bnmc-claude-update-0.3.zip /opt/bnmc/claude-0.3
python3 /opt/bnmc/claude-0.3/bnmc/scripts/install-community.py
curl -fsS https://159-203-143-149.sslip.io/api/config
```

Expected: `release_version` is `0.3.0` and `chat.enabled` is `true`. Missing/blank key leaves chat disabled. Editing the file alone does not change the running container; the installer recreates it with the updated environment. You can deploy without a key and enable it later by recreating the container using a reviewed deployment procedure; do not blindly rerun this installer after success, because its source guard deliberately expects 0.2.0.

The installer checks running source against the previously verified 0.2.0 release, verifies database columns, checks a candidate before replacement, and retains the old container. It prints rollback commands. Those are instructions to save, not commands to run after success. It does not change Nginx, firewall, SSH, or the database. A failed startup restores the old container. A key/model/provider issue falls back at the chat interface; it does not fail application health.

## Test after deployment

Open https://159-203-143-149.sslip.io/ and https://bnmc.org/around-bnmc/ and refresh with Command+Shift+R. The chat disclosure should say it uses Claude and sends chat text to Anthropic.

Try “Apartments under $1500”, then “Only furnished ones”, then “Show the cheapest options”. Try a named campus building and a walking time, and weekend events. Results depend on your actual approved listings; no results may be correct. Click a result to open its details and center the map. “New conversation” clears memory. Verify a known expired/unpublished listing never appears. Do not use private or medical information in test messages.

## Design and limits

- One Anthropic Messages API call per accepted message, forced to a single validated search tool. No model-generated prices or listing cards. The backend constructs answers from database results. This intentionally favors grounded searches over free-form general answers.
- Model receives limited conversation text and campus building names/IDs. Listing descriptions, account tokens, reports, approval notes and database keys are not sent to Anthropic.
- Backend reads only public listings using the publishable key and anonymous database permissions, without forwarding visitor authorization. Expired, unpublished, replaced and out-of-radius results are excluded again in code. Search covers up to the newest 1,000 listings and returns at most four cards.
- Radius follows the visitor's current page selection (0.3, 1 or 3 miles); direct API requests default to 1 mile. Walking estimates use the selected origin. Accessibility and amenities are contributor-reported; unknown is not a positive claim. No live parking occupancy or live landlord availability feed.
- Recent conversation stays in page memory only, is sent with follow-ups, and is cleared by reload or New conversation. It is not saved in localStorage or this application's database. Anthropic processes the sent text under your API account's applicable settings and terms.
- Defaults: 6 requests per minute per client, 200 requests per UTC day across this application process, 3 concurrent AI requests, 1,000 characters per message, bounded history, 800 output tokens, 20-second provider timeout. Provider failures and rate limits offer a button to use the existing regular guide. Conversation continuity is limited in that fallback.
- Counters are in memory and reset on restart; multiple processes have separate counters. These are usage guards, not a guaranteed dollar spending cap. Set an appropriate provider-side spending limit as well. Anonymous bots can consume this allowance; authentication or persistent shared quotas can be added later.
- No new runtime dependency. Native Node fetch calls `https://api.anthropic.com/v1/messages`, with a server-only key, configurable model and API version `2026-10-21`.

References: [Messages API](https://platform.claude.com/docs/en/api/messages/create), [tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview), [model IDs](https://platform.claude.com/docs/en/models/overview).

## Validation

Automated checks cover grounded results, visibility and expiry, malformed tool output, unsafe history roles, provider failures, usage limits, anonymous reads, origin rejection, private endpoint protection, chat follow-ups, reset, fallback, and safe text rendering. Existing community, approval, database, email and media checks also run.

No paid Anthropic call or real browser visual check was performed while building this release. After you add the key and deploy, confirm your chosen model and account work with a short live chat request.
