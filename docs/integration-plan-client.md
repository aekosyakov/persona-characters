# Integration System v2 — Client Plan (Flutter)

> Не подключено -> feature visibly advertised (брендированные баблы).
> Подключено -> feature disappears into character behavior (обычные баблы).

---

## Current State — что уже есть

| Компонент | Статус |
|---|---|
| Chat screen с 6 suggestion bubbles (одинаковый стиль) | Готов |
| OAuth flows (Google Calendar, YouTube) — WebView | Готов |
| Apple Music MusicKit integration (client-side sync) | Готов |
| Settings -> Integrations screen (toggle on/off) | Готов |
| Push notifications (FCM) | Готов |
| BLoC pattern + Freezed для state management | Стандарт проекта |
| Selfie request bubble (📸) | Готов |

---

## Phase 1 — Integration Suggestion Bubbles

**Цель:** Suggestion bubbles визуально различаются по типу: discovery (цветные, с иконкой сервиса), connected (неотличимы от обычных), content-action (📸).

**Длительность:** 1 неделя

### 1.1 Модель: `SuggestionMeta`

```dart
// models/suggestion_meta.dart

@freezed
class SuggestionMeta with _$SuggestionMeta {
  const factory SuggestionMeta({
    @Default('normal') String type,   // 'normal' | 'discovery' | 'connected' | 'content_action'
    String? service,                   // 'apple_music' | 'google_calendar' | 'tv_shows' | 'youtube'
    String? serviceColor,              // '#FA2D48'
    String? icon,                      // '♫', '📅', '📺', '▶', '📸'
  }) = _SuggestionMeta;

  factory SuggestionMeta.fromJson(Map<String, dynamic> json) =>
      _$SuggestionMetaFromJson(json);
}
```

### 1.2 Модель: `CtaCard`

```dart
// models/cta_card.dart

@freezed
class CtaCard with _$CtaCard {
  const factory CtaCard({
    required String service,
    required String title,       // "Подключить Apple Music"
    required String subtitle,    // "Буду знать что ты слушаешь"
    required String color,       // '#FA2D48'
    required String icon,        // '♫'
    required String action,      // 'connect_apple_music'
  }) = _CtaCard;

  factory CtaCard.fromJson(Map<String, dynamic> json) =>
      _$CtaCardFromJson(json);
}
```

### 1.3 Обновление `ChatState`

```dart
@freezed
class ChatState with _$ChatState {
  const factory ChatState({
    // ... existing fields ...

    // NEW: parallel array to suggestions — visual metadata per bubble
    @Default([]) List<SuggestionMeta> suggestionMeta,

    // NEW: inline CTA card (after user taps discovery bubble)
    CtaCard? pendingCtaCard,
  }) = _ChatState;
}
```

### 1.4 Парсинг SSE response

В `ChatBloc` при обработке response от `chat-stream`:

```dart
// В _onMessageReceived или stream parser:

// Parse suggestion_meta from response JSON
final metaList = (json['suggestion_meta'] as List?)
    ?.map((m) => SuggestionMeta.fromJson(m as Map<String, dynamic>))
    .toList() ?? [];

// Parse cta_card if present
final ctaCard = json['cta_card'] != null
    ? CtaCard.fromJson(json['cta_card'] as Map<String, dynamic>)
    : null;

emit(state.copyWith(
  suggestions: suggestions,
  suggestionMeta: metaList,
  pendingCtaCard: ctaCard,
));
```

### 1.5 Виджет: `IntegrationSuggestionBubble`

```dart
// widgets/integration_suggestion_bubble.dart

class IntegrationSuggestionBubble extends StatelessWidget {
  final String text;
  final SuggestionMeta meta;
  final VoidCallback onTap;

  const IntegrationSuggestionBubble({
    required this.text,
    required this.meta,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return switch (meta.type) {
      'discovery' => _buildDiscovery(),
      'connected' => _buildNormal(),      // IDENTICAL to regular bubble
      'content_action' => _buildContentAction(),
      _ => _buildNormal(),
    };
  }

  Widget _buildDiscovery() {
    final color = _parseColor(meta.serviceColor);
    // Discovery style (spec B1):
    //   Border: serviceColor with 40% opacity
    //   Background: serviceColor with 6% opacity
    //   Icon: service icon on the left
    //   Text: regular style
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(20),
          border: Border.all(
            color: color.withOpacity(0.4),   // {color}66
            width: 1.5,
          ),
          color: color.withOpacity(0.06),     // {color}10
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (meta.icon != null) ...[
              Text(meta.icon!, style: const TextStyle(fontSize: 16)),
              const SizedBox(width: 6),
            ],
            Flexible(
              child: Text(
                text,
                style: TextStyle(
                  fontSize: 14,
                  color: Theme.of(context).textTheme.bodyMedium?.color,
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildNormal() {
    // IDENTICAL to existing SuggestionBubble
    // Pink border, no icon, no service branding
    // Integration is INVISIBLE — character just "knows"
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(20),
          border: Border.all(
            color: const Color(0xFFE8668A).withOpacity(0.4),
            width: 1.5,
          ),
          color: const Color(0xFFE8668A).withOpacity(0.06),
        ),
        child: Text(
          text,
          style: const TextStyle(fontSize: 14),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      ),
    );
  }

  Widget _buildContentAction() {
    // Normal style + 📸 icon. Always available.
    return _buildNormal(); // reuse normal, icon already in text
  }
}
```

