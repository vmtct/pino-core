---
title: Piner UI Language and Journey Context
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-team-os
related_adrs:
code_modules:
---

# Piner UI Language and Journey Context

## Intent

Standardize Piner's learner/Parent-facing language, Vietnamese typography safety, primary-navigation labels, and the presentation behavior of the current-package context inside Journey.

This specification refines presentation only. It does not rename canonical backend/domain concepts such as Home, Journey, Collection, Explore, Booking, Session, Artifact, Evidence, Subscription, `FREE_EXPLORE`, `OPEN_STUDIO`, or `PREMIUM_SESSION` in Core APIs and architecture documents.

## Language doctrine

Piner is primarily a Vietnamese Parent/learner experience.

Parent-facing UI should use natural Vietnamese rather than expose internal English/domain terminology where a clear Vietnamese expression exists.

Brand/product names remain unchanged where they are intentional product names:

- PINO
- PianoHouse
- ArtChitect
- Little Piner
- Open Studio
- Premium

Internal/domain language may remain English in code, APIs, logs, Team-only identifiers, and architecture documentation.

## Primary navigation labels

Canonical surface concepts remain Home / Journey / Collection / Explore internally.

The approved Vietnamese learner-facing labels are:

- Home -> `Trang chủ`
- Journey -> `Hành trình`
- Collection -> `Thành quả`
- Explore -> `Khám phá`

`Thành quả` is preferred over a literal `Bộ sưu tập` because the surface contains artwork, recordings, milestones, moments, and other durable learner-owned outcomes rather than only collectible objects.

The active navigation item must be visually obvious through more than text color alone. The approved direction is a restrained focused state using a soft background/pill treatment plus stronger icon/text emphasis.

## Learner-facing access vocabulary

The learner-facing name for the non-Premium access tier is now:

`Khám Phá`

Do not render `Free` or `Miễn phí` in learner/Parent-facing Piner UI.

This is a presentation rule only. Canonical internal states such as `FREE_EXPLORE`, Free eligibility, Free weekly claim semantics, and related policy names may remain unchanged in Core and Team-facing architecture.

Where Piner presents the two Explore access families side by side, the approved learner-facing type labels are:

- `OPEN_STUDIO` -> `Khám Phá`
- `PREMIUM_SESSION` -> `Premium`

`Open Studio` remains the activity/product name and may still appear in titles or explanatory copy. The access-type badge itself should use `Khám Phá`, not `Open Studio` or `Free`.

Likewise, `Premium Session` remains a canonical/internal session family, while the compact learner-facing type tag is simply `Premium`.

## Parent-facing terminology

Preferred mappings include:

- Current package -> `Gói hiện tại`
- Trial Premium -> `Dùng thử Premium`
- Expired -> `Đã hết hạn`
- Re-enrolled -> `Đã tiếp tục Premium`
- Current project -> `Dự án đang thực hiện`
- Current repertoire -> `Bài đang học`
- Foundation -> `Nền tảng`
- Fundamental -> `Cơ bản`
- Expansion -> `Mở rộng`
- Specialization -> `Chuyên đề`
- Practice support -> `Luyện tập tại nhà`
- Practice Resource -> `Tài liệu luyện tập`
- Starter Sheet -> `Bản nhạc khởi đầu`
- Journey Sheet -> `Bản nhạc hành trình`
- Specialty Sheet -> `Bản nhạc chuyên đề`
- Worksheet -> `Phiếu hướng dẫn`
- Hand map / hand-position support -> `Hướng dẫn thế tay`
- Reference audio -> `Bản nghe mẫu`
- Recording -> `Bản ghi âm`
- Artwork -> `Tác phẩm`
- Music -> `Âm nhạc`
- Milestone -> `Cột mốc`
- Moment -> `Khoảnh khắc`
- Free -> `Khám Phá`
- Upcoming -> `Sắp diễn ra`
- Premium Session access tag -> `Premium`

Technical status words should be translated into parent-legible outcomes rather than exposed as raw state-machine labels.

Examples:

- Booking(PENDING) -> `Đăng ký · đang chờ xác nhận`
- CONFIRMED -> `Đã xác nhận`
- CANCELLED -> `Đã hủy`
- REJECTED -> `Không được xác nhận`
- Staff confirm -> `PINO xác nhận`
- Staff cancel -> `PINO hủy`

The canonical entity remains Booking in Core. Parent-facing UI does not need to teach families the word `Booking`.

## Tone

Prefer plain, calm Vietnamese over literal translations of internal system language.

Examples:

- `Progression locked` should be rendered as `Tiến trình đang tạm dừng` or equivalent parent-legible copy rather than a harsh literal lock message.
- `Journey starts when the child enters a Premium Path` should be expressed as `Hành trình bắt đầu khi con tham gia một chương trình Premium.`
- `Khám Phá` should be explained as a complete Open Studio exploration experience rather than a broken Premium shell.

## Vietnamese typography safety

Every production font used in Piner must contain reliable Vietnamese glyph coverage.

Target design direction:

