# Assistant knowledge base

Source files for the Nucleus Volt Assistant's knowledge base (table `assistant_knowledge`). Everything the
assistant is "trained" on is built from tracked files and live organisation data by
`src/server/ai/nucleus/knowledge-sync.ts`; nothing is read from untracked folders.

| Knowledge | Source | Read when |
| :--- | :--- | :--- |
| Guides (leave, attendance, payroll, approvals, statutory compliance, performance, integrations, people records, organisation, using the assistant) | `kb/guides/*.md` (this folder) | CLI and setup |
| Screens and menus | `src/config/ui/navigation.catalog.json` | CLI and setup |
| Registers and their forms | `src/config/ui/lib.operational-module-registry.json` | CLI and setup |
| Assistant actions | `src/lib/ai/nucleus-catalog.ts` | CLI and setup |
| Assistant tools | `src/lib/ai/nucleus-tools.ts` | CLI, setup and the daily job |
| Report catalogue | `src/lib/ai/report-catalog.ts` | CLI, setup and the daily job |
| Feature map: every module, sub-module and feature | `src/lib/entitlements/catalog.ts` | CLI, setup and the daily job |
| Per organisation: structure, custom fields, leave types, module settings | the database | CLI, setup and the daily job |

## Adding a guide

1. Add a Markdown file to `kb/guides/` with one `#` title and `##` sections. Write rules as plain statements; no
   secrets, names of real people or tenant identifiers.
2. Register it in `GUIDE_FILES` in `src/server/ai/nucleus/knowledge-sync.ts` with the module it belongs to.
3. Run the sync.

## Syncing

```bash
npx tsx scripts/ai/ingest-knowledge.ts            # report what would change
npx tsx scripts/ai/ingest-knowledge.ts --apply    # write (embeds when the embedding key is configured)
```

The daily job (`knowledge.sync`, queued by the cron tick) refreshes the organisation data and the code-built
entries. Guides, screens and registers change only with a deploy, so run the command above after one.