**Цвета сервисов (constants):**

```dart
// constants/integration_colors.dart

class IntegrationColors {
  static const appleMusic = Color(0xFFFA2D48);
  static const googleCalendar = Color(0xFF4285F4);
  static const tvShows = Color(0xFF9B59B6);
  static const youtube = Color(0xFFFF0000);
  static const weather = Color(0xFFF39C12);
  static const selfie = Color(0xFFE8668A);

  static Color fromService(String? service) => switch (service) {
    'apple_music' => appleMusic,
    'google_calendar' => googleCalendar,
    'tv_shows' => tvShows,
    'youtube' => youtube,
    'weather' => weather,
    'selfie' => selfie,
    _ => selfie, // default pink
  };
}
```

### 1.6 Обновление Suggestion Row

Текущий suggestion row рендерит 6 одинаковых баблов. Заменить:

```dart
// In chat_screen.dart or suggestion_row widget:

Widget _buildSuggestionRow(List<String> suggestions, List<SuggestionMeta> meta) {
  return SizedBox(
    height: 44,
    child: ListView.separated(
      scrollDirection: Axis.horizontal,
      padding: const EdgeInsets.symmetric(horizontal: 16),
      itemCount: suggestions.length,
      separatorBuilder: (_, __) => const SizedBox(width: 8),
      itemBuilder: (context, index) {
        final suggestionMeta = index < meta.length
            ? meta[index]
            : const SuggestionMeta();

        return IntegrationSuggestionBubble(
          text: suggestions[index],
          meta: suggestionMeta,
          onTap: () => _onSuggestionTap(suggestions[index], suggestionMeta),
        );
      },
    ),
  );
}

void _onSuggestionTap(String text, SuggestionMeta meta) {
  // All types: send text as regular message
  context.read<ChatBloc>().add(ChatEvent.sendMessage(text));

  // Discovery type: track that user engaged (for backend cooldown reset)
  if (meta.type == 'discovery' && meta.service != null) {
    // Optional: analytics event
  }
}
```

---

## Phase 2 — Inline CTA Card + OAuth Flow

**Цель:** После discovery bubble tap, персонаж отвечает "в роли" + inline CTA-карточка. Tap CTA -> bottom sheet с OAuth.

**Длительность:** 1 неделя

### 2.1 Виджет: `IntegrationCTACard`

Рендерится inline в списке сообщений чата (после assistant message).

```dart
// widgets/integration_cta_card.dart

class IntegrationCTACard extends StatelessWidget {
  final CtaCard cta;
  final VoidCallback onConnect;
  final VoidCallback onDismiss;

  const IntegrationCTACard({
    required this.cta,
    required this.onConnect,
    required this.onDismiss,
  });

  @override
  Widget build(BuildContext context) {
    final color = IntegrationColors.fromService(cta.service);

    // Spec B4:
    //   maxWidth: 280
    //   borderRadius: 14
    //   border: 1.5px solid {color}44 (26% opacity)
    //   background: gradient {color}0e -> {color}06 (5.5% -> 2.3% opacity)
    //   marginLeft: 42 (aligned with text, not avatar)

    return Padding(
      padding: const EdgeInsets.only(left: 42, right: 40, top: 8, bottom: 8),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 280),
        child: Container(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: color.withOpacity(0.27),   // {color}44
              width: 1.5,
            ),
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [
                color.withOpacity(0.055),        // {color}0e
                color.withOpacity(0.024),         // {color}06
              ],
            ),
          ),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                // Header row: icon + title + subtitle
                Row(
                  children: [
                    // Service icon circle
                    Container(
                      width: 36,
                      height: 36,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: color.withOpacity(0.12),
                      ),
                      child: Center(
                        child: Text(
                          cta.icon,
                          style: const TextStyle(fontSize: 18),
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    // Title + subtitle
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            cta.title,
                            style: const TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            cta.subtitle,
                            style: TextStyle(
                              fontSize: 13,
                              color: Colors.grey[600],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                // Connect button
                SizedBox(
                  width: double.infinity,
                  child: TextButton(
                    onPressed: onConnect,
                    style: TextButton.styleFrom(
                      backgroundColor: color,
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(vertical: 10),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(10),
                      ),
                    ),
                    child: const Text(
                      'Подключить',
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
```