- display/headings: `Lora` or another approved Vietnamese-safe editorial serif;
- body/UI: `Be Vietnam Pro` or another approved Vietnamese-safe sans serif.

Prototype/runtime implementations must include robust Vietnamese-safe system fallbacks and must never render missing, split, substituted, or detached Vietnamese diacritics.

Acceptance includes visual testing of representative characters such as:

`ă â đ ê ô ơ ư á à ả ã ạ`

Typography correctness is a functional requirement for Vietnamese Piner UI, not decorative polish.

## Typography readability floor

Learner/Parent-facing Piner text must not render below `10px` at the intended baseline viewport.

`10px` is a readability floor, not a universal target size. The visual hierarchy must remain intact:

- tertiary metadata may sit at or near the floor;
- secondary descriptions and labels remain visibly larger than the smallest metadata where hierarchy requires it;
- primary body text, controls, values, titles, and display headings retain progressively larger sizes;
- raising the floor must not flatten all small text into one undifferentiated size.

When an older/prototype component uses several sub-10px tiers, the implementation should scale those tiers upward proportionally or by a comparable stepped hierarchy rather than simply changing every small label to exactly `10px`.

This rule applies to learner/Parent-facing textual UI, including Home, Journey, Thành quả, Khám phá, Practice, Booking/lifecycle states, bottom navigation, and Household/Parent shell. Internal Founder/audit controls are not product typography authority.

## Current package accordion

The Journey `Gói hiện tại` section is contextual information, not the primary learner-progress content.

It should be collapsible so the Journey itself remains visually dominant.

Default presentation by access state:

- Trial -> expanded by default;
- Expired Trial/Premium -> expanded by default;
- Active Premium -> collapsed by default;
- Re-enrolled / resumed Active Premium -> collapsed by default.

The Parent may manually expand or collapse the section at any time.

When collapsed, the section should retain a compact summary sufficient for orientation, such as:

- package/access label;
- recurring day(s);
- selected time/window;
- package end date where available.

When expanded, it continues to expose the approved package context:

- start date;
- end date;
- recurring day(s);
- time/window;
- schedule mode;
- Trial/Active/Expired state;
- relevant continuation CTA for expired state.

The expanded card should not repeat an additional prose footer that merely restates package length or schedule mode when those facts are already represented in structured fields.

The toggle affordance should use a plain directional arrow (`↓` collapsed, `↑` expanded) rather than a decorative chevron glyph.

This behavior does not change the canonical package/subscription state and does not hide expiry when the learner is Trial or Expired, because those states default to expanded.

## Acceptance Criteria

- All learner/Parent-facing primary navigation uses `Trang chủ`, `Hành trình`, `Thành quả`, and `Khám phá`.
- The active primary navigation item is visually focused through a clear non-color-only treatment.
- Product names such as Open Studio, Premium, PianoHouse, ArtChitect, and Little Piner remain intentional brand terms.
- Learner/Parent-facing Piner does not render the access-tier words `Free` or `Miễn phí`; use `Khám Phá`.
- Explore access-type badges use `Khám Phá` and `Premium` while canonical Core session types remain unchanged.
- Parent-facing surfaces do not unnecessarily expose raw English state-machine terminology.
- `Collection` is presented to families as `Thành quả` while the canonical domain concept may remain Collection internally.
- Vietnamese headings and body copy render complete diacritics without missing/split glyphs.
- Learner/Parent-facing textual UI does not render below the approved `10px` floor at the baseline viewport.
- Small-type hierarchy remains visibly differentiated rather than flattening every small label to the same size.
- Journey current-package context is collapsible.
- Trial and Expired default the package section open.
- Active Premium and resumed Premium default the package section closed.
- Collapsed package context still gives enough schedule/expiry orientation for a Parent.
- Expanded package context does not duplicate a prose package footer already represented by structured fields.
- Package accordion uses `↓` for collapsed and `↑` for expanded.
- The localization/presentation layer does not rename canonical Core entities or change business rules.

## Prototype

V16 of the local Piner prototype validates:

- Vietnamese-safe typography fallbacks;
- Vietnamese primary navigation labels;
- visible active-nav focus treatment;
- broad Parent-facing terminology localization;
- `Thành quả` as the learner-facing Collection label;
- collapsible package context with Trial/Expired expanded and Active Premium/resumed Premium collapsed by default.

V20 extends the presentation audit with a Piner-wide learner-facing typography floor. Prototype text below the final small-text hierarchy is scaled upward so the smallest learner/Parent text is at least `10px` while relative tiers remain differentiated.

V21 further validates the `Khám Phá` learner-facing access vocabulary, `Khám Phá` / `Premium` Explore type tags, directional package arrows, CMS-style image slots, and the current visual-polish direction.

The prototype remains mock/presentation state and performs no Core writes.

## Related

- `piner-member-space.md`
- `piner-journey-surface-semantics.md`
- `piner-membership-lifecycle.md`
- `piner-open-studio-request-flow.md`
- `piner-explore-session-types.md`
