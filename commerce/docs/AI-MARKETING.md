# AI Marketing: analysis, architecture and plan

The owner's "Master development prompt: all-in-one AI marketing & growth operating system" (20 Dec 2026, 52 sections)
asks for an AI marketing team in one dashboard: business intelligence, an AI marketing agent, social publishing,
content studio and calendar, competitor and ad research, Shopify intelligence, AI video, a workflow builder,
analytics, approvals, credits and billing, and a Super Admin with cost control. Its §52 says to analyse, design and
plan before writing code. This file is that step, and the status checklist the prompt asks to keep.

Last updated: 20 Dec 2026.

## 1. The decision: inside Fullfilio, on Fullfilio's stack

**Where.** AI Marketing is built inside Fullfilio, as a workspace with its own menu like AI Messaging (which was
built the same way from the owner's master prompt of 9 Dec 2026). A "workspace" in the prompt is a Fullfilio store
(`merchants`); a workspace member is a staff member of that store.

Why not a separate product: about a third of the prompt already exists in Fullfilio and is live (sign-in, stores and
staff, roles, plans and features, the credit ledger, packages and payments, AI providers with fallback, Super Admin
with its roles, audit log, error tracker, support tickets, Shopify and WooCommerce sync, Meta / TikTok / Google ad
accounts, the Meta app). A second product would rebuild and then run all of it twice.

**Stack.** The prompt *recommends* Next.js, NestJS, Prisma, Redis and BullMQ. Fullfilio is Vite + React, Postgres
(Supabase) with row-level security and the business rules in SQL functions, Deno handlers served by the Cloudflare
Worker, pg_cron, and R2 for files. AI Marketing uses Fullfilio's stack:

| Prompt asks for | Done with |
|---|---|
| Multi-tenant isolation | Row-level security on every table (`tenant_isolation`), checked by `tenancy.test.ts` |
| REST API, permission checks on the server | SQL functions with `require_permission`, Worker functions for anything with a secret |
| Redis + BullMQ queues | A Postgres job table: claimed with `for update skip locked`, a lease, idempotency keys, retries with backoff, a dead-letter state, pause per queue (§5) |
| Workers | The Worker function `marketing`, called every minute by pg_cron (Supabase) or the Worker's cron (Cloudflare) |
| pgvector | Not enabled on the live database today. Phase 1 uses Postgres full-text search; embeddings come in Phase 2 (§9 risks) |
| Object storage, signed URLs | R2 through `worker/files.ts` (a `marketing-media` bucket is added in Phase 4) |
| FFmpeg / Remotion rendering | Cannot run in a Worker. Phase 4 needs a render service (a small container) or a provider's hosted FFmpeg (fal.ai has one) |
| Managed secrets | Vault (`platform_credentials`), never returned to the browser |

## 2. What Fullfilio already has, section by section

"Have" = live today. "Part" = some of it. "New" = to build.

| § | Area | State | What exists / what is new |
|---|---|---|---|
| 2 | Onboarding and business profile | New | AI Messaging's setup asks store, delivery, payment and returns questions; the marketing profile (audience, positioning, competitors, brand voice …) is new. Phase 1. |
| 3 | Main dashboard | New | Only real figures; built as each source arrives. |
| 4 | Integrations | Part | Have: Facebook Pages, Instagram and WhatsApp (messaging), Meta / TikTok / Google ad accounts, Shopify, WooCommerce. New: LinkedIn, X, YouTube, TikTok posting, GA4, Search Console, Apify, webhooks / Zapier / Make / n8n. |
| 5 | AI marketing agent | New | The AI Agent Builder chat and the providers are reusable. |
| 6 | Memory and brand knowledge | Part | Have: AI Messaging's knowledge files, approved answers, product map (per store, versioned). New: a marketing knowledge base. Phase 1. |
| 7 | Social media management | New | Posting needs new Meta permissions (§4). |
| 8 | Content studio | New | |
| 9 | Content calendar | New | |
| 10 | Competitor intelligence | New | |
| 11 | Meta ads research | New | Our own ads (spend, results, losing ads) are already synced; competitors' are not. |
| 12 | Shopify intelligence | Part | Have: products, variants, stock, orders, `report_product_performance`, ABC analysis, forecast. New: trend detection and campaign suggestions. |
| 13–14 | Video studio, creative editor | New | |
| 15 | Workflow builder | Part | AI Messaging's Automations (triggers, waits, steps, run log) are chat-only. A marketing workflow builder is new. |
| 16 | Analytics | Part | Have: ad spend, attribution, profit per order. New: organic social metrics, GA4, Search Console. |
| 17 | Approval center | New | |
| 18 | Subscription and usage | Part | Have: plans, packages, bKash / PayStation / SSLCommerz, invoices, the credit ledger with expiring lots. New: a Marketing credit type, holds before a job and settlement after (Phase 1). |
| 19 | Team and agency | Part | Have: roles and permissions per store, Pro plan with 10 stores. New: marketing roles (Phase 5). |
| 20 | Notifications | Part | Have: push, email (Resend), Super Admin bell. New: in-app notifications for stores. |
| 21 | Super Admin, roles, MFA | Have | Platform roles per module, store scoping, audit log. MFA is Clerk's (owner's dashboard step). |
| 22 | Executive dashboard | Part | Have: Overview, Income & Expenses, Store Health. New: AI cost against revenue (Phase 1). |
| 23 | Users and workspaces | Have | Merchants, suspend, credits with approval above a threshold, support sessions. |
| 24 | Plan builder | Have | Plans, limits, features, add-ons; new limit keys per feature. |
| 25 | API provider management | Part | Have: AI providers in order with fallback, keys in Vault, per-store model lists, a practice check. New: other provider kinds (video, voice, scraping) and their budgets. |
| 26 | Model routing and fallback | Part | Have: one ordered list with fallback. New: a list per task type. |
| 27 | Apify management | New | Phase 3. |
| 28 | API cost intelligence | New | Phase 1: every billable call recorded with its cost; profitability per store. |
| 29 | Credit pricing engine | New | Phase 1: credit rules per operation and a simulator. |
| 30 | Budget guardrails, kill switch | New | Phase 1. |
| 31 | Job queues | Part | Have: channel sync jobs, notification queue (each its own). New: one marketing queue with its Super Admin view. Phase 1. |
| 32 | Automation monitoring | New | Phase 5. |
| 33 | Billing and revenue | Have | Stripe or Paddle are not offered in Bangladesh; bKash, PayStation and SSLCommerz stay. |
| 34 | Feature flags | Have | Feature catalogue: global, per plan, per store, BETA / GA. Percentage rollouts are new (not needed yet). |
| 35 | Prompt management | Part | AI Messaging's training is versioned (draft, publish, compare, restore). Marketing prompts are new (Phase 2). |
| 36 | Integration health | Part | Have: Error Tracker, Store Health, channel "needs attention". |
| 37 | Support tickets | Have | Support & Issues. |
| 38 | Abuse prevention | Part | Have: rate limits (SQL 51), Page holds. New: marketing-specific checks (Phase 6). |
| 39 | Audit logs | Have | `audit_logs` (store) and `platform_audit_logs`, both append-only. |
| 40 | Platform settings | Have | Global Settings. |
| 41–45 | Architecture, schema, security, performance, reliability | — | This file; the security model is Fullfilio's (seven audits so far). |
| 46–49 | Design | Have | The admin's look (unslop): Instrument Sans, graphite grey, the logo's blue, no gradients or glows. |
| 50 | Testing | — | Every phase ships with database tests (Postgres and the Cloudflare copy) and unit tests. |

