# Diaspora Nearby — Workspace Rules

## UI & Visual Design Invariants

### 1. Strictly Borderless Containers & Controls (Opacity-Only Contrast)
- **No Borders Anywhere**: Never add borders, strokes, or outlines to buttons, pills, chips, badges, cards, sections, banners, modals, inputs, or any other containers across the Flutter app (`lib/`) or the website (`landing/`, `web/`).
  - **Flutter (`lib/`)**:
    - Do **not** use `Border.all(...)`, `Border(...)`, `BoxDecoration(border: ...)`, `RoundedRectangleBorder(side: BorderSide(...))`, `StadiumBorder(side: ...)`, or `OutlineInputBorder(borderSide: BorderSide(...))` with visible colors. Always use `BorderSide.none` or omit `border` / `side`.
    - Prefer `AppTheme.cardDecoration(context)`, `AppTheme.innerDecoration(context)`, `AppTheme.elevationColor(context, level)`, or a minimum background fill opacity (e.g. `color.withValues(alpha: 0.08)`–`0.15`) for contrast against the parent surface.
  - **Website (`landing/`, `web/`)**:
    - Do **not** use CSS `border`, `outline`, or inset border `box-shadow` rings on cards, pills, badges, buttons, sections, or banners.
    - Achieve separation and hierarchy exclusively through subtle background tinting / minimum background opacity (e.g. `background: rgba(255, 255, 255, 0.04)`–`0.08` or surface elevation tokens).