### 2.2 CTA Card в Chat Message List

Вставлять CTA-карточку после сообщения ассистента, если `pendingCtaCard != null`:

```dart
// In chat message list builder:

Widget _buildMessageItem(int index) {
  final message = messages[index];

  return Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      // Regular message bubble
      MessageBubble(message: message),

      // CTA card — only after assistant message that triggered it
      if (message.role == 'assistant' && state.pendingCtaCard != null && index == messages.length - 1)
        IntegrationCTACard(
          cta: state.pendingCtaCard!,
          onConnect: () => _showConnectSheet(state.pendingCtaCard!),
          onDismiss: () {
            context.read<ChatBloc>().add(const ChatEvent.dismissCta());
          },
        ),
    ],
  );
}
```

### 2.3 Виджет: `IntegrationBottomSheet`

При tap на CTA "Подключить":

```dart
// widgets/integration_bottom_sheet.dart

class IntegrationBottomSheet extends StatelessWidget {
  final CtaCard cta;
  final VoidCallback onSuccess;
  final VoidCallback onCancel;

  const IntegrationBottomSheet({
    required this.cta,
    required this.onSuccess,
    required this.onCancel,
  });

  @override
  Widget build(BuildContext context) {
    final color = IntegrationColors.fromService(cta.service);

    return Container(
      padding: const EdgeInsets.all(24),
      decoration: BoxDecoration(
        color: Theme.of(context).scaffoldBackgroundColor,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(20)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          // Drag handle
          Container(
            width: 36,
            height: 4,
            decoration: BoxDecoration(
              color: Colors.grey[300],
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          const SizedBox(height: 20),

          // Service icon (large)
          Container(
            width: 56,
            height: 56,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: color.withOpacity(0.12),
            ),
            child: Center(
              child: Text(cta.icon, style: const TextStyle(fontSize: 28)),
            ),
          ),
          const SizedBox(height: 16),

          // Title
          Text(
            cta.title,
            style: const TextStyle(
              fontSize: 20,
              fontWeight: FontWeight.w700,
            ),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 8),

          // Permission description
          Text(
            _permissionDescription(cta.service),
            style: TextStyle(
              fontSize: 15,
              color: Colors.grey[600],
              height: 1.4,
            ),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 24),

          // Connect button
          SizedBox(
            width: double.infinity,
            child: ElevatedButton(
              onPressed: () => _startOAuth(context),
              style: ElevatedButton.styleFrom(
                backgroundColor: color,
                foregroundColor: Colors.white,
                padding: const EdgeInsets.symmetric(vertical: 14),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
              child: const Text(
                'Подключить',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
              ),
            ),
          ),
          const SizedBox(height: 12),

          // Cancel
          TextButton(
            onPressed: onCancel,
            child: Text(
              'Не сейчас',
              style: TextStyle(
                fontSize: 15,
                color: Colors.grey[500],
              ),
            ),
          ),
          SizedBox(height: MediaQuery.of(context).padding.bottom),
        ],
      ),
    );
  }

  String _permissionDescription(String service) => switch (service) {
    'apple_music' => 'Персонаж будет видеть что ты слушаешь и сможет обсуждать музыку с тобой',
    'google_calendar' => 'Персонаж будет знать о важных событиях и сможет поддержать тебя',
    'tv_shows' => 'Персонаж будет знать какие сериалы ты смотришь и сможет обсуждать их',
    'youtube' => 'Персонаж узнает твои интересы и сможет обсуждать темы которые тебе близки',
    _ => 'Подключи сервис чтобы персонаж мог лучше тебя понимать',
  };

  void _startOAuth(BuildContext context) {
    // Route to existing OAuth flow based on service:
    // apple_music -> MusicKit authorization
    // google_calendar -> Google OAuth WebView
    // tv_shows -> in-app show selection screen
    // youtube -> Google OAuth WebView (same as calendar, different scopes)
    Navigator.pop(context);
    _launchOAuthForService(context, cta.service, onSuccess);
  }
}

// Show bottom sheet:
void _showConnectSheet(BuildContext context, CtaCard cta) {
  showModalBottomSheet(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (_) => IntegrationBottomSheet(
      cta: cta,
      onSuccess: () {
        // After OAuth success:
        // 1. Dismiss sheet
        Navigator.pop(context);
        // 2. Character sends follow-up with real data
        context.read<ChatBloc>().add(
          ChatEvent.sendMessage('[integration_connected:${cta.service}]'),
        );
      },
      onCancel: () => Navigator.pop(context),
    ),
  );
}
```

