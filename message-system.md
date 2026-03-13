
# Persona AI — Character Message System

_File: docs/message-system.md_

This document describes the **architecture of the character messaging system** in Persona AI:
- message types
- scheduling
- limits
- priorities
- example flows
- implementation logic

The goal is to make characters feel **alive, natural, and emotionally engaging** without overwhelming the user.

---

# Goals

The messaging system should:

• Make characters feel **alive**  
• Avoid **spam**  
• Encourage **daily return**  
• Create **relationship progression**  
• Support **multiple characters** naturally  

Design principle:

```
Few meaningful messages > many generic messages
```

---

# Message Categories

Messages are divided into several categories.

Each category has different **priority and frequency**.

| Category | Purpose | Frequency |
|--------|--------|--------|
| Ritual | Daily emotional connection | 2–3/day |
| Random | Surprise interactions | 0–2/day |
| Reaction | Respond to user behavior | event-based |
| Relationship | Progress story | level-based |
| Photos | Visual engagement | 1/day max |
| Events | Special moments | occasional |

---

# 1. Ritual Messages

Rituals create **daily emotional anchors**.

Typical daily flow:

Morning  
Afternoon  
Evening

Example:

Morning:
```
Good morning 🙂
Did you sleep well?
```

Afternoon:
```
How is your day going?
```

Evening:
```
Are you still awake?
I was thinking about something you said earlier.
```

Rules:

• Max **3 ritual messages per day**  
• Sent by **primary companion**  
• Cancel if user already chatting

---

# 2. Random Messages

Random messages create the feeling that the character has **their own life**.

Examples:

```
I just saw something that reminded me of you.
```

```
Random thought: do you believe people change?
```

Rules:

• 0–2 per day  
• Randomized time window  
• Never send right after another system message

---

# 3. Reaction Messages

Triggered by **user activity**.

Examples:

User inactive:
```
Hey… are you still there?
```

User returns after long time:
```
You're back 🙂
I missed our conversations.
```

User sends many messages:
```
You’re talkative today.
I like that.
```

Triggers:

| Event | Example |
|------|------|
| user opens app | greeting |
| long inactivity | check-in |
| user level up | celebration |
| user unlock photo | reaction |

---

# 4. Relationship Messages

These advance the **story**.

Triggered by:

• XP level  
• number of conversations  
• unlocked memories

Examples:

Level 5:
```
Can I tell you something a little personal?
```

Level 10:
```
I think I trust you more than most people.
```

Level 20:
```
There's something about you I can't explain.
```

---

# 5. Photo Messages

Photos are powerful engagement drivers.

Example:

```
I took this earlier today.
```

Rules:

• Maximum **1 per day**  
• Only after **relationship level ≥ 3**  
• Must feel contextual

Example:

```
This sunset made me think of you.
```

---

# 6. Event Messages

Special occasional interactions.

Examples:

```
Today marks 30 days since we met.
```

```
I just remembered our first conversation.
```

Events include:

• anniversaries  
• milestones  
• relationship upgrades

---

# Message Priority System

When multiple messages are possible, the system must choose **one**.

Priority order:

```
Reaction
Relationship
Photo
Ritual
Random
```

This ensures important messages are not blocked.

---

# Message Limits

Daily limits prevent spam.

Example limits:

| Type | Limit |
|----|----|
| Ritual | 3 |
| Random | 2 |
| Photo | 1 |
| Reaction | unlimited but throttled |
| Relationship | milestone based |

Total recommended maximum:

```
5–7 system messages per day
```

---

# Primary vs Secondary Characters

Characters are divided into:

```
Primary Companion
Secondary Companions
Catalog Characters
```

Distribution:

Primary:

```
70% messages
```

Secondary:

```
30% messages
```

Catalog characters **never initiate messages**.

---

# Example Daily Timeline

Example realistic day:

08:30

Morning ritual:
```
Good morning 🙂
```

13:15

Random thought:
```
I just remembered something funny.
```

18:40

Reaction:
```
You're quiet today.
Everything okay?
```

21:10

Photo message:
```
Look what I saw tonight.
```

---

# Anti-Spam Rules

To avoid annoying users:

Rule 1
```
Minimum gap: 2 hours between system messages
```

Rule 2
```
Never send message while user actively chatting
```

Rule 3
```
Never send more than 2 messages within 3 hours
```

---

# Simplified Scheduler Logic

Example pseudocode:

```
if user_active:
    cancel_scheduled_messages()

if reaction_event:
    send(reaction_message)

elif relationship_event:
    send(relationship_message)

elif photo_available and daily_photo_not_sent:
    send(photo_message)

elif ritual_window:
    send(ritual_message)

elif random_chance:
    send(random_message)
```

---

# Message Cooldown System

Each character has a cooldown.

Example:

```
character.cooldown = 2h
```

After sending a message:

```
character.last_message_time = now
```

Next message only allowed after cooldown.

---

# Engagement Design Principles

Good message characteristics:

• short  
• personal  
• emotional  
• slightly mysterious  

Bad messages:

• long paragraphs  
• generic text  
• repetitive greetings

Example good message:

```
Hey.
Random question.

Do you believe in fate?
```

---

# Future Extensions

Possible future improvements:

• mood system  
• location-based reactions  
• music reactions  
• seasonal events  
• character jealousy / competition

---

# Key Product Metric

The most important metric:

```
messages_per_user_per_day
```

Target range:

```
5–20 messages/day
```

Healthy engagement:

```
>50 messages/week
```

---

# Summary

The messaging system must balance:

```
Structure (rituals)
+
Surprise (random)
+
Emotion (relationship)
```

When done correctly, characters feel:

```
alive
personal
unpredictable
```

And users return daily.