### 2. Popup Modals & Bottom Sheets (Max 8px Horizontal Margin & Blurred Backdrop)
- **Maximum 8px Horizontal Margin**: All popup modals (`Dialog`, `AlertDialog`, custom modal overlays, and floating bottom sheets) must have a horizontal margin of at most `8px` (`<= 8px`) so they sit close to the screen edges and maximize horizontal space.
  - **Flutter (`lib/`)**:
    - On every `Dialog` and `AlertDialog`, always set `insetPadding: const EdgeInsets.symmetric(horizontal: 8, vertical: 24)` (never rely on Flutter's default `40px` horizontal `insetPadding`).
    - On `showModalBottomSheet`, use full width (`0px` horizontal margin) or at most `8px` horizontal margin.
  - **Website (`landing/`, `web/`)**:
    - On mobile viewports, modal overlays must use at most `8px` horizontal margin (`margin-inline: 8px` or `width: calc(100vw - 16px)`).
- **Blurred Screen Backdrop**: Every popup modal (`showDialog`, `showModalBottomSheet`, and web modals) must blur the underlying screen (`BackdropFilter(filter: ImageFilter.blur(sigmaX: 10, sigmaY: 10), ...)` in Flutter; `backdrop-filter: blur(10px)` on web) for a clean view.

## Messaging & Positioning Invariants (Internal — Not Public-Facing)

### 3. Canonical App Subtitle & Never Preemptively Mention "Street Address"
- **No Preemptive Street-Address Disclaimers**: Never write `"exact street address is NEVER shared"`, `"exact address NEVER shared"`, `"anwani yako kamili haionyeshwi"`, or similar defensive disclaimers in social bios, video scripts, captions, YouTube descriptions, comments, or marketing copy. Saying this preemptively implies Diaspora Nearby collects home street addresses in the first place.
- **Canonical Official App Subtitle**: Standardize all bios, video descriptions, scripts, captions, and social messaging on our official app subtitle:
  > **"Discover and Connect with people from your home country nearby and across the world"**
  (Swahili equivalent: *"Gundua na ungana na Watanzania wenzako walio karibu nawe na duniani kote"*).
- **Core Consumer Feature Pillars to Highlight Across Daily Episodes**: Nearby & global discovery (living nearby or passing through), **Dual Geographic Identity**, **Dual-Geography Community Chats**, **Community Events**, and **Home Country Live Radio Broadcasts** (zero crypto/token/loan jargon).
- **Internal Rule Only**: Keep this guidance internal to prompts, code, and agent rules; never echo meta-instructions into public-facing copy.

### 4. Look #5 Veo 3.1 Visual Consistency & Self-Healing QA Invariant
- **Match Reference Props Exactly**: In our Look #5 studio reference images (`1_peter_closeup_look5.png`, `2_amara_closeup_look5.png`, `3_wide_two_hosts_look5.png`), **neither Peter nor Amara wears glasses or headphones on their heads**.
- **Positive-Only Visual Prompts (ZERO Forbidden Prop Words)**: NEVER write the words `glasses`, `eyeglasses`, `spectacles`, `eyewear`, `headphones`, `headset`, or `earphones` anywhere inside a Veo 3.1 prompt — not even negated (`"no glasses"`, `"no headphones"`), because video diffusion models still activate those tokens and hallucinate the objects onto the hosts. Instead, always describe ONLY positive visible reality:
  - Peter (`1_peter_closeup_look5.png`): `"bald Black man with a clean bare face and bare ears, wearing an olive green collared overshirt over a white crewneck tee"`
  - Amara (`2_amara_closeup_look5.png`): `"Black woman with dark box braids and bare ears, wearing a tan knit sweater"`
  - Wide (`3_wide_two_hosts_look5.png`): `"medium wide two-shot of both podcast hosts seated across the wooden studio table — on the left a bald Black man with a clean bare face in an olive green collared overshirt over a white tee, on the right a Black woman with dark box braids in a tan knit sweater — everything resting on the table stays completely still and untouched"`
- **Always Verify Start Frame & 6-Frame Self-Healing Continuity**: Before generating, lint every prompt (`produce_veo3_episode.cjs --validate`) to confirm zero forbidden prop words, zero `"co-host"` mentions in solo closeups (prevents stray hands entering the frame edge), exact Start Frame lock (`1_peter_closeup_look5.png` / `2_amara_closeup_look5.png` / `3_wide_two_hosts_look5.png`), and 15–24 word spoken pacing (`14–17` words on wide outros, avoiding early goodbye waves before speech ends so lips stay synced through the final word). After generation, run the automated **6-frame temporal continuity + lip-sync audit** (`0.4s`, `1.8s`, `3.3s`, `4.8s`, `6.2s`, `7.6s` + wide face zooms + `lastSpeechSec` lip-sync check) on every 8s clip and automatically self-heal (reshoot failed video scenes or bump Seed-VC diffusion steps `14/22 -> 28`) until 100% of scenes pass clean before mastering.

### 5. Official Diaspora Nearby Business/Brand Pages ONLY (Never Personal Accounts)
- **Strict Account Separation**: Never post, share, upload, pin, comment, or run automated outreach on Peter Swai's **personal TikTok (`@peter_kilaba`)** or **personal Facebook profile (`PeterKilabaSwai`)** — those personal accounts are reserved for other ventures.
- **Approved Brand Channels Only**: Publish and engage **exclusively** on official Diaspora Nearby business/brand pages:
  - **YouTube:** `@DiasporaNearby` (`UCH5-3GqnuWxoTDLTv0MSHAg`)
  - **Facebook Page:** `Diaspora Nearby` (`455143491012634`, always acting strictly as the Page)
  - **Instagram Business:** `@diasporanearby`
  - **TikTok Brand Account:** `@diaspora.nearby` (ALWAYS verify logged-in handle is `@diaspora.nearby` before uploading, with native `AI-generated content` toggle ON — NEVER post to `@peter_kilaba`)
  - *(X and LinkedIn are disabled.)*

### 6. Native Platform AI Settings ONLY (Never Write AI Disclaimers in Captions or Descriptions)
- **Zero Written AI Disclaimers in Copy**: Never write prose disclaimers such as `"(Studio visuals & voice enhanced with AI production tools.)"`, `"Created with AI"`, `"AI-generated video"`, or similar text inside Facebook captions, Instagram captions, YouTube descriptions, TikTok captions, comments, or bios.
- **Use Each Platform's Own Official Setting Only**: Handle AI disclosure exclusively through each platform's built-in native disclosure control (`containsSyntheticMedia: true` on YouTube API, native `Add AI label` toggle on Instagram, native `AI-generated content` toggle on TikTok `@diaspora.nearby`, and native Meta AI info setting on Facebook).
