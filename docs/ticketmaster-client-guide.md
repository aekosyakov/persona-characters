# Ticketmaster Events Integration — Client Guide

## Overview

Users pick event categories they care about (Music, Sports, Arts). Server fetches nearby events from Ticketmaster and characters mention them in proactive messages ("50 Cent is playing in Amsterdam next week!").

## How It Works

```
User picks categories → user_integrations row
                              ↓
Server (every 15 min) → Ticketmaster API → top_artists + categories + city_lat/lon
                              ↓
Content trigger: "concert_alert" → character sends message
```

## Client Setup Flow

### 1. Integration CTA card in chat

Show "Events near you" integration card. When user taps:

### 2. Category picker bottom sheet

```
┌─────────────────────────────────┐
│  What events interest you?      │
│                                 │
│  ┌─────────┐  ┌─────────┐      │
│  │ 🎵      │  │ ⚽      │      │
│  │ Music   │  │ Sports  │      │
│  │  ✅     │  │         │      │
│  └─────────┘  └─────────┘      │
│                                 │
│  ┌─────────┐                    │
│  │ 🎭      │                    │
│  │ Arts    │                    │
│  │         │                    │
│  └─────────┘                    │
│                                 │
│  📍 Amsterdam (change)          │
│                                 │
│  [ Connect ]                    │
└─────────────────────────────────┘
```

Categories: `music`, `sports`, `arts`

City comes from `profiles.city`. If empty, prompt user to enter city first.

### 3. Save to Supabase

```dart
await supabase.from('user_integrations').upsert({
  'user_id': userId,
  'integration_type': 'ticketmaster',
  'enabled': true,
  'context_data': {
    'categories': ['music', 'sports'],  // user's selected categories
  },
});
```

That's it. No OAuth, no API key on client side. Server handles all Ticketmaster API calls.

### 4. Update categories later

Same upsert. User can toggle categories on/off in integration settings.

```dart
// Read current
final response = await supabase
  .from('user_integrations')
  .select('context_data')
  .eq('integration_type', 'ticketmaster')
  .maybeSingle();

final current = (response?['context_data']?['categories'] as List?)?.cast<String>() ?? [];

// Update
await supabase.from('user_integrations').update({
  'context_data': { 'categories': updatedList },
}).eq('user_id', userId).eq('integration_type', 'ticketmaster');
```

## Reading Events (for UI display)

Events are fetched server-side and used for proactive messages. If you want to show events in the app UI too, call the server:

### Option A: Read from proactive messages

Events that triggered messages are logged in `content_delivery_log`:

```dart
final response = await supabase
  .from('content_delivery_log')
  .select('content_type, dedup_key, delivered_at')
  .eq('content_type', 'concert_alert')
  .order('delivered_at', ascending: false)
  .limit(10);
```

### Option B: Direct Ticketmaster call from client (optional)

If you want a dedicated "Events near me" screen, you can call Ticketmaster directly from the app. The API key is public-safe (read-only, no secrets):

```dart
const apiKey = 'KzgpLOljBQXHCPVido7IQLAkwpMZ4vhR';

final response = await http.get(Uri.parse(
  'https://app.ticketmaster.com/discovery/v2/events.json'
  '?apikey=$apiKey'
  '&classificationName=Music'
  '&latlong=${profile.cityLat},${profile.cityLon}'
  '&radius=100&unit=km&size=10&sort=date,asc'
));

final data = jsonDecode(response.body);
final events = data['_embedded']?['events'] ?? [];

for (final event in events) {
  final name = event['name'];
  final date = event['dates']['start']['localDate'];
  final venue = event['_embedded']['venues'][0]['name'];
  final city = event['_embedded']['venues'][0]['city']['name'];
  final genre = event['classifications'][0]['genre']['name'];
  final ticketUrl = event['url'];
}
```

## Categories Reference

| User-facing | Key | Ticketmaster segment | What it includes |
|---|---|---|---|
| 🎵 Music | `music` | Music | Concerts, DJ sets, festivals |
| ⚽ Sports | `sports` | Sports | Football, hockey, F1, etc. |
| 🎭 Arts & Theatre | `arts` | Arts & Theatre | Theatre, standup, museums, exhibitions |

## Server Behavior

- **Proactive messages:** Server checks Ticketmaster every cron run (15 min) for users with `ticketmaster` integration enabled
- **Music cross-ref:** If user has both `ticketmaster` + `apple_music`, server searches by top_artists first (personalized concert alerts)
- **Rate limit:** Max 1 event alert per week per user
- **Radius:** 100km from `profiles.city_lat/city_lon`
- **Dedup:** Same artist+date won't be mentioned twice (30-day window)

## City Management

City is stored in `profiles.city` with `city_lat`/`city_lon` for geocoding.

### Auto-detected
Character asks city in early conversation (levels 1-5). Server geocodes via Nominatim.

### Manual (settings screen)
User types city name. Client should update profile:

```dart
// Update city — server will geocode on next chat message
await supabase.from('profiles').update({
  'city': 'Utrecht',
}).eq('id', userId);
```

Or geocode on client for instant lat/lon:

```dart
// Nominatim (free, no key, 1 req/sec)
final geoRes = await http.get(Uri.parse(
  'https://nominatim.openstreetmap.org/search'
  '?q=${Uri.encodeComponent(cityName)}'
  '&format=json&limit=1'
), headers: {'User-Agent': 'PersonaAI/1.0'});

final geo = jsonDecode(geoRes.body);
if (geo.isNotEmpty) {
  await supabase.from('profiles').update({
    'city': geo[0]['display_name'].split(',')[0].trim(),
    'city_lat': double.parse(geo[0]['lat']),
    'city_lon': double.parse(geo[0]['lon']),
  }).eq('id', userId);
}
```
