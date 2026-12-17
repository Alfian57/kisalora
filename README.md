# Kisalora

Kisalora is a bilingual creative universe studio for aspiring AI creators, independent storytellers, and hobbyists. It helps people design original characters and worlds, organize creative assets, plan stories, and turn approved references into images, video, and voice. The product is a guided creative workspace, not just a prompt-to-image tool.

The product and engineering documents in [`docs/kisaloka/`](docs/kisaloka/) are the agreed planning baseline. They describe proposed behavior and launch assumptions; they do not prove that those features are implemented or that provider, pricing, or capacity assumptions are validated. If requirements conflict, raise the conflict before implementation and update the authoritative document only after an owner decision.

## Getting started

This repository uses Bun. Install dependencies and start the development server with:

```bash
bun install
bun run dev
```

The current app is a Next.js App Router project. Check `package.json` for the available scripts and installed dependency versions.

## Project documents

| Document | Purpose |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Agent instructions and non-negotiable project constraints |
| [`docs/kisaloka/01-product-business.md`](docs/kisaloka/01-product-business.md) | Product definition, audience, and value proposition |
| [`docs/kisaloka/02-brand-design-system.md`](docs/kisaloka/02-brand-design-system.md) | Approved identity, palette, and visual direction |
| [`docs/kisaloka/03-functional-requirements.md`](docs/kisaloka/03-functional-requirements.md) | Product journeys and feature requirements |
| [`docs/kisaloka/04-ux-ui-spec.md`](docs/kisaloka/04-ux-ui-spec.md) | Routes, layouts, and interface behavior |
| [`docs/kisaloka/05-plans-pricing-credits.md`](docs/kisaloka/05-plans-pricing-credits.md) | Proposed plans, entitlements, quotas, and credit amounts |
| [`docs/kisaloka/06-ai-generation-continuity.md`](docs/kisaloka/06-ai-generation-continuity.md) | Provider adapters, generation, and continuity |
| [`docs/kisaloka/07-technical-architecture.md`](docs/kisaloka/07-technical-architecture.md) | Application architecture and implementation patterns |
| [`docs/kisaloka/08-database-schema.md`](docs/kisaloka/08-database-schema.md) | Conceptual relational schema |
| [`docs/kisaloka/09-api-contracts.md`](docs/kisaloka/09-api-contracts.md) | REST API contracts |
| [`docs/kisaloka/10-storage-media-rendering.md`](docs/kisaloka/10-storage-media-rendering.md) | Private file storage, media processing, and export |
| [`docs/kisaloka/11-billing-credit-ledger.md`](docs/kisaloka/11-billing-credit-ledger.md) | Billing, credit ledger, and reconciliation |
| [`docs/kisaloka/12-deployment-backup-restore.md`](docs/kisaloka/12-deployment-backup-restore.md) | Deployment, operations, backup, and restore |
| [`docs/kisaloka/13-security-testing.md`](docs/kisaloka/13-security-testing.md) | Security, privacy, and quality gates |
| [`docs/kisaloka/14-implementation-roadmap.md`](docs/kisaloka/14-implementation-roadmap.md) | Milestones and definitions of done |
| [`docs/kisaloka/15-assets-and-design-references.md`](docs/kisaloka/15-assets-and-design-references.md) | Visual reference manifest and usage guidance |
| [`docs/kisaloka/16-source-and-decision-log.md`](docs/kisaloka/16-source-and-decision-log.md) | Accepted decisions, assumptions, and open launch validations |
| [`docs/README.md`](docs/README.md) | Repository engineering and application guidelines |

Visual references and fictional demo assets are under [`docs/assets/`](docs/assets/). Treat mockups as layout guidance, not screenshots or proof of working features. Use the approved logo and build responsive, interactive UI with real components.

## Implementation principles

- Work in small roadmap milestones; do not attempt an unreviewed one-shot implementation.
- Use deterministic mock providers by default in development and tests. Clearly label mock output.
- Keep AI and billing credentials server-side. Do not make paid provider calls, create real checkouts, or deploy without explicit owner authorization.
- Treat the pricing, provider, capacity, and business figures in the specs as assumptions until validated.