### 2.4 Post-connection seamless transition

После успешного OAuth:

1. Backend получает callback -> upsert `user_integration_state.connected = true`
2. Клиент отправляет trigger message `[integration_connected:{service}]`
3. Backend LLM получает контекст: "User just connected {service}. React with real data."
4. Персонаж отвечает с реальными данными: "О, ты слушаешь [трек]! Классный вкус"
5. **С этого момента:** все suggestion bubbles для этого сервиса — connected стиль (розовые, без иконки, неотличимы от обычных). Интеграция невидима.

---

## Phase 3 — Integration Settings Page

**Цель:** Статус каждой интеграции в Settings, возможность отключить.

**Длительность:** 3-5 дней

### 3.1 Виджет: `IntegrationStatusBadge`

Используется **только** в Settings (не в чате!):

```dart
// widgets/integration_status_badge.dart

class IntegrationStatusBadge extends StatelessWidget {
  final bool connected;

  const IntegrationStatusBadge({required this.connected});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 8,
          height: 8,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: connected ? const Color(0xFF4CAF50) : Colors.grey[400],
          ),
        ),
        const SizedBox(width: 6),
        Text(
          connected ? 'Подключено' : 'Не подключено',
          style: TextStyle(
            fontSize: 13,
            color: connected ? const Color(0xFF4CAF50) : Colors.grey[500],
            fontWeight: connected ? FontWeight.w500 : FontWeight.normal,
          ),
        ),
      ],
    );
  }
}
```

### 3.2 Обновление Integration Settings Screen

```dart
// screens/settings/integrations_screen.dart

class IntegrationsScreen extends StatelessWidget {
  @override
  Widget build(BuildContext context) {
    return BlocBuilder<IntegrationBloc, IntegrationState>(
      builder: (context, state) {
        return Scaffold(
          appBar: AppBar(title: const Text('Интеграции')),
          body: ListView(
            children: [
              _buildServiceTile(
                context,
                icon: '♫',
                name: 'Apple Music',
                description: 'Персонаж видит что ты слушаешь',
                color: IntegrationColors.appleMusic,
                connected: state.appleMusicConnected,
                service: 'apple_music',
              ),
              _buildServiceTile(
                context,
                icon: '📅',
                name: 'Google Calendar',
                description: 'Персонаж знает о важных событиях',
                color: IntegrationColors.googleCalendar,
                connected: state.calendarConnected,
                service: 'google_calendar',
              ),
              _buildServiceTile(
                context,
                icon: '📺',
                name: 'TV Shows',
                description: 'Персонаж обсуждает сериалы с тобой',
                color: IntegrationColors.tvShows,
                connected: state.tvConnected,
                service: 'tv_shows',
              ),
              _buildServiceTile(
                context,
                icon: '▶',
                name: 'YouTube',
                description: 'Персонаж знает твои интересы',
                color: IntegrationColors.youtube,
                connected: state.youtubeConnected,
                service: 'youtube',
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _buildServiceTile(
    BuildContext context, {
    required String icon,
    required String name,
    required String description,
    required Color color,
    required bool connected,
    required String service,
  }) {
    return ListTile(
      leading: Container(
        width: 40,
        height: 40,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: color.withOpacity(0.12),
        ),
        child: Center(child: Text(icon, style: const TextStyle(fontSize: 20))),
      ),
      title: Text(name),
      subtitle: Text(description, style: TextStyle(fontSize: 13, color: Colors.grey[600])),
      trailing: IntegrationStatusBadge(connected: connected),
      onTap: () {
        if (connected) {
          _showDisconnectDialog(context, service, name);
        } else {
          _showConnectSheet(context, CtaCard(
            service: service,
            title: 'Подключить $name',
            subtitle: description,
            color: '#${color.value.toRadixString(16).substring(2)}',
            icon: icon,
            action: 'connect_$service',
          ));
        }
      },
    );
  }

  void _showDisconnectDialog(BuildContext context, String service, String name) {
    showDialog(
      context: context,
      builder: (_) => AlertDialog(
        title: Text('Отключить $name?'),
        content: const Text('Персонаж больше не будет использовать эту информацию'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Отмена'),
          ),
          TextButton(
            onPressed: () {
              context.read<IntegrationBloc>().add(
                IntegrationEvent.disconnect(service),
              );
              Navigator.pop(context);
            },
            child: const Text('Отключить', style: TextStyle(color: Colors.red)),
          ),
        ],
      ),
    );
  }
}
```