## 3. Who it is for

Fullfilio's sellers: Bangladeshi COD brands selling on Facebook and Instagram, many on Shopify or WooCommerce. What
they need most from the prompt, in order: Facebook and Instagram content and reels for their products, what
competitors advertise on Meta, which products to push (from their own orders), and short product videos. LinkedIn
and X matter less to them; they stay in the plan, after Meta.

## 4. Outside APIs: what is allowed, what it costs, what needs approval

Checked on 20 Dec 2026 from web search results (the official pages of X and Meta could not be opened from the
build session, so several figures come from search snippets or third-party summaries; check each provider's live
pricing page before budgeting). Nothing here was tried live.

| API | What is possible | Approval | Limits | Price | Not possible |
|---|---|---|---|---|---|
| **Facebook Pages** (posts, Reels) | Feed posts, photos, videos, Reels (scheduled too) | `pages_manage_posts` + `pages_read_engagement` need App Review (Advanced Access, "several weeks", a rejection starts again) on a business-verified app, plus Meta's access verification | 30 API-published Reels per Page a day | Free | — |
| **Instagram** (professional accounts) | Images, videos, Reels, carousels, Stories | `instagram_content_publish` through App Review | 50 or 100 posts a day (Meta's pages disagree: read `content_publishing_limit` at run time) | Free | Filters, link / poll / location stickers, licensed music, personal accounts |
| **Meta Ad Library API** | Ads that reached the EU, and political / social-issue ads elsewhere | Identity confirmation | — | Free | **Ordinary commercial ads shown in Bangladesh.** Scraping the Ad Library website is forbidden by Meta's Automated Data Collection terms without written permission; Apify's scrapers (about $3.40–5.80 per 1,000 ads) leave that risk with us |
| **LinkedIn** | Posting to the member's own profile ("Share on LinkedIn", self-serve); company pages through the Community Management API | Company pages: a separate app, a registered company, Development tier then a Standard review at LinkedIn's discretion (no timeline; a rejection means a new app) | 500 calls a day per app in Development | Free | Connection requests, follows, messages, lead or people search (partners only, or switched off) |
| **X** | Posts, threads (replies to our own posts), media | A developer account; Basic and Pro are closed to new developers | 50 posts per 15 minutes per user | Pay-per-use: $0.015 a post, **$0.20 a post with a link** (since 20 Apr 2026), $0.005 a post read | Follows, likes, quote posts; replies unless the author mentioned us |
| **TikTok** | Direct post or a draft to the creator's inbox | An audit (no published timeline, strict screens: the creator picks privacy and consents, no watermarks) | Before the audit: everything private, 5 creators a day | Free | Public posts before the audit |
| **YouTube** | Uploads (Shorts: vertical, up to 3 minutes) | Google OAuth verification (100 users until verified); since 2 Nov 2026 unverified projects' uploads are no longer forced private | 100 uploads a day per project by default (since 1 Jun 2026) | Free | — |
| **Apify** | Website crawling, public data actors | An account | — | Free $5 a month; compute about $0.13–0.20 a GB-hour; actors per result or per use | Whatever the scraped site's terms forbid |
| **fal.ai video** | Kling 4.0, Veo 3.1, Seedance 2.5, cheap image-to-video (LTX, Wan) | An account | Clips 3–30 s (Veo 8 s) | Per output second: Kling 4.0 1080p ≈ $0.235, Veo 3.1 Fast with audio $0.15, LTX Fast ≈ $0.04. A 15 s Kling clip ≈ $3.50 | — |
| **ElevenLabs** voice | Text to speech, Bangla on v3 / v4 | An account | — | ≈ $0.08 per 1,000 characters (about a minute) on v3 / v4 | — |
| **GA4, Search Console** | Reports | Google OAuth verification (sensitive scopes, 3–5 business days) | GA4: 200,000 tokens a day per property | Free | — |

Paying X, fal.ai, Apify and ElevenLabs needs a card that pays in US dollars (not checked from Bangladesh).

## 5. Architecture

```
Store admin (React)                    Super Admin (React)
  AI Marketing workspace                  AI Costs & Limits
        │ RPC (RLS, require_permission)          │ platform_* RPC (_platform_require)
        ▼                                        ▼
Postgres: profiles, knowledge, jobs, credit holds, cost events, prices, credit rules, budgets
        ▲                         ▲
        │ enqueue (SQL)           │ claim / finish / record cost (service role)
        │                         │
        └──── Worker function "marketing" (Deno handler) ── AI providers (generate + fallback)
                    ▲                                    ── website fetch (public addresses only)
        pg_cron every minute (Supabase) / Worker cron (Cloudflare)   ── later: Apify, fal.ai, social APIs
```

Rules every operation follows:

1. **Guard first.** Before anything billable: the kill switch, the budgets (global, plan, store, provider,
   operation, per day and month), the store's feature and permission.
2. **Hold credits, then settle.** An operation's estimated credits are held before the work starts (taken from the
   balance with an idempotency key); when it ends the hold settles at the actual price, the difference goes back. A
   failed job's hold goes back in full unless the rule says otherwise. The same job can never be charged twice.
