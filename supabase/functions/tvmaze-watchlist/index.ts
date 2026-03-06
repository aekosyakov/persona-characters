// supabase/functions/tvmaze-watchlist/index.ts
//
// Manages user's TV show watchlist via TVMaze API.
// Actions: search, add, remove, update, list.
// TVMaze is free with no API key — just rate limited (20 req/10s).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const TVMAZE_API = "https://api.tvmaze.com";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, GET",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
      },
    });
  }

  // Verify auth
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } } },
  );
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  // Service-role client for cache writes (RLS: service_role only)
  const supabaseAdmin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  try {
    const body = await req.json();
    const action = body.action as string;

    switch (action) {
      case "search":
        return await handleSearch(body.query);
      case "add":
        return await handleAdd(supabase, supabaseAdmin, user.id, body.show_id);
      case "remove":
        return await handleRemove(supabase, user.id, body.show_id);
      case "update":
        return await handleUpdate(supabase, user.id, body);
      case "list":
        return await handleList(supabase, user.id);
      default:
        return jsonResponse({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (err) {
    console.error("[tvmaze-watchlist] Error:", err);
    return jsonResponse({ error: "Internal error" }, 500);
  }
});

// ────────────────────────────────────────────
// Search TVMaze
// ────────────────────────────────────────────

async function handleSearch(query: string | undefined) {
  if (!query || typeof query !== "string" || query.trim().length === 0) {
    return jsonResponse({ error: "Missing query" }, 400);
  }

  const res = await fetch(
    `${TVMAZE_API}/search/shows?q=${encodeURIComponent(query.trim())}`,
  );
  if (!res.ok) {
    return jsonResponse({ error: "TVMaze search failed" }, 502);
  }

  const results = await res.json();

  // Return top 5 results with essential info
  const shows = results.slice(0, 5).map((r: any) => ({
    id: r.show.id,
    name: r.show.name,
    genres: r.show.genres ?? [],
    status: r.show.status,
    network: r.show.network?.name ?? r.show.webChannel?.name ?? null,
    image: r.show.image?.medium ?? null,
    rating: r.show.rating?.average ?? null,
    premiered: r.show.premiered,
    summary: stripHtml(r.show.summary ?? ""),
  }));

  return jsonResponse({ shows });
}

// ────────────────────────────────────────────
// Add show to watchlist
// ────────────────────────────────────────────

async function handleAdd(
  supabase: any,
  supabaseAdmin: any,
  userId: string,
  showId: number | undefined,
) {
  if (!showId || typeof showId !== "number") {
    return jsonResponse({ error: "Missing show_id" }, 400);
  }

  // Fetch show details from TVMaze
  const showRes = await fetch(`${TVMAZE_API}/shows/${showId}`);
  if (!showRes.ok) {
    return jsonResponse({ error: "Show not found on TVMaze" }, 404);
  }
  const show = await showRes.json();

  // Fetch episodes
  const epsRes = await fetch(`${TVMAZE_API}/shows/${showId}/episodes`);
  const episodes = epsRes.ok ? await epsRes.json() : [];

  const today = new Date().toISOString().split("T")[0];
  const nextEp = episodes.find((ep: any) => ep.airdate && ep.airdate >= today);
  const airedEps = episodes.filter(
    (ep: any) => ep.airdate && ep.airdate < today,
  );
  const lastAired = airedEps.length > 0 ? airedEps[airedEps.length - 1] : null;

  // Cache episodes (service role — shared across users)
  await supabaseAdmin.from("show_episodes_cache").upsert(
    {
      tvmaze_show_id: showId,
      show_data: {
        name: show.name,
        genres: show.genres,
        status: show.status,
        network: show.network?.name ?? show.webChannel?.name,
        rating: show.rating?.average,
        image: show.image?.medium,
      },
      episodes_json: episodes.map((ep: any) => ({
        id: ep.id,
        name: ep.name,
        season: ep.season,
        number: ep.number,
        airdate: ep.airdate,
        runtime: ep.runtime,
      })),
      next_episode_date: nextEp?.airdate ?? null,
      last_episode_date: lastAired?.airdate ?? null,
      fetched_at: new Date().toISOString(),
    },
    { onConflict: "tvmaze_show_id" },
  );

  // Add to user's watchlist
  const { error } = await supabase.from("user_watchlist").upsert(
    {
      user_id: userId,
      tvmaze_show_id: showId,
      show_name: show.name,
      show_image: show.image?.medium ?? null,
      show_status: show.status,
      genres: show.genres ?? [],
      network: show.network?.name ?? show.webChannel?.name ?? null,
      is_active: true,
    },
    { onConflict: "user_id, tvmaze_show_id" },
  );

  if (error) {
    console.error("[tvmaze-watchlist] Add error:", error);
    return jsonResponse({ error: "Failed to add show" }, 500);
  }

  // Enable integration
  await supabaseAdmin.from("user_integrations").upsert(
    {
      user_id: userId,
      integration_type: "tvmaze",
      enabled: true,
      context_data: {},
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id, integration_type" },
  );

  return jsonResponse({
    show: {
      id: show.id,
      name: show.name,
      status: show.status,
      network: show.network?.name ?? show.webChannel?.name,
      genres: show.genres,
      next_episode: nextEp
        ? {
            season: nextEp.season,
            number: nextEp.number,
            name: nextEp.name,
            airdate: nextEp.airdate,
          }
        : null,
      total_episodes: episodes.length,
    },
  });
}

// ────────────────────────────────────────────
// Remove show from watchlist
// ────────────────────────────────────────────

async function handleRemove(
  supabase: any,
  userId: string,
  showId: number | undefined,
) {
  if (!showId) {
    return jsonResponse({ error: "Missing show_id" }, 400);
  }

  await supabase
    .from("user_watchlist")
    .update({ is_active: false })
    .eq("user_id", userId)
    .eq("tvmaze_show_id", showId);

  // Check if user has any remaining active shows
  const { count } = await supabase
    .from("user_watchlist")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("is_active", true);

  // If no more shows, disable integration
  if (!count || count === 0) {
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    await supabaseAdmin.from("user_integrations").upsert(
      {
        user_id: userId,
        integration_type: "tvmaze",
        enabled: false,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id, integration_type" },
    );
  }

  return jsonResponse({ success: true });
}

// ────────────────────────────────────────────
// Update show (spoiler level, progress)
// ────────────────────────────────────────────

async function handleUpdate(
  supabase: any,
  userId: string,
  body: Record<string, unknown>,
) {
  const showId = body.show_id as number | undefined;
  if (!showId) {
    return jsonResponse({ error: "Missing show_id" }, 400);
  }

  const updates: Record<string, unknown> = {};

  if (body.spoiler_level !== undefined) {
    const level = body.spoiler_level as string;
    if (!["none", "light", "full"].includes(level)) {
      return jsonResponse({ error: "Invalid spoiler_level" }, 400);
    }
    updates.spoiler_level = level;
  }

  if (body.current_season !== undefined) {
    updates.current_season = body.current_season;
  }
  if (body.current_episode !== undefined) {
    updates.current_episode = body.current_episode;
  }

  if (Object.keys(updates).length === 0) {
    return jsonResponse({ error: "No fields to update" }, 400);
  }

  const { error } = await supabase
    .from("user_watchlist")
    .update(updates)
    .eq("user_id", userId)
    .eq("tvmaze_show_id", showId);

  if (error) {
    console.error("[tvmaze-watchlist] Update error:", error);
    return jsonResponse({ error: "Failed to update" }, 500);
  }

  return jsonResponse({ success: true });
}

// ────────────────────────────────────────────
// List user's watchlist
// ────────────────────────────────────────────

async function handleList(supabase: any, userId: string) {
  const { data, error } = await supabase
    .from("user_watchlist")
    .select("*")
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("added_at", { ascending: false });

  if (error) {
    console.error("[tvmaze-watchlist] List error:", error);
    return jsonResponse({ error: "Failed to fetch watchlist" }, 500);
  }

  return jsonResponse({ shows: data ?? [] });
}

// ────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, "").trim();
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