### 3.3 Новый BLoC: `IntegrationBloc`

```dart
// bloc/integration/integration_bloc.dart

@freezed
class IntegrationState with _$IntegrationState {
  const factory IntegrationState({
    @Default(false) bool appleMusicConnected,
    @Default(false) bool calendarConnected,
    @Default(false) bool tvConnected,
    @Default(false) bool youtubeConnected,
    @Default(false) bool loading,
  }) = _IntegrationState;
}

@freezed
class IntegrationEvent with _$IntegrationEvent {
  const factory IntegrationEvent.load() = _Load;
  const factory IntegrationEvent.connect(String service) = _Connect;
  const factory IntegrationEvent.disconnect(String service) = _Disconnect;
  const factory IntegrationEvent.onConnected(String service) = _OnConnected;
}

class IntegrationBloc extends Bloc<IntegrationEvent, IntegrationState> {
  final SupabaseClient _supabase;

  IntegrationBloc(this._supabase) : super(const IntegrationState()) {
    on<_Load>(_onLoad);
    on<_Connect>(_onConnect);
    on<_Disconnect>(_onDisconnect);
    on<_OnConnected>(_onConnected);
  }

  Future<void> _onLoad(_Load event, Emitter<IntegrationState> emit) async {
    emit(state.copyWith(loading: true));

    // Fetch user_integration_state for all services
    final result = await _supabase
        .from('user_integration_state')
        .select('service, connected')
        .eq('user_id', _supabase.auth.currentUser!.id);

    final connected = <String, bool>{};
    for (final row in result) {
      connected[row['service'] as String] = row['connected'] as bool;
    }

    emit(state.copyWith(
      loading: false,
      appleMusicConnected: connected['apple_music'] ?? false,
      calendarConnected: connected['google_calendar'] ?? false,
      tvConnected: connected['tv_shows'] ?? false,
      youtubeConnected: connected['youtube'] ?? false,
    ));
  }

  Future<void> _onDisconnect(_Disconnect event, Emitter<IntegrationState> emit) async {
    await _supabase.from('user_integration_state').update({
      'connected': false,
    }).eq('user_id', _supabase.auth.currentUser!.id).eq('service', event.service);

    // Also disable in user_integrations (OAuth table)
    await _supabase.from('user_integrations').update({
      'enabled': false,
    }).eq('user_id', _supabase.auth.currentUser!.id).eq('integration_type', event.service);

    add(const IntegrationEvent.load()); // reload state
  }

  // ... _onConnect starts OAuth, _onConnected updates state
}
```

---

## Phase 4 — Push Notification Improvements

**Цель:** Push = интрига (100 chars, cut at word). Timing: 9-22, 3h gap. Deep link to specific chat.

**Длительность:** 3-5 дней

### 4.1 Push formatting (client-side display)

```dart
// services/notification_service.dart

/// Format push notification body: max 100 chars, cut at word boundary
String formatPushBody(String fullText) {
  if (fullText.length <= 100) return fullText;

  final truncated = fullText.substring(0, 100);
  final lastSpace = truncated.lastIndexOf(' ');
  final cutPoint = lastSpace > 50 ? lastSpace : 100;

  return '${truncated.substring(0, cutPoint)}...';
}
```

**Note:** Primary formatting happens on server (in `scheduled-messages`). Client-side is a safety net for edge cases.

### 4.2 Push timing (client-side suppression)

```dart
// services/notification_service.dart

/// Check if push should be shown based on local time
bool shouldShowPush() {
  final now = DateTime.now();
  final hour = now.hour;

  // Push window: 9:00-22:00 local time
  if (hour < 9 || hour >= 22) return false;

  // Check 3h gap from last shown push
  final lastPush = _prefs.getString('last_push_shown_at');
  if (lastPush != null) {
    final lastTime = DateTime.parse(lastPush);
    if (now.difference(lastTime).inHours < 3) return false;
  }

  return true;
}

/// Record that a push was shown
void recordPushShown() {
  _prefs.setString('last_push_shown_at', DateTime.now().toIso8601String());
}
```

### 4.3 Deep link: push -> specific chat

```dart
// In notification tap handler:

void _handlePushTap(Map<String, dynamic> data) {
  final characterId = data['character_id'] as String?;
  final conversationId = data['conversation_id'] as String?;

  if (characterId != null) {
    // Navigate directly to chat with this character
    Navigator.of(context).pushNamed(
      '/chat',
      arguments: ChatScreenArgs(
        characterId: characterId,
        conversationId: conversationId,
      ),
    );
  }
}
```

