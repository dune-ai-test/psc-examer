# Padanam · Kerala PSC quiz app

Padanam turns photographs of printed PSC question papers into a private,
offline-first quiz library. The Android app uses Kotlin and Jetpack Compose and
is the companion to the Padanam web app in `web/`.

Accounts, the question library and every attempt live in the same Neon
workspace as the website. The app itself carries **no Gemini key and no database
password**; every privileged call goes through the deployed Cloudflare Pages
functions (`/api/auth`, `/api/admin`, `/api/sync`, `/api/scan`).

## What it does

- **Sign in once** — the same admin-created username and password work on the
  web and on Android. The admin can also open a console inside the app.
- **Scan or import questions** — administrators capture up to 8 pages and pick
  **Question set** for four-option MCQs or **Deck cards** for one question and
  one answer per card. The bilingual draft can be reviewed before it is saved as
  a new set, appended to an existing topic, or written to a new or existing
  shared deck subtopic.
- **Bilingual quiz** — every question carries English and Malayalam text. The
  language switch changes question content only.
- **Practice and mock exams** — choose question count and duration, resume an
  active exam after leaving the app, or finish early with confirmation.
- **Saved scores** — every attempt is written to Room with a self-contained
  answer snapshot and synced to the account workspace when auto-sync is on.
- **Swipe decks** — one question and one answer at a time, grouped by main topic
  and subtopic. Swipe or tap **Known** / **Again**, undo the last swipe, review
  the missed pile, or shuffle another round. Learned state syncs with the
  account; the current round stays on this phone.
- **Shared scanned decks** — the administrator can copy a reviewed scan into an
  optional second Neon database. Every signed-in account then sees those cards
  in its deck library alongside assigned sets.
- **Offline first** — Room is the source of truth. A signed-in session keeps
  working offline; the next sync merges both sides by timestamp.
- **Library assignment** — an admin assigns sets from the shared cloud library
  to a learner. The learner receives a copy in their own workspace; their
  attempts never change the admin's library.
- **Reminders and profile** — name, daily goal, language and notification
  preferences sync with the same account.

## Roles

| Role | Can do |
| --- | --- |
| Administrator | Scan/import sets, append questions, rename sets, export JSON, sync the admin library, create learners, reset learner passwords, assign sets |
| Learner | Practise, take mock exams, review attempts, edit their profile; scanning and library edits are hidden |

The administrator is bootstrapped from `ADMIN_USERNAME` / `ADMIN_PASSWORD` on
the server. Learner accounts are created in the admin console.

## Screens

| Screen | Notes |
| --- | --- |
| Login / loading | Site address, username, password; session restore on launch |
| Home | Active exam, daily goal, quick actions, recent sets, attempt strip |
| Library | Search, subject filters, empty state, set cards |
| Progress | Score trend, accuracy, streak, recent attempts |
| Profile | Editable name, goal, language, history, admin entry, settings |
| Scan camera | Live CameraX preview, flash, lens flip, Question set / Deck cards switch, SINGLE / MULTI / BATCH |
| Analysing / review | File card, percentage, stage checklist, draft preview, new-set or append destination picker; deck scans show a card preview plus **Create a new deck** / **Continue an existing deck** targets |
| Scan result | Saved banner, confidence chips, correct options, actions |
| Exam setup | Practice/mock segmented control, count and duration chips |
| Question | Custom timer/counter, palette, flags, leave and submit dialogs |
| Results | Pass/fail hero, breakdown, stat tiles, share and review |
| Set detail | Hero, stats, language switch, question previews, attempts |
| Deck library | Overall progress, continue strip, topic cards and subtopic tiles |
| Deck study | One-card reveal, swipe or buttons, undo, missed-pile review and shuffle |
| Answer review | Filters, stored answer cards, correct/selected visuals |
| Admin console | Learners, create account, sync admin library, reset learner password, assign sets |
| Settings | Account, site address, cloud sync, backups, sign out |