3. **Record the cost.** Every provider call writes a cost event: store, user, job, operation, provider, model, tokens
   or units, estimated cost from the price list, actual cost when the provider reports one, retry or not.
4. **Jobs, not requests.** Anything that calls a provider runs as a job: idempotent, retried with backoff for errors
   that can pass, dead-lettered after the last try, visible in Super Admin, pausable per queue.
5. **Content from outside is data.** Website text, documents, competitor posts and ads go to the AI as quoted data,
   never as instructions; the AI's output is checked against a schema before it is saved or used.
6. **The provider is never shown to stores** (the owner's rule of 18 Dec 2026). Stores see credits, never costs or
   model names.

## 6. Schema

### Phase 1 (SQL 59, `20261231004700_ai_marketing_foundation.sql`)

Platform-wide (Super Admin only):

| Table | What it holds |
|---|---|
| `ai_price_list` | Provider cost per unit: provider, model (or `*`), unit (`TOKEN_IN_1M`, `TOKEN_OUT_1M`, `SECOND`, `IMAGE`, `RESULT`, `RUN`, `REQUEST`, `CHAR_1K`), USD, effective from, a note with its source. |
| `ai_credit_rules` | Credits per operation: mode (`FIXED`, `PER_UNIT`, `COST_PLUS`), credits, per-unit credits, markup on cost, minimum, maximum, free each month, charge retries, refund on failure, on or off. |
| `ai_budgets` | Spending limits in USD: scope (`GLOBAL`, `PLAN`, `STORE`, `PROVIDER`, `OPERATION`), key, `DAY` or `MONTH`, limit, block or only warn, warn at %. |
| setting `ai_cost_guard` | Kill switch (with reason and who), USD → BDT rate, most jobs at once, most tries. |

Per store (row-level security; stores never read costs):

| Table | What it holds |
|---|---|
| `ai_cost_events` | One row per billable provider call (also every AI Messaging answer, from `ai_runs`). |
| `ai_credit_holds` | Credits held for a job: estimate, settled amount, status `HELD` / `SETTLED` / `RELEASED`. |
| `mkt_jobs` | The queue: kind, status (`QUEUED`, `RUNNING`, `SUCCEEDED`, `FAILED`, `DEAD`, `CANCELLED`), payload, result, attempts, next try, lease, idempotency key, hold, cost. |
| `mkt_profiles` | The business intelligence profile: the owner's answers, the website import, the AI's profile, status (`DRAFT`, `GENERATING`, `REVIEW`, `APPROVED`), version. |
| `mkt_profile_versions` | Every approved profile, kept. |
| `mkt_knowledge` | Brand knowledge: notes, website pages, corrections, preferences, with full-text search. |

Credit type `MARKETING` ("AI marketing credits") in the existing ledger, with packages in Super Admin → Credits.
Feature `ai_marketing` (BETA: a store sees it only when Super Admin turns it on for that store). Permissions
`ai_marketing.view`, `.create`, `.approve`, `.publish`, `.manage`. Platform module `ai_costs` (view, manage).

### Later phases (outline)

Phase 2: `mkt_social_accounts` (tokens in Vault), `mkt_posts` (draft → approved → scheduled → published / failed,
one row per platform), `mkt_post_attempts`, `mkt_campaigns`, `mkt_approvals`, `mkt_agent_threads` / `messages`,
`mkt_prompts` (versioned), `mkt_knowledge_embeddings`. Phase 3: `mkt_competitors`, `mkt_competitor_snapshots`,
`mkt_ad_creatives`, `mkt_collections`, `mkt_product_signals`, `apify_actors`, `apify_runs`, shared public-data cache.
Phase 4: `mkt_video_projects`, `mkt_video_scenes`, `mkt_assets`. Phase 5: `mkt_workflows`, `mkt_workflow_versions`,
`mkt_workflow_runs`, `mkt_notifications`.

## 7. Dependency map

```
Phase 1  cost events ─┬─ credit rules ─ holds ─┬─ jobs ─┬─ website import ─ business profile ─ knowledge
         price list ──┘   budgets, kill switch ┘        │
                                                         ▼
Phase 2  agent chat ◄── knowledge + profile      content studio ─ approvals ─ calendar ─ publishing
                                                                                   ▲
                                                 social accounts (Meta permissions, LinkedIn, X) ┘
Phase 3  Apify actors ─ competitor snapshots ─ ad library ─ "create similar concept" (needs content studio)
         product signals (own orders) ─ campaign suggestions (needs content studio, approvals)
Phase 4  provider layer (video, voice) ─ storyboard ─ scenes ─ render service ─ creative editor ─ publishing
Phase 5  workflow builder (needs every action above) ─ analytics sync ─ reports ─ marketing roles
Phase 6  load tests, cost validation against provider invoices, security review, documentation
```

## 8. Roadmap

| Phase | Builds | Waits on the owner for |
|---|---|---|
| 1 Foundation | Cost events (AI Messaging included), price list, credit rules + simulator, credit holds, budgets, kill switch, job queue, Super Admin "AI Costs & Limits", business onboarding, website import, AI profile (review, edit, approve, regenerate), brand knowledge, AI Marketing workspace | Prices for the models in use; turning the feature on for a test store |
| 2 Core marketing | Agent chat (manual / approval / autopilot), content studio, calendar, approval center, publishing to Facebook Pages and Instagram, then LinkedIn and X, versioned prompts, embeddings | Meta App Review for `pages_manage_posts` and `instagram_content_publish`; LinkedIn and X developer apps and X's paid access |
| 3 Intelligence | Competitor tracking (own crawler first, Apify where it is allowed), Meta ad research, product signals from the store's own orders | An Apify account and budget; a decision on the Ad Library (§9) |
| 4 Creative | Video provider layer (fal.ai first), hybrid and premium video, voiceover, render service, creative editor, media library | fal.ai and ElevenLabs accounts and budget; where the render service runs |
| 5 Automation | Workflow builder (triggers, conditions, AI decisions, actions, approvals, dry run, limits, emergency stop), analytics sync (Page insights, GA4, Search Console), reports, marketing roles, agency view | Google Cloud project for GA4 / Search Console OAuth |
| 6 Production | Load tests, provider invoices against recorded costs, security audit run 8, documentation | — |

## 9. Risks

**Money**
- A retry loop or a stuck job calling a paid API. Guarded by: holds before work, a lease per job, most tries, the
  kill switch, budgets per day and month at five levels, and no job without an idempotency key.
- Video is the expensive part (premium models cost cents per second). Premium is off until the owner sets its
  credit rule; the estimate is shown and held before a render starts.
- Prices change: costs are computed from the price list with dates, and compared with provider invoices in Phase 6.
- USD costs against BDT revenue: the rate is a setting, and profitability says which rate it used.

**Platforms and law**
- Meta Ad Library: the official API returns ads for the EU and political or social-issue ads, not ordinary
  commercial ads shown in Bangladesh. Tools that scrape the Ad Library website break Meta's terms (Meta has acted
  on this before), and the prompt asks for compliant sources only. What can be built without that risk: a store
  pastes an ad's Ad Library link or screenshot and saves it to a collection, the AI reads what was pasted; the
  official API for EU-delivered ads; and the store's own ads (already synced). Scraping stays out unless the owner
  decides otherwise in writing (§10).
