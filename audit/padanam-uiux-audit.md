# Padanam Android UI/UX Audit

**Build:** `com.padanam.psc` v1.5.0 (versionCode 15, release.10)  
**Device:** Samsung SM-J610F, Android 10, 720×1480 @ 280 dpi, font scale 1.1, system night mode on  
**Audit date:** 2 December 2026  
**Coverage:** admin and learner accounts, dark/light theme, English/Malayalam, 1.3× font test, keyboard states, practice/exam/quiz, results/review, progress, decks, library, settings, accounts, admin console, scan permission, and backup/import/export pickers.

> **Audit complete.** No source code was changed. The app was left on Home, signed in as Administrator, theme back on **System**, font scale **1.1**, and camera permission restored.

## How to read this report

All evidence screenshots and UI XML dumps are under `C:\Users\Code\AppData\Local\Temp\padanam-ui\`. Filenames below are relative to that folder. Screenshots are 720×1480 unless noted. The floating four-square overlay at the top-centre of many screenshots is a Samsung/system overlay and is excluded from findings.

**Severity key**

| Severity | Count | Meaning |
| --- | --- | --- |
| High | 3 | A primary action or piece of feedback is hidden during a core flow. Workarounds exist, but users can easily fail or think the screen is broken. |
| Medium | 7 | Significant friction, misleading information, or an accessibility/responsiveness problem. |
| Low | 14 | Copy, consistency, redundancy, or polish. |

**Result: 3 High, 7 Medium, 14 Low.** No app crash, data loss, or unrecoverable block was found.

## Contents

- [High](#high) — 3 findings
- [Medium](#medium) — 7 findings
- [Low](#low) — 14 findings
- [Security and product notes](#security-and-product-notes)
- [Not app defects](#not-app-defects)
- [Restored state](#restored-state)
- [Suggested first fix batch](#suggested-first-fix-batch)

---

## High

### H1 — Create-set dialog: keyboard hides Cancel/Create

**Screen:** Library → `+` → “New question set”

**Repro:** Tap **Set name** and type. The keyboard opens over the dialog; the **Cancel/Create** row is pushed below the keyboard. Press the keyboard’s **Done** key and the actions return.

**Why it matters:** The primary action disappears during the main input step. An admin can think the dialog is stuck or abandon a set they were creating.

**Evidence:** `21-create-dialog.png` (actions visible without keyboard), `22-create-keyboard.png` (keyboard open, actions hidden), `23-create-scrolled.png` (after Done; actions visible), `22-create-keyboard.xml`.

### H2 — Add-account: keyboard hides the site address and Sign in

**Screen:** Settings → Switch account → Add another account

**Repro:** Tap **Username** or **Password**. The keyboard covers everything from “PADANAM SITE ADDRESS” downward; the site-address field and **Sign in** button are hidden. Press **Done** to reveal them.

**Why it matters:** The user cannot verify which server they are signing into or submit the form while typing.

**Evidence:** `68-add-account.png` (full form), `70-add-account-keyboard.png` (keyboard open; Sign in hidden), `70-add-account-keyboard.xml`.

### H3 — Library search: feedback/results are buried under promos and keyboard

**Screen:** Library → search

**Repro:** Type `zzzz` with the keyboard open. The screen still shows the two promo cards; there is no “No sets match” feedback. Dismiss the keyboard and the message appears below the promos. With a valid query such as `kerala`, the results also start below the “Swipe decks” and “AI capture” cards.

**Why it matters:** Search feels broken until the keyboard is dismissed, and the first screen after typing is promotional content rather than the answer.

**Evidence:** `103-search-empty.png` (query + keyboard, no feedback), `104-search-empty-nokb.png` (keyboard dismissed, “No sets match” below promos), `19-search-results-nokb.png` (valid results below promos), `103`/`104` XML.

---

## Medium

### M1 — Floating tab bar covers page content

**Screens:** Home, Library, Progress, Profile

**Repro:** Stop mid-scroll on any main tab. Rows and labels sit under the translucent pill; at 1.3× font it is worse.

**Why it matters:** Text is obscured, content shows through the bar, and taps near the bottom can hit the bar instead of the row. It is recoverable by scrolling further, but common resting positions are affected.

**Evidence:** `123-home-after-wait.png` (Home daily-goal/quick-action area), `84-after-scan.png` (Library rows), `43-progress.png` (Progress note), `77-profile-admin-mid.png` (“About Padanam” row), `127-profile-bottom-now.png` (Help/Privacy rows), `113-profile-font13.png` (“Your name” at 1.3).

### M2 — Content scrolls under transparent headers

**Screens:** Set detail, Practice setup, Progress, Settings, Admin console

**Repro:** Open each screen and scroll. The page content passes behind the title/back-button area with no solid header background.

**Why it matters:** Body text collides visually with the back button and page title; readability and tap clarity suffer.

**Evidence:** `26-set-detail-bottom.png` (question card under header), `28-exam-setup-scrolled.png` (“Pace” under header), `44-progress-bottom.png` (chart under “Progress”), `64-settings-bottom.png` (download button under header), `108-admin-console-bottom.png` (form under “ADMIN CONSOLE”).

### M3 — Practice setup: question-count chips are clipped by the Start practice CTA

**Screen:** Set detail → Practice

**Repro:** Open the practice setup at its initial scroll position. Only the top halves of the **10** and **All 11** chips are visible; the sticky **Start practice** button covers them. Scrolling down reveals them fully.

**Why it matters:** The count selector is partly hidden, so users may start with the default 10 without noticing “All 11” exists.

**Evidence:** `27-exam-setup.png`, `28-exam-setup-scrolled.png`, `29-exam-setup-scroll2.png`.

### M4 — Practice count is ambiguous: 10 vs 11

**Screen:** Set detail → Practice

**Repro:** Compare the set detail with practice setup. Set detail says **11 questions** and pass mark **5/11**; practice says **10 questions**, pass mark **4/10**, and offers **10 / All 11**.

**Why it matters:** “10 questions · untimed practice” reads like the set total, not a selected subset. Users cannot tell whether they are practising 10 or all 11, and the pass mark changes.

**Evidence:** `24-set-detail.png` (11 questions, 5/11), `27-exam-setup.png` (10 questions, 4/10, chips), `29-exam-setup-scroll2.png` (“All 11”).

### M5 — Offline library contradicts itself

**Screen:** Settings → Offline library

**Repro:** Scroll to “Downloaded questions”. The card simultaneously says **“4 sets · 39 questions cached”**, **“NOT DOWNLOADED”**, and **“never downloaded as a complete copy”**, then offers **Download for offline** and says **“Every set, option, answer and explanation is stored on this phone.”**

**Why it matters:** The user cannot tell whether offline data is present, partial, or absent; the download button looks both redundant and necessary.

**Evidence:** `114-settings-restore.png`, `115-theme-system.png`, `63-settings-appearance.xml`, `64-settings-bottom.xml`.

### M6 — Progress “Focus next” shows 100% accuracy while overall and subject are 10%

**Screen:** Progress → By subject → “Focus next: General”

**Repro:** Submit a 1/10 practice, then open Progress. The page shows 10% accuracy and 10% for General Knowledge, but the focus card says **“1 questions · 100% accuracy · tap to browse”**.

**Why it matters:** The recommendation contradicts the score and can make a weak topic look mastered. The label may mean “accuracy on attempted questions”, but it is not explained.

**Evidence:** `43-progress.png`, `44-progress-bottom.png`.

### M7 — 1.3× font scale clips a primary CTA and rows

**Screens:** Home, Library, Profile

**Repro:** Set the system font size to largest (1.3× in the audit), reopen Home/Library/Profile.

**What happens:** Home’s **Browse topics** becomes **“Browse to…”**; the tab bar covers more of the daily-goal area. Library metadata/dates truncate. Profile’s **“Your name”** row is hidden under the tab bar.

**Why it matters:** Accessibility users lose the full action label and content; this should be part of the layout/inset fix.

**Evidence:** `111-home-font13.png`, `112-library-font13.png`, `113-profile-font13.png`.

---

## Low

### L1 — Pluralization errors

- Progress: **“1 subjects”** (`43-progress.png`) and **“1 questions”** in the focus card (`43`/`44`).
- Admin console: **“1 accounts”** (`107-admin-console.png`).
- **Repro:** Create one subject or one learner and open those screens.
- **Why:** Small but very visible credibility/polish issues.

### L2 — Raw provenance tokens `demo` and `import` are shown to users

- Set detail displays badges **DEMO SET** / **IMPORTED** and metadata lines **“Geography · 10 questions · demo · 15 Nov”** and **“General Knowledge · 11 questions · import · 19 Nov”**.
- **Repro:** Open a demo set or an imported set.
- **Why:** Developer/source values leak into the UI; it looks unfinished.
- **Evidence:** `24-set-detail.png`, `85-set-detail.png`, `86-set-detail-ml.png`.

### L3 — Set detail repeats the same stats twice

- The hero card already shows **BEST / ATTEMPTS / PASS MARK**; a second card immediately repeats **QUESTIONS / BEST / ATTEMPTS**.
- **Repro:** Open any set and look below the hero buttons.
- **Why:** Redundant content pushes the question list down and makes the hierarchy noisy.
- **Evidence:** `24-set-detail.png`, `85-set-detail.png`.

### L4 — Top-bar magnifier clears the query instead of focusing search

- The magnifier’s accessibility label is **“Clear search”**, and tapping it empties the field. The in-field **X** already clears the query.
- **Repro:** Type a query, then tap the top-bar magnifier; the query disappears.
- **Why:** Unexpected destructive action and an icon/label mismatch. It also removes the only visible way to re-focus the field.
- **Evidence:** `103-search-empty.png` (query + X), `105-magnifier.png` (empty after tapping magnifier), `LibraryScreen.kt` line 169.

### L5 — “Admin view” is duplicated and mis-grouped

- Settings → **Appearance** contains an **Admin view** toggle. Profile → **Preferences** contains another **Admin view** toggle, next to **Admin console**.
- **Repro:** Open both screens and compare.
- **Why:** Two entry points for one setting; “Appearance” is the wrong category; users may wonder whether they are different switches.
- **Evidence:** `114-settings-restore.png` / `115-theme-system.png` (Settings), `77-profile-admin-mid.png` / `127-profile-bottom-now.png` (Profile).

### L6 — “AI & database settings” opens general Settings

- Profile → Support → **AI & database settings** opens the general **Settings** screen (server address, theme, offline library). There are no AI or database controls.
- **Repro:** Profile → Support → AI & database settings.
- **Why:** The label promises a destination that does not exist; the only relevant control is the server address. Rename it or expose the actual settings.
- **Evidence:** `128b-profile-scroll.png` (row), `129-ai-db-settings.png` (destination).

### L7 — “Help & feedback” offers no way to send feedback

- The dialog only has **Got it**; the text says feedback goes to the builder, but there is no email, form, or link.
- **Repro:** Profile → Support → Help & feedback.
- **Why:** The row is a dead end for its stated purpose.
- **Evidence:** `130-help-feedback.png`.

### L8 — Internal implementation names in user-facing copy

- Progress: **“…submitted on this device and in Neon.”**
- Settings/About: **“Room offline cache”** and **“…never stored in Neon.”**
- Privacy: **“The AI provider key stays in Cloudflare.”**
- **Repro:** Read the Progress footer, Settings About section, and Privacy dialog.
- **Why:** Jargon and backend names are exposed; “Neon” especially looks like a typo to a normal user. No secret is exposed, but the copy should be user-facing.
- **Evidence:** `44-progress-bottom.png`, `64-settings-bottom.xml`, `131-privacy-security.png`.

### L9 — Quiz, palette, and deck study are top-heavy with tiny helper text

- Quiz and deck study have a large empty lower half; the palette has a large empty middle. The quiz helper **“Tap an option…”** and footer **“0 answered · 0 flagged”** are small and low-contrast.
- **Repro:** Start practice; open the palette; start a deck.
- **Why:** Wasted space and weak hierarchy; the smallest text is the hardest to read for low-vision users. Not a functional bug.
- **Evidence:** `30-quiz.png`, `34-quiz-palette.png`, `56-deck-study.png`, `57-deck-card.png`.

### L10 — Bottom footers crowd the system gesture area

- Scan footer **“Keep the page flat…”** sits at the bottom edge; the practice footnote **“Pick your language, then begin”** and quiz footer are also very close to the gesture bar.
- **Repro:** Open scan/practice/quiz with gesture navigation enabled.
- **Why:** The app is edge-to-edge; the bottom safe-area inset should keep text above the gesture area.
- **Evidence:** `82-scan.png`, `83-scan-live.png`, `28-exam-setup-scrolled.png`, `30-quiz.png`.

### L11 — Leave-attempt dialog has three competing actions

- **Keep progress** appears as a standalone text action, with **Cancel** and **Abandon** side-by-side. “Cancel” and “Keep progress” both mean stay; “Abandon” is destructive and sits next to Cancel.
- **Repro:** Start practice → `X` (close).
- **Why:** Hesitation and risk of accidental abandon. It works when tapped correctly; this is a layout/wording observation, not a functional break.
- **Evidence:** `91-leave-dialog.png`, `93-leave-dialog.xml`.

### L12 — Deck topic back arrow is on the right

- Deck topic screens put the left-pointing back arrow at **top-right**; every other subpage (Settings, Accounts, Admin console, Set detail) puts it at top-left.
- **Repro:** Home → Swipe deck → open a topic.
- **Why:** Inconsistent navigation convention.
- **Evidence:** `55-deck-topic.png`, `60-deck-next.png`; compare `114-settings-restore.png`.

### L13 — “Answer type: One of A–F” while the quiz renders A–D

- Practice setup says **“One of A–F”**; the quiz consistently shows four options, **A–D**.
- **Repro:** Open practice setup, then start the quiz.
- **Why:** The instruction does not match the screen; users may expect six options. If the schema supports A–F, the copy should say “one of the options” or show the actual count.
- **Evidence:** `27-exam-setup.png` / `28-exam-setup-scrolled.png`; `30-quiz.png` / `33-quiz-grid.png`.

### L14 — Create-set helper text is clipped

- The dialog shows **“The set starts empty. Add questions from its detail”** — the source text is **“detail screen.”** The final word/period is clipped at the dialog edge.
- **Repro:** Library → `+` → scroll the dialog to the bottom with the keyboard closed.
- **Why:** Incomplete sentence; another symptom of the dialog’s fixed width/inset handling.
- **Evidence:** `23-create-scrolled.png`; `LibraryScreen.kt` line 503.

---

## Security and product notes

**Saved admin login needs no password.** The Accounts screen explicitly says *“Every login saved on this phone opens without a password”* and *“Anyone who can unlock this phone can switch back to the saved administrator login without typing the password.”* This may be an intentional convenience, but if the phone is shared or left unlocked, a learner can enter the admin account and edit the library. Consider a PIN/biometric gate for switching into an admin login.

**Evidence:** `66-accounts.png`.

**No secret material was displayed in the audited UI.** Settings/Privacy state that the AI/database key stays on the server, and the Settings “Secrets” row says “Stored on the server, not in the app.” This was a UI review, not a binary/APK secret scan. The site address is visible and editable; that is configuration, not a secret.

---

## Not app defects

- **Top-centre four-square overlay** — Samsung/system overlay; it also appears on the launcher.
- **Black camera preview** — secure surface; the app’s scan UI itself renders correctly.
- **Android permission dialogs and the stock file picker** — system UI; the empty “Recent / No items” picker state is not Padanam.
- **“Google Play services keeps stopping”** in `17-search-results.png` — a system process crash, not Padanam. The search evidence uses `103`, `104`, and `19` instead.
- **“Good night” greeting / 10.5-hour quiz timer** — the device clock rolled through the audit (it was after 11 PM, later after midnight). The greeting and elapsed timer matched the clock; no app bug.
- **Underline under the “Questions” heading** — Bricolage font glyph tail on the “Q”, not a rule or layout defect.
- **Three-button leave dialog** — kept as L11 only as a minor wording/layout observation; “Keep progress” works when tapped correctly.

---

## Restored state

- Theme: **System** (dark), verified in Settings.
- Font scale: **1.1**, verified via `settings get system font_scale`.
- Camera permission: **granted**, restored after the permission test.
- Session: Administrator `@admin` still signed in; learner `@user` still saved.
- Current screen: Home.
- Version: **1.5.0 / versionCode 15**.
- **No source files were modified.**

---

## Suggested first fix batch

When fixes are requested, the highest-impact first batch is **H1–H3** (keyboard insets and search feedback), then **M1–M3** (tab bar/header insets and the practice-count selector). None of those require data migration.