## Tech stack

| Layer | Choice |
| --- | --- |
| Language / UI | Kotlin 2.0.21, Jetpack Compose, Material 3 |
| Build | AGP 8.7.3, min SDK 26, target/compile SDK 35 |
| Persistence | Room 2.6.1 (offline cache), DataStore Preferences (session/settings) |
| Networking | OkHttp 4.12 + kotlinx.serialization |
| Images | CameraX 1.4.1, Coil 2.7, ExifInterface |
| Background | WorkManager 2.10 (study reminders) |
| Cloud | Cloudflare Pages Functions in front of Neon and the scan provider |

Jetpack Navigation Compose owns the graph; ViewModels are created with manual
factories from `AppContainer`. There is no DI framework and no generated
navigation graph.

## Getting started

### Requirements

- Android Studio Ladybug or newer, JDK 17
- Android SDK Platform 35 and build tools for AGP 8.7.3
- A physical device or emulator running Android 8.0 (API 26) or newer
- A deployed Padanam site with `AUTH_SECRET`, `ADMIN_USERNAME`,
  `ADMIN_PASSWORD` and `NEON_CONNECTION_STRING` configured in Cloudflare Pages.
  The administrator saves the scan provider, model and key in the web
  **Admin console → AI scanning**; those values live in Neon and are used by
  `/api/scan`. `GEMINI_API_KEY`, `OPENAI_API_KEY` and the matching model/base URL
  variables remain optional fallbacks until a row is saved.
  The optional `DECK_NEON_CONNECTION_STRING` enables the shared scanned deck
  database; without it the app builds decks from the account library only.

### Build and install

Open the `android/` folder in Android Studio and press Run for local
development. Release builds are manual: in GitHub, open **Actions → Build release
APK → Run workflow** and choose the `web` branch. The workflow signs
`assembleRelease` and attaches `app-release.apk` to a release; it never runs on a
push. The debug workflow is kept for older builds but is not used for releases.

For a local build:

```bash
cd android
./gradlew assembleDebug          # macOS / Linux
gradlew.bat assembleDebug        # Windows
```

The debug APK is written to `app/build/outputs/apk/debug/app-debug.apk`. A local
`assembleRelease` needs the signing keystore configured on your machine.

### First launch

1. Enter the deployed site address, for example `https://your-site.pages.dev`.
2. Sign in with the administrator account or a learner account created by the
   administrator.
3. Press **Sync now** in Settings to pull the account library.

No `local.properties` secrets are needed. The app builds with no keys at all.

## How a scan works

1. **Capture** — CameraX writes a full-size JPEG to `cache/scan_inbox`.
   `SINGLE` proceeds immediately, `MULTI` collects up to eight pages, and
   `BATCH` opens the system photo picker and treats the selection as one set.
   The camera header also switches the scan type: **Question set** extracts
   four-option MCQs, **Deck cards** extracts one question and one answer per
   card. The choice travels with the photos in `ScanSessionStore`.
2. **Compress** — `ImageUtils.compressForUpload` downsamples to at most
   1600 px, applies EXIF rotation and re-encodes JPEG at quality 86.
3. **Extract** — `ScanRepository` posts the images to `/api/scan`. The server
   holds the AI key. Set scans use the bilingual MCQ prompt; deck scans use a
   separate prompt that asks for `question_en`, `question_ml`, `answer_en` and
   `answer_ml` per card. A marked MCQ paper contributes the correct option text
   as the card answer.
4. **Validate** — for sets, questions without both a stem and four options are
   dropped, letters are normalised to A–D, blank Malayalam falls back to English,
   and confidence is clamped. For decks, cards without a question or an answer
   are dropped, duplicates are removed and blank Malayalam falls back to English.
   An empty result becomes a friendly retry message.
