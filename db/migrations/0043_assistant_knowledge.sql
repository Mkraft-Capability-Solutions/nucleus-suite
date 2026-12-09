-- 0043: Nucleus Assistant knowledge base (hybrid vector + keyword search).
-- One table, four buckets: UI_SCREEN, ACTION_SCHEMA, COMPANY_POLICY, FEATURE_GUIDE.
-- tenant_id NULL = platform knowledge visible to every tenant; otherwise the tenant's own policy.
-- allowed_roles is pre-filtered in SQL ('*' = every signed-in member), so a role never even
-- retrieves chunks it may not see. RLS repeats the tenant rule as the backstop.
-- pgvector is used when the server offers it (Neon does); without it the table still serves keyword search.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector;
  ELSE
    RAISE NOTICE 'pgvector is not available: assistant_knowledge will use keyword search only';
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS assistant_knowledge (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES tenants(id) ON DELETE CASCADE,
  doc_type text NOT NULL CHECK (doc_type IN ('UI_SCREEN', 'ACTION_SCHEMA', 'COMPANY_POLICY', 'FEATURE_GUIDE')),
  module text NOT NULL,
  allowed_roles text[] NOT NULL DEFAULT ARRAY['*'],
  route_path text,
  title text NOT NULL,
  content text NOT NULL CHECK (length(content) BETWEEN 1 AND 8000),
  structured_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  source_key text NOT NULL,
  content_hash text NOT NULL,
  embedding_model text,
  fts_tokens tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(title, '') || ' ' || coalesce(content, ''))) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS assistant_knowledge_source_uq ON assistant_knowledge (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), source_key);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS assistant_knowledge_scope_idx ON assistant_knowledge (tenant_id, doc_type, module);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS assistant_knowledge_roles_idx ON assistant_knowledge USING gin (allowed_roles);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS assistant_knowledge_fts_idx ON assistant_knowledge USING gin (fts_tokens);
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    EXECUTE 'ALTER TABLE assistant_knowledge ADD COLUMN IF NOT EXISTS embedding vector(768)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS assistant_knowledge_embedding_idx ON assistant_knowledge USING hnsw (embedding vector_cosine_ops)';
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE assistant_knowledge ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE assistant_knowledge FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'assistant_knowledge' AND policyname = 'assistant_knowledge_read') THEN
    CREATE POLICY assistant_knowledge_read ON assistant_knowledge FOR SELECT
      USING (tenant_id IS NULL OR app.current_tenant_is_authorized(tenant_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'assistant_knowledge' AND policyname = 'assistant_knowledge_tenant_write') THEN
    CREATE POLICY assistant_knowledge_tenant_write ON assistant_knowledge FOR ALL
      USING (tenant_id IS NOT NULL AND app.current_tenant_is_authorized(tenant_id))
      WITH CHECK (tenant_id IS NOT NULL AND app.current_tenant_is_authorized(tenant_id));
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON assistant_knowledge TO app_runtime;
  END IF;
END $$;
