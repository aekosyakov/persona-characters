# Supabase + Docker Architecture

## Local Development (Docker)

When you run `supabase start`, it spins up ~12 Docker containers:

| Container              | Purpose                                                  |
| ---------------------- | -------------------------------------------------------- |
| `supabase-db`          | PostgreSQL 17 database                                   |
| `supabase-auth`        | GoTrue auth server                                       |
| `supabase-rest`        | PostgREST API (auto-generates REST from schema)          |
| `supabase-realtime`    | WebSocket subscriptions                                  |
| `supabase-storage`     | File storage (S3-compatible)                             |
| `supabase-edge-runtime`| Deno 2 runtime for Edge Functions                        |
| `supabase-studio`      | Web dashboard (`http://127.0.0.1:54323`)                 |
| `supabase-meta`        | Metadata/migrations tracker                              |
| `supabase-kong`        | API gateway (routes all requests through port 54321)     |
| `supabase-analytics`   | Log analytics (postgres backend)                         |
| `supabase-vector`      | Log collection (routes logs to analytics)                |
| `supabase-inbucket`    | Local email testing server (`http://127.0.0.1:54324`)    |

Disabled in `config.toml` (not started):

| Container           | Why Disabled                                                                       |
| ------------------- | ---------------------------------------------------------------------------------- |
| `supabase-pooler`   | PgBouncer — not needed for local dev (`db.pooler.enabled = false`)                 |
| `supabase-imgproxy` | Image transformation — requires Pro plan (`storage.image_transformation` commented out) |

All traffic goes through **Kong** on port `54321` — that's why `SUPABASE_URL=http://127.0.0.1:54321` handles REST, Auth, Edge Functions, etc. via different path prefixes (`/rest/v1`, `/auth/v1`, `/functions/v1`).

## The 3 `.env` Files

| File               | Purpose                           | When Used                                                                   |
| ------------------ | --------------------------------- | --------------------------------------------------------------------------- |
| `.env.development` | Points to local Docker Supabase   | Day-to-day development, `fvm flutter run --dart-define-from-file=.env.development` |
| `.env.production`  | Points to Supabase Cloud project  | App Store builds, real users                                                |
| `.env.example`     | Template with empty values        | Checked into git, shows what keys are needed                                |

The key difference is just where `SUPABASE_URL` points:

- **Development**: `http://127.0.0.1:54321` (your Docker containers)
- **Production**: `https://yourproject.supabase.co` (Supabase Cloud)

The publishable and secret keys are also different — local ones are hardcoded demo keys that never expire, while production ones are unique to your cloud project.

## Production (Supabase Cloud)

For production, you create a project at [supabase.com](https://supabase.com). Supabase Cloud handles:

- Managed Postgres on AWS
- Auto-scaling connection pooling
- CDN for storage
- Edge Functions deployed globally (Deno Deploy)
- Automatic backups

Push local schema to production:

```bash
supabase db push          # Apply migrations to cloud
supabase functions deploy  # Deploy Edge Functions
```

## Scaling

**Local Docker is single-instance only** — for development, not production scaling.

**Supabase Cloud scaling:**

| Component              | How It Scales                                                                                      |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| **Database**           | Vertical — upgrade compute (Free → Pro → Team → Enterprise). PgBouncer handles connection pooling  |
| **Edge Functions**     | Horizontal — auto-scales across Deno Deploy's global edge network. Each invocation is isolated     |
| **REST API (PostgREST)** | Scales with your database compute tier                                                           |
| **Auth**               | Managed, scales automatically                                                                      |
| **Storage**            | S3-backed, essentially unlimited                                                                   |

For Persona AI, the main bottleneck at scale would be the database. Edge Functions (`chat-stream`) scale horizontally since each SSE connection is independent — the Claude API call is the expensive part, not the compute. The `daily_usage` table and rate limiting ensure cost control.

**In practice**: Supabase Pro ($25/mo) handles tens of thousands of users. You'd only need to think about scaling beyond that if you hit that level, and at that point it's mostly about upgrading the database compute instance.