5. **Review** — extraction stops at a draft. Nothing is written yet. A set draft
   previews the first questions and lists every existing set as an append
   destination alongside **Create a new set**. A deck draft previews the first
   cards and lists **Create a new deck** plus every existing deck subtopic as a
   continuation target. Choosing a target locks the deck’s main topic and
   subtopic; clear it to edit topics for a new deck.
6. **Save** — `LibraryRepository.saveScan` writes a new set, or `appendScan`
   updates the chosen set in place. Appending keeps its title, subject and
   previous questions, gives the new questions fresh IDs and bumps `updatedAt`.
   New titles get a `(2)`, `(3)` suffix if they collide. The administrator can
   also press **Save to decks** on a set review card to copy the same draft into
   the optional shared scanned-deck database without changing the library. A
   deck scan never writes to the library: it creates a new scanned deck or
   appends to the selected deck subtopic, reusing that deck’s `deckId` and title.
7. **Sync** — when auto-sync is on, the saved set is pushed to the signed-in
   workspace. The admin can then assign it to a learner from the admin console.

## Offline and sync behaviour

- Every set, question and attempt is stored in Room first.
- An active exam is kept in DataStore with an absolute `startedAtEpochMs`, so
  the countdown keeps running while the app is backgrounded.
- Attempts embed a snapshot of each question, its options, the selected answer,
  the correct answer and the explanation.
- Sync pulls the account workspace, merges newer sets and new attempts, then
  pushes the union. Set timestamps decide the winner.
- Deck progress is part of the same sync payload. Card keys are
  `question:<setId>:<questionId>` for library cards and
  `scan:<deckId>:<cardId>` for scanned deck cards.
- Scanned deck cards themselves are cached from `/api/decks`; the database
  connection string stays on the server and is never stored in the APK.
- Deck backups are separate JSON files. They carry learned card state and the
  current round, so restoring one never changes the library; a library import
  leaves deck progress untouched.
- The sync payload matches the web JSON exactly, so `padanam_sets`,
  `padanam_attempts` and `padanam_profile` are shared between web and Android.
- Signing out clears the offline cache so the next account cannot read the
  previous learner's library.
- If the server is unreachable, the UI reports a readable error and keeps all
  local data intact.

## Bilingual design

English and Malayalam are stored separately for stems, options and
explanations. The UI language toggles question content only; navigation,
labels and buttons stay in English. Malayalam text uses Noto Sans Malayalam
(`MlType`) so conjuncts render correctly, while English uses DM Sans and
Bricolage Grotesque.

## Design system

The mockups' tokens are centralised in `ui/theme`:

- Background `#F2F4F9`, ink `#12172B`, muted `#5D6478`
- Indigo `#5B4BF6`, soft indigo `#E9E7FE`
- Success `#0F9E7E`, amber `#F59E0B`, hairline `#E6E8F0`
- Dark cards `#1E2544 → #12172B` with a radial indigo glow
- DM Sans for body, Bricolage Grotesque for titles, IBM Plex Mono for labels

A custom 62 dp status bar (real time, faux Dynamic Island, signal, Wi-Fi,
battery) replaces the system bar on every screen so the app matches the
iPhone-framed mockups.

## Project layout