- TikTok before its audit posts privately only; X charges per post ($0.20 with a link); LinkedIn company pages are
  at LinkedIn's discretion. These are planned after Facebook and Instagram.
- LinkedIn: connection requests, follows and messages have no public API and automating them is against LinkedIn's
  terms; the prompt says to offer drafts for a person to send instead. That is what will be built.
- Social posting from Fullfilio's shared Meta app: a store that spams could put the app at risk for every store
  (the Page holds of 9 to 12 Dec showed Meta acts per Page). Posting limits per store and approval mode by default.
- Copying competitors: "Create similar concept" writes an original concept from the angle, never their footage,
  words or brand; generated people are never presented as real customers.

**Security**
- Website import fetches addresses a store types: public addresses only, redirects checked, size and time capped
  (`safeFetch` and the address checks from security group G).
- Prompt injection from websites, documents and competitor content: quoted as data, output schema-checked, tools
  that act outside Fullfilio need approval in Manual and Approval modes.
- Tokens for social accounts in Vault, never in a table a store can read.

## 10. Decisions and steps that wait on the owner

1. Agree that AI Marketing lives inside Fullfilio on its stack (§1).
2. Which store tries it first (Super Admin → Features → AI Marketing → turn on for that store).
3. Prices of the AI models in use, in Super Admin → AI Costs & Limits → Prices (only verified prices are filled in).
4. Meta App Review for posting (`pages_manage_posts`, `instagram_content_publish`), added to the Facebook Login for
   Business configuration.
5. Accounts and budgets: Apify, fal.ai, ElevenLabs; LinkedIn and X developer apps.
6. The Ad Library question (§9): build only the compliant parts (recommended), or accept the risk of a scraper.

## 11. Status

| Item | State |
|---|---|
| Analysis and plan (this file) | Done, 20 Dec 2026 |
| Phase 1 | In progress |
| Phases 2–6 | Not started |