### 4.4 Push content rules (awareness)

Клиент не фильтрует контент пушей (это серверная ответственность), но для notification-display layer:
- Не показывать preview текста на lock screen если содержит sensitive keywords
- Setting: "Показывать текст сообщений" toggle (по умолчанию: да)

---

## Phase 5 — Music Real-time Sync

**Цель:** Background sync текущего трека, запись в history, subtle UI indicator.

**Длительность:** 1 неделя

### 5.1 Background music sync

```dart
// services/music_sync_service.dart

class MusicSyncService {
  Timer? _syncTimer;
  String? _lastTrackId;

  /// Start periodic sync (every 5 minutes when app is in foreground)
  void startSync() {
    _syncTimer?.cancel();
    _syncTimer = Timer.periodic(
      const Duration(minutes: 5),
      (_) => _syncCurrentTrack(),
    );
    _syncCurrentTrack(); // immediate first sync
  }

  void stopSync() {
    _syncTimer?.cancel();
    _syncTimer = null;
  }

  Future<void> _syncCurrentTrack() async {
    // 1. Get current track from MusicKit / platform channel
    final track = await MusicKitPlugin.getCurrentTrack();
    if (track == null) return;

    // 2. Skip if same track as last sync
    if (track.id == _lastTrackId) return;
    _lastTrackId = track.id;

    // 3. Push to user_integrations.context_data
    await _supabase.from('user_integrations').update({
      'context_data': {
        'now_playing': {
          'title': track.title,
          'artist': track.artist,
          'album': track.album,
        },
        'is_playing': true,
        'synced_at': DateTime.now().toUtc().toIso8601String(),
      },
    }).eq('user_id', _userId).eq('integration_type', 'apple_music');

    // 4. Write to music_listening_history (server will do mood tagging)
    await _supabase.from('music_listening_history').insert({
      'user_id': _userId,
      'track_title': track.title,
      'artist': track.artist,
      'album': track.album,
      'source': 'apple_music',
    });
  }
}
```

### 5.2 Background sync via WorkManager

Для фонового sync (app minimized):

```dart
// In main.dart or app initialization:

void initBackgroundSync() {
  Workmanager().registerPeriodicTask(
    'musicSync',
    'musicSyncTask',
    frequency: const Duration(minutes: 15),
    constraints: Constraints(
      networkType: NetworkType.connected,
    ),
  );
}

// In background callback:
@pragma('vm:entry-point')
void callbackDispatcher() {
  Workmanager().executeTask((taskName, inputData) async {
    if (taskName == 'musicSyncTask') {
      await MusicSyncService.backgroundSync();
    }
    return true;
  });
}
```

### 5.3 "Now playing" subtle indicator

В чате, если юзер слушает музыку:

```dart
// In chat input area, above the text field:

Widget _buildNowPlayingIndicator(MusicData? music) {
  if (music?.now_playing == null || !music!.is_playing) return const SizedBox.shrink();

  return Container(
    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
    child: Row(
      children: [
        const Text('♫', style: TextStyle(fontSize: 12)),
        const SizedBox(width: 6),
        Expanded(
          child: Text(
            '${music.now_playing!.title} — ${music.now_playing!.artist}',
            style: TextStyle(fontSize: 12, color: Colors.grey[500]),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
        ),
      ],
    ),
  );
}
```

### 5.4 Music opinion quick action

Long-press на now-playing indicator:

```dart
void _onNowPlayingLongPress(MusicData music) {
  showModalBottomSheet(
    context: context,
    builder: (_) => Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        ListTile(
          leading: const Text('🎵', style: TextStyle(fontSize: 24)),
          title: Text('Спросить мнение ${characterName}'),
          subtitle: Text('${music.now_playing!.title} — ${music.now_playing!.artist}'),
          onTap: () {
            Navigator.pop(context);
            // Send to existing get-music-opinion endpoint
            context.read<ChatBloc>().add(
              ChatEvent.requestMusicOpinion(
                track: music.now_playing!.title,
                artist: music.now_playing!.artist,
              ),
            );
          },
        ),
      ],
    ),
  );
}
```

---

## Phase 6 — TV Shows: Spoiler-safe UI

**Цель:** Quick-reply кнопки для spoiler state transitions. Search + manage watchlist.

**Длительность:** 3-5 дней

### 6.1 Spoiler-safe quick replies

Когда персонаж спрашивает "Ты уже посмотрел [show]?" (spoiler_state = LIKELY_WATCHED):