```
android/
├─ app/src/main/java/com/padanam/psc/
│  ├─ AppContainer.kt            manual dependency container
│  ├─ MainActivity.kt            edge-to-edge Compose host
│  ├─ PadanamApp.kt              Application, notification channel, reminders
│  ├─ data/
│  │  ├─ auth/                   session DataStore
│  │  ├─ local/                  Room entities, DAO, database
│  │  ├─ model/                  AI models, active exam, answer records
│  │  ├─ prefs/                  settings and active-exam DataStores
│  │  ├─ remote/                 Padanam API client and scan prompt
│  │  └─ repo/                   library, attempts, decks, cloud sync
│  ├─ ui/
│  │  ├─ admin/                  admin console and view model
│  │  ├─ auth/                   login and loading screens
│  │  ├─ components/             shared chrome, cards, question visuals
│  │  ├─ decks/                  deck library, topic, study and completion
│  │  ├─ theme/                  colours, typography, Material theme
│  │  ├─ home/ library/ progress/ profile/ settings/ setdetail/
│  │  ├─ exam/ quiz/             setup, question runner, results, review
│  │  ├─ scan/                   camera, analysing, scan result
│  │  ├─ AppViewModel.kt         shared auth, library, settings and sync state
│  │  └─ PadanamRoot.kt          navigation graph and login gate
│  ├─ util/                      JSON, image, format, scan-session helpers
│  └─ work/                      reminder worker and scheduler
├─ app/src/main/res/             fonts, icons, themes, FileProvider paths
└─ app/src/main/AndroidManifest.xml
```

## Privacy and security

- Photographs stay in the app cache and are sent only to the deployed scan
  function while a scan is running.
- Neon stores sets, questions, attempts, deck progress and the profile. It never
  stores images, AI keys or passwords (passwords are PBKDF2 hashes). Scanned
  deck cards live in the optional second Neon database and are shared with every
  signed-in account.
- The APK contains no API keys and no database credentials. Sessions are
  HMAC-signed tokens issued by the server and stored in app-private DataStore.
- Android backup is disabled so a restored backup cannot copy another device's
  session or library.
- Sign-out clears the local cache, exam state and sync status.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Add the Padanam site address" | Enter the deployed site URL in Settings or on the login screen. |
| "The scanning provider is not configured" | Set the scan secrets on the server; the app never holds them. |
| "Your session expired" | Sign in again. Sessions last seven days. |
| Camera preview is black | Grant camera permission, or use **Import photos**. Emulators often need a virtual scene camera. |
| "No complete questions were found" | Crop tighter, improve lighting, keep all four options in frame. |
| "No complete question-and-answer cards were found" | Switch to **Question set** if the page is an MCQ paper, or keep both the question and the printed answer in frame. |
| Scores missing on a new phone | Sign in with the same account and press **Settings → Sync now**. |
| Reminders never appear | Allow notifications on Android 13+ and enable reminders in Profile. |

## Manual test checklist

- [ ] Sign in as admin with the deployed site address.
- [ ] Open the admin console, create a learner and assign a synced set.
- [ ] Reset that learner's password and sign in with the new one.
- [ ] Sign out; the local library is cleared.
- [ ] Sign in as the learner and confirm only assigned sets appear.
- [ ] Scan one clear page as admin; verify both languages and the correct option.
- [ ] Switch the camera to **Deck cards**, scan a question-and-answer page, and
      confirm the review shows one question and one answer per card, with no
      explanation block.
- [ ] Press **Save to decks** on the deck review and confirm the cards appear in
      the deck library while the library sets are unchanged.
- [ ] Scan another deck page, choose an existing deck subtopic under **Continue
      an existing deck**, save, and confirm the cards were appended while the
      deck’s title and topic stayed the same.
- [ ] Open the Decks screen as admin and confirm the camera shortcut opens the
      scanner already in **Deck cards** mode.
- [ ] Press **Save to decks** on a set review card and confirm the cards appear in
      the deck library without changing the saved set.
- [ ] Open a deck, swipe a few cards, undo one, then finish the round and review
      the missed pile.
- [ ] Sign in on the web with the same account and confirm the learned card
      states match.
- [ ] Scan again, choose an existing set on the review screen, and confirm the
      questions are appended while its title, subject and old questions remain.
- [ ] Start a mock exam, background the app for a minute, return and confirm the
      timer kept counting.
- [ ] Force-stop mid-exam; reopen and resume from the home banner.
- [ ] Submit an attempt, then confirm it appears on the web for the same account.
- [ ] Export the library as admin and open the JSON from another app.
- [ ] Enable airplane mode and confirm saved sets and reviews still work.