```dart
// In chat, after assistant message about TV show:

Widget _buildSpoilerQuickReplies(String showName) {
  return Padding(
    padding: const EdgeInsets.only(left: 42, top: 8),
    child: Row(
      children: [
        _quickReplyChip(
          '✅ Да, посмотрел!',
          onTap: () {
            context.read<ChatBloc>().add(
              ChatEvent.sendMessage('Да, посмотрел!'),
            );
            // Backend will transition spoiler_state -> CONFIRMED
          },
        ),
        const SizedBox(width: 8),
        _quickReplyChip(
          '🙈 Ещё нет, не спойлери!',
          onTap: () {
            context.read<ChatBloc>().add(
              ChatEvent.sendMessage('Ещё нет, не спойлери!'),
            );
            // Backend will keep LIKELY_WATCHED, retry in 2 days
          },
        ),
      ],
    ),
  );
}

Widget _quickReplyChip(String text, {required VoidCallback onTap}) {
  return GestureDetector(
    onTap: onTap,
    child: Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: IntegrationColors.tvShows.withOpacity(0.3)),
        color: IntegrationColors.tvShows.withOpacity(0.05),
      ),
      child: Text(text, style: const TextStyle(fontSize: 13)),
    ),
  );
}
```

**Backend signal:** Server includes `spoiler_check: { show: "Severance", state: "likely_watched" }` in response metadata. Client renders quick replies only when this is present.

### 6.2 TV Show Selection: search + manage

Improve the existing in-app TV show selection:

```dart
// screens/tv_shows_screen.dart

class TvShowsScreen extends StatefulWidget {
  @override
  State<TvShowsScreen> createState() => _TvShowsScreenState();
}

class _TvShowsScreenState extends State<TvShowsScreen> {
  final _searchController = TextEditingController();
  Timer? _debounce;
  List<TvShow> _searchResults = [];
  List<TvShow> _myShows = [];

  void _onSearch(String query) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 500), () async {
      if (query.length < 2) return;
      // TVMaze search API
      final results = await TvMazeApi.search(query);
      setState(() => _searchResults = results);
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Мои сериалы')),
      body: Column(
        children: [
          // Search bar
          Padding(
            padding: const EdgeInsets.all(16),
            child: TextField(
              controller: _searchController,
              onChanged: _onSearch,
              decoration: InputDecoration(
                hintText: 'Найти сериал...',
                prefixIcon: const Icon(Icons.search),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
            ),
          ),

          // Search results OR my shows
          Expanded(
            child: _searchController.text.isNotEmpty
                ? _buildSearchResults()
                : _buildMyShows(),
          ),
        ],
      ),
    );
  }

  Widget _buildMyShows() {
    return ListView.builder(
      itemCount: _myShows.length,
      itemBuilder: (_, i) {
        final show = _myShows[i];
        return ListTile(
          leading: show.imageUrl != null
              ? ClipRRect(
                  borderRadius: BorderRadius.circular(6),
                  child: Image.network(show.imageUrl!, width: 40, height: 56, fit: BoxFit.cover),
                )
              : null,
          title: Text(show.name),
          subtitle: Text(show.status == 'watching' ? 'Смотрю' : 'Закончил'),
          trailing: PopupMenuButton<String>(
            onSelected: (action) {
              if (action == 'toggle_status') {
                _toggleStatus(show);
              } else if (action == 'remove') {
                _removeShow(show);
              }
            },
            itemBuilder: (_) => [
              PopupMenuItem(
                value: 'toggle_status',
                child: Text(show.status == 'watching' ? 'Закончил' : 'Смотрю'),
              ),
              const PopupMenuItem(
                value: 'remove',
                child: Text('Убрать', style: TextStyle(color: Colors.red)),
              ),
            ],
          ),
        );
      },
    );
  }
}
```

---

## Phase 7 — City / Weather UX

**Цель:** City extraction confirmation, weather as context chip (optional).

**Длительность:** 2-3 дня

### 7.1 City extraction from chat

Когда backend парсит город из ответа персонажа:

```dart
// In ChatBloc, when processing response:

if (response.cityExtracted != null) {
  // Show subtle confirmation
  emit(state.copyWith(
    cityJustExtracted: response.cityExtracted,
  ));

  // Auto-dismiss after 3 seconds
  Future.delayed(const Duration(seconds: 3), () {
    add(const ChatEvent.dismissCityNotification());
  });
}
```

**UI: subtle toast/chip above input:**

```dart
Widget _buildCityConfirmation(String city) {
  return AnimatedSlide(
    duration: const Duration(milliseconds: 300),
    child: Container(
      margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        color: IntegrationColors.weather.withOpacity(0.1),
        border: Border.all(color: IntegrationColors.weather.withOpacity(0.2)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Text('🏙', style: TextStyle(fontSize: 14)),
          const SizedBox(width: 6),
          Text(
            city,
            style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500),
          ),
          const SizedBox(width: 4),
          const Icon(Icons.check_circle, size: 14, color: Color(0xFF4CAF50)),
        ],
      ),
    ),
  );
}
```

### 7.2 Profile: city display

В профиле юзера (если город известен):

```dart
// In user profile section:
if (profile.city != null)
  Chip(
    avatar: const Text('🏙'),
    label: Text(profile.city!),
    backgroundColor: IntegrationColors.weather.withOpacity(0.08),
  ),
```

Weather не показывается отдельно в UI. Вся weather-информация вплетается сервером в сообщения персонажа. Клиент её не рендерит и не запрашивает.

---

## Widget Summary

| Widget | Location | Phase |
|---|---|---|
| `IntegrationSuggestionBubble` | Chat -> suggestion row | 1 |
| `IntegrationCTACard` | Chat -> inline after message | 2 |
| `IntegrationBottomSheet` | Chat -> modal bottom sheet | 2 |
| `IntegrationStatusBadge` | Settings -> integrations | 3 |
| Now playing indicator | Chat -> above input | 5 |
| Spoiler quick-reply chips | Chat -> below message | 6 |
| City confirmation chip | Chat -> above input (temp) | 7 |
| City display chip | User profile | 7 |

## BLoC Summary

| BLoC | New / Changed | Phase |
|---|---|---|
| `ChatBloc` | Changed: `suggestionMeta[]`, `ctaCard`, city extraction, spoiler quick-replies | 1, 2, 6, 7 |
| `IntegrationBloc` | **New**: connection state, connect/disconnect, load from DB | 3 |
| `MusicSyncService` | **New** (service, not BLoC): background sync, history writes | 5 |
| `NotificationService` | Changed: push formatting, timing, deep link | 4 |

## Model Summary

| Model | File | Phase |
|---|---|---|
| `SuggestionMeta` | `models/suggestion_meta.dart` | 1 |
| `CtaCard` | `models/cta_card.dart` | 1 |
| `IntegrationState` | `bloc/integration/integration_state.dart` | 3 |
| `IntegrationEvent` | `bloc/integration/integration_event.dart` | 3 |

## Constants

| File | Content |
|---|---|
| `constants/integration_colors.dart` | Service colors: Apple Music #FA2D48, Calendar #4285F4, TV #9B59B6, YouTube #FF0000, Weather #F39C12, Selfie #E8668A |

## API Contract (client expects from server)

**`chat-stream` response additions:**

```json
{
  "suggestions": ["text1", "text2", "text3", "text4", "text5", "text6"],
  "suggestion_meta": [
    {"type": "normal"},
    {"type": "normal"},
    {"type": "discovery", "service": "apple_music", "serviceColor": "#FA2D48", "icon": "♫"},
    {"type": "normal"},
    {"type": "normal"},
    {"type": "content_action", "service": "selfie", "icon": "📸"}
  ],
  "cta_card": {
    "service": "apple_music",
    "title": "Подключить Apple Music",
    "subtitle": "Буду знать что ты слушаешь",
    "color": "#FA2D48",
    "icon": "♫",
    "action": "connect_apple_music"
  },
  "city_extracted": "Moscow",
  "spoiler_check": {
    "show": "Severance",
    "state": "likely_watched"
  }
}
```

**`cta_card`** — присутствует только когда юзер нажал discovery bubble и персонаж предлагает подключение.

**`city_extracted`** — присутствует только когда персонаж спросил город и юзер ответил (one-time).

**`spoiler_check`** — присутствует когда персонаж спрашивает о сериале в состоянии LIKELY_WATCHED.

## Timeline

| Week | Work |
|---|---|
| 1 | Phase 1: SuggestionMeta model + IntegrationSuggestionBubble + suggestion row update |
| 2 | Phase 2: IntegrationCTACard + IntegrationBottomSheet + OAuth flow wiring |
| 3 | Phase 3: IntegrationBloc + Settings page + Phase 4: push improvements |
| 4 | Phase 5: MusicSyncService + background sync + now-playing indicator |
| 5 | Phase 6: spoiler quick-replies + TV show management + Phase 7: city UX |
| 6 | Integration testing with server, polish, edge cases |

**Critical dependency:** Server Phase 1 (suggestion_engine) must be done before Client Phase 1 can be tested with real data. Use mock `suggestion_meta` for parallel development.
