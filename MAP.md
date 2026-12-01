# MAP.md — where every piece of `app.js` goes

Written for `ARCHITECTURE.md` section 6 step 4, and kept up to date as the moves
land: it lists what is **still in `app.js`**. A module that has left is in
"What has already moved out" below and nowhere else.

At step 4 `app.js` was one IIFE of 4771 lines: **286 top-level functions** and **227 top-level `let`/`const`/`var`**, in 35 commented sections. Every one of them was below. It is 4746 lines now, and the tables shrink as the moves land.

Rules this follows, from section 0: one move per commit, no behaviour change,
tools never call each other (they go through World and You).

## Read this part first

This is the second pass. The first one put the board pointer handlers in `ui/shell`,
`renderBoard` in `desk/snap`, the undo stack in `desk/canvas`, solo celebrations and
the reaction picker inside the lazy `features/room`, and the NUET modal's DOM in
`world/`. All of that is fixed below. Writing it down is what caught it.

### Modules that are not in the section 6 layout

The layout in `ARCHITECTURE.md` section 6 does not have a home for everything that
is actually in the file. These are the ones I added, and why. If you'd rather fold
any of them into an existing module, say which:

- **`core/settings`** — not in the section 6 layout. Step 6 says to move settings early, so it needs a home.
- **`core/helpers`** — not in the layout by name, but step 6 names helpers as the first thing to move.
- **`core/sync`** — not in the layout. Step 9 is "move sync (Supabase client, auth)" and says the signed-URL helper moves with it.
- **`desk/select`** — not in the layout. Lasso and multi-select are their own thing, not gestures.
- **`desk/widgets`** — not in the layout. On-board windows (Desmos, Formulas) are a desk concern.
- **`features/desmos`** — not in the layout. Desmos is the one remote library, loaded on first use.
- **`features/export`** — not in the layout. Export PNG and the pack export/import.
- **`ui/feel`** — not in the layout. The squash/pop/crumble animations.
- **`ui/timer`** — not in the layout. The timer is a tool of its own and the room syncs it.
- **`ui/cursors`** — not in the layout. The cursor styles everyone picked and liked.
- **`ui/reactions`** — not in the layout. Decided: the reaction picker, the quick-slot editor and the solo celebrations are used alone, not only in a room; `features/room` plugs its sticker tab into this one when a room is joined.
- **`features/photos`** — not in the layout. Your call on the review: pasted photos are not Desmos calculator logic.
- **`you/answer` — dropped. Decided: `picked` and `answerState` live in `you/log`.** There is no separate answer file. The log is the only place that holds what he chose and whether it was right, so the table below has them.

### Two notes on the result

- **`main.js` has no entries below, and that is right.** Section 6 says main.js is
  boot only, and the boot section of `app.js` is pure wiring: it declares nothing
  at the top level. Everything the BOOT banner appears to contain (menus, peer
  cursors, the timer, follow, the cursor styles, scribble erase, the quick-reaction
  editor) is a feature that was written after boot and is listed under its own
  module.
- **`features/room` is the biggest by far (124).** That is honest, not a mistake:
  multiplayer, presence, peer cursors, follow, reactions, stickers and the room
  modal are all one tangle today. It should end up as several files under
  `features/room/`. I have not guessed the split, because step 10 is where that
  gets decided and it depends on what the board API ends up looking like.

### What the map does not list: the inline wiring

The tables below are named declarations only. `app.js` also has **102 top-level
`.onclick` / `.oninput` / `.onchange` assignments** and **78 top-level
`addEventListener` calls** that run as the file is read, and only two `init*`
functions (`initSupabase`, `initTopicDropdown`). That wiring is most of what
`main.js` would otherwise become.

So the rule for every move: **a handler moves with the thing it wires, inside an
exported `init<Module>()` that `main.js` calls.** Nothing runs on import.
`exportPngBtn.onclick` goes to `features/export`, the `checkStatusChip` handler to
the module that owns the answer, the `keydown` listeners to the module that owns
the keys. A handler left at the top level of a module makes that module impossible
to load lazily, which is the whole point of `features/`.

This is not in the tables because there is nothing to name. It is a rule for the
moves, and the thing most likely to go wrong in them.

- **Settled: the sticker picker is a plug-in tab.** `ui/reactions` owns the
  picker, the quick slots and the solo celebrations, and it loads whether or not
  he is in a room. It knows nothing about Telegram. The sticker tab is registered
  into it by the lazy `features/room` when a room is joined
  (`reactions.addTab({ id, label, render, send })`) and removed when he leaves, so
  solo never reaches into room-only code and the picker has no `if (room)` in it.
  Everything under TELEGRAM STICKERS below stays in `features/room`.

### The three hard parts

1. **Multiplayer writes `objects` directly.** `applyBoardOps`, `mergeRemoteObject`,
   `applyRoomSnapshot` and `broadcastObject` all reach into the same `objects` array
   the pen writes to. Until the board has a real API, moving `features/room` and
   `desk/board` apart means deciding what that API is. This is the move to do last
   and slowly, and it is why step 10 comes after step 8.
2. **Everything hangs off the open question.** `currentQ()` is `QUESTIONS[currentIndex]`,
   ink is one `objects` array keyed by `workspaceKey(qId)` per room + question, and
   progress is a single localStorage key. `world/catalog` owns `currentIndex`, but
   roughly half the file reads `currentQ()`.
3. **Desmos state is threaded through the room protocol.** The `d*` helpers
   (`dSeed`, `dCollect`, `dSnapshot`, `dApply`, `dMergeIntoSaved`...) live in the
   Supabase section but are Desmos logic. They are listed under `features/desmos`;
   splitting them from room sync is its own commit.

### What has already moved out

This file is regenerated from `app.js`, so it lists what is **still in there**.
Three modules have left and are not below any more:

- `src/core/db.js` — openDB, idbGet, idbSet
- `src/core/helpers.js` — $, escHtml, initial, toast, toastAction, renderMath,
  clientId (now with initIdentity and setClientId) and peerId
- `src/core/settings.js` — DEFAULT_SETTINGS, settings, loadSettings and
  saveSettings, now with initSettings, resetSettings and onSettingsSaved
- `src/world/catalog.js` — QUESTIONS, ALL_CARDS, NEW_CARDS, FORMULAS, CARD_BY_ID,
  TOPIC_ORDER, resolveCardIds and cardById, now as one `buildCatalog(banks)`.
  The banks are handed in, not read from `window`, so Node runs it as the browser does.
- `src/world/migrations.js` — CARD_MAP_OLD and the old-id → new-id resolution.
- `src/world/nuet.js` — NUET_SECTIONS, nuetDb, nuetAll, nuetPut, nuetDel, nuetToQ
  and loadNuetQuestions (now `loadNuetQuestions(questions)`). The #nuetModal flow
  stayed in `app.js`: it is UI, and it goes at step 11.

`core/errors`, `core/version` and `core/flags` are named in step 6 but do not
exist in `app.js`, so there is nothing to move into them and no file was made.

### What is already gone

Step 2 removed the phone UI, the geometry mark tools (their drawing code stays),
figure zoom (the Copy button stays), the peek window, the overridden Inter-era CSS,
the `ai-tutor` function and the ten unreferenced files from the upload. None of it
appears below.

## The map

`fn` = function, `let`/`const`/`var` = top-level binding. Line numbers were current when the
section was last touched; every move shifts them, so grep for the name rather than trust them.

### `core/sync` — 9

| | name | line | now in |
|---|---|---|---|
| `const` | `imgCache` | 90 | STATE |
| `const` | `SIGNED_TTL` | 96 | STATE |
| `const` | `signedUrls` | 97 | STATE |
| `fn` | `assetPath` | 98 | STATE |
| `fn` | `forgetSignedUrl` | 105 | STATE |
| `fn` | `resolveAsset` | 109 | STATE |
| `fn` | `showAsset` | 122 | STATE |
| `fn` | `initSupabase` | 142 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `syncProfileToSupabase` | 181 | SUPABASE CLIENT & LIVE MULTIPLAYER |

### `world/catalog` — 3

Most of this section has moved; see "What has already moved out" above. What is
left is the open question (which one, and whether its body is loaded) and the
handle to the card renderer.

| | name | line | now in |
|---|---|---|---|
| `const` | `CK` | 28 | (before any section) |
| `let` | `currentIndex` | 32 | STATE |
| `let` | `hasLoadedCurrentQ` | 53 | STATE |

### `world/objects` — 8

| | name | line | now in |
|---|---|---|---|
| `const` | `cardApi` | 29 | (before any section) |
| `fn` | `currentQ` | 805 | QUESTION LOADING & SWITCHING |
| `fn` | `switchQuestion` | 807 | QUESTION LOADING & SWITCHING |
| `fn` | `updateStarUI` | 888 | QUESTION LOADING & SWITCHING |
| `fn` | `setAnswer` | 921 | QUESTION LOADING & SWITCHING |
| `let` | `gridSendTimer` | 926 | QUESTION LOADING & SWITCHING |
| `let` | `formulaTopic` | 3494 | NUET BANK |
| `fn` | `filterCards` | 3495 | NUET BANK |

`switchQuestion` and `updateStarUI` are most of a screen, not world logic. They
are listed here because they own the open question; when `desk/` and `ui/` exist
(steps 8 and 11) what stays in `world/objects` is the part that picks the
question, and the part that paints it goes with the screen that paints it.

### `world/migrations` — 0

CARD_MAP_OLD has moved to `src/world/migrations.js`. Nothing is left in `app.js`.

### `you/log` — 5

| | name | line | now in |
|---|---|---|---|
| `let` | `picked` | 60 | STATE |
| `let` | `progress` | 71 | STATE |
| `let` | `answerState` | 918 | QUESTION LOADING & SWITCHING |
| `let` | `missedThisVisit` | 951 | QUESTION LOADING & SWITCHING |
| `fn` | `recordAnswer` | 952 | QUESTION LOADING & SWITCHING |

`src/you/log.js` already holds the contract (the verbs, `validate`, `isPanicFill`,
`countsTowardModels`). These five are the live state that moves into it.

### `desk/board` — 5

| | name | line | now in |
|---|---|---|---|
| `fn` | `homeCam` | 49 | STATE |
| `let` | `objects` | 54 | STATE |
| `fn` | `workspaceKey` | 3752 | SAVE / LOAD / PACK |
| `fn` | `saveWorkspace` | 3755 | SAVE / LOAD / PACK |
| `fn` | `loadWorkspace` | 3762 | SAVE / LOAD / PACK |

### `desk/canvas` — 30

| | name | line | now in |
|---|---|---|---|
| `let` | `cam` | 52 | STATE |
| `const` | `boardStage` | 998 | CAMERA, PAN & SMART CLICK-THROUGH |
| `const` | `worldLayer` | 999 | CAMERA, PAN & SMART CLICK-THROUGH |
| `const` | `boardCanvas` | 1000 | CAMERA, PAN & SMART CLICK-THROUGH |
| `const` | `ctx` | 1001 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `applyCamera` | 1003 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `screenToWorld` | 1014 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `zoomAt` | 1015 | CAMERA, PAN & SMART CLICK-THROUGH |
| `const` | `PASSTHROUGH_SEL` | 1022 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `updateSmartPassThrough` | 1023 | CAMERA, PAN & SMART CLICK-THROUGH |
| `let` | `rightPan` | 1046 | CAMERA, PAN & SMART CLICK-THROUGH |
| `const` | `drawsOverWindows` | 1057 | CAMERA, PAN & SMART CLICK-THROUGH |
| `let` | `activeWin` | 1058 | CAMERA, PAN & SMART CLICK-THROUGH |
| `let` | `winPending` | 1058 | CAMERA, PAN & SMART CLICK-THROUGH |
| `let` | `winTipShown` | 1058 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `refreshShields` | 1059 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `setActiveWin` | 1071 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `openWindowByTap` | 1080 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `startPendingWin` | 1093 | CAMERA, PAN & SMART CLICK-THROUGH |
| `const` | `endPendingWin` | 1116 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `ctrlWheelZoom` | 1147 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `resizeCanvas` | 1184 | DRAWING ENGINE |
| `const` | `grids` | 1266 | DRAWING ENGINE |
| `fn` | `applyGrid` | 1267 | DRAWING ENGINE |
| `const` | `shapesBtn` | 1274 | DRAWING ENGINE |
| `const` | `shapesMenu` | 1275 | DRAWING ENGINE |
| `fn` | `getBounds` | 1289 | DRAWING ENGINE |
| `fn` | `hitTest` | 1302 | DRAWING ENGINE |
| `fn` | `isInsideDiagram` | 1325 | DRAWING ENGINE |
| `fn` | `renderBoard` | 1564 | SMART SNAP |

### `desk/input` — 38

| | name | line | now in |
|---|---|---|---|
| `let` | `tool` | 76 | STATE |
| `let` | `shapeType` | 77 | STATE |
| `let` | `inkColor` | 78 | STATE |
| `let` | `inkWidth` | 79 | STATE |
| `let` | `snapOn` | 80 | STATE |
| `let` | `spaceHeld` | 81 | STATE |
| `let` | `laserTrail` | 87 | STATE |
| `let` | `laserActive` | 88 | STATE |
| `fn` | `setTool` | 1238 | DRAWING ENGINE |
| `let` | `pState` | 1736 | POINTER EVENTS |
| `const` | `touchUI` | 2203 | FIRST-USE TIPS |
| `fn` | `capturePtr` | 2204 | FIRST-USE TIPS |
| `fn` | `onBoardDown` | 2205 | FIRST-USE TIPS |
| `fn` | `scheduleSnap` | 2279 | FIRST-USE TIPS |
| `fn` | `onBoardMove` | 2299 | FIRST-USE TIPS |
| `fn` | `onBoardUp` | 2363 | FIRST-USE TIPS |
| `fn` | `onBoardDblClick` | 2399 | FIRST-USE TIPS |
| `const` | `touchPts` | 2410 | TOUCH / IPAD INPUT |
| `let` | `tapGesture` | 2411 | TOUCH / IPAD INPUT |
| `let` | `pinch` | 2412 | TOUCH / IPAD INPUT |
| `let` | `penSeen` | 2413 | TOUCH / IPAD INPUT |
| `let` | `lastPenUp` | 2414 | TOUCH / IPAD INPUT |
| `const` | `UI_TARGETS` | 2415 | TOUCH / IPAD INPUT |
| `const` | `button` | 2415 | TOUCH / IPAD INPUT |
| `const` | `input` | 2415 | TOUCH / IPAD INPUT |
| `const` | `textarea` | 2415 | TOUCH / IPAD INPUT |
| `const` | `select` | 2415 | TOUCH / IPAD INPUT |
| `const` | `a` | 2415 | TOUCH / IPAD INPUT |
| `fn` | `touchesDraw` | 2417 | TOUCH / IPAD INPUT |
| `fn` | `setPanHint` | 2418 | TOUCH / IPAD INPUT |
| `fn` | `startPinch` | 2424 | TOUCH / IPAD INPUT |
| `fn` | `updatePinch` | 2428 | TOUCH / IPAD INPUT |
| `fn` | `cancelActiveStroke` | 2437 | TOUCH / IPAD INPUT |
| `fn` | `stageDown` | 2449 | TOUCH / IPAD INPUT |
| `fn` | `stageMove` | 2470 | TOUCH / IPAD INPUT |
| `fn` | `stageUp` | 2489 | TOUCH / IPAD INPUT |
| `let` | `gestureScale` | 2524 | TOUCH / IPAD INPUT |
| `const` | `gestureOverUi` | 2525 | TOUCH / IPAD INPUT |

### `desk/strokes` — 3

| | name | line | now in |
|---|---|---|---|
| `fn` | `drawPoly` | 1494 | SMART SNAP |
| `fn` | `drawStamp` | 1717 | SMART SNAP |
| `fn` | `drawMark` | 1928 | GEOMETRY MARKS |

### `desk/undo` — 10

| | name | line | now in |
|---|---|---|---|
| `const` | `undoByQ` | 83 | STATE |
| `const` | `redoByQ` | 84 | STATE |
| `let` | `undoOpen` | 1194 | DRAWING ENGINE |
| `fn` | `objMap` | 1195 | DRAWING ENGINE |
| `fn` | `closeUndo` | 1196 | DRAWING ENGINE |
| `fn` | `pushUndo` | 1205 | DRAWING ENGINE |
| `fn` | `noteRemote` | 1210 | DRAWING ENGINE |
| `fn` | `applyChanges` | 1211 | DRAWING ENGINE |
| `fn` | `undo` | 1221 | DRAWING ENGINE |
| `fn` | `redo` | 1228 | DRAWING ENGINE |

### `desk/select` — 21

| | name | line | now in |
|---|---|---|---|
| `let` | `selectedId` | 85 | STATE |
| `var` | `multiSel` | 1953 | LASSO / MULTI-SELECT |
| `fn` | `clearSel` | 1954 | LASSO / MULTI-SELECT |
| `fn` | `selObjs` | 1955 | LASSO / MULTI-SELECT |
| `fn` | `selBounds` | 1956 | LASSO / MULTI-SELECT |
| `fn` | `cloneSel` | 1962 | LASSO / MULTI-SELECT |
| `fn` | `moveObjFrom` | 1963 | LASSO / MULTI-SELECT |
| `fn` | `scaleObjFrom` | 1967 | LASSO / MULTI-SELECT |
| `fn` | `pointInPoly` | 1974 | LASSO / MULTI-SELECT |
| `fn` | `finishLasso` | 1982 | LASSO / MULTI-SELECT |
| `var` | `boardClip` | 1993 | LASSO / MULTI-SELECT |
| `var` | `clipToken` | 1993 | LASSO / MULTI-SELECT |
| `var` | `clipNoSys` | 1993 | LASSO / MULTI-SELECT |
| `fn` | `newId` | 1994 | LASSO / MULTI-SELECT |
| `fn` | `pasteObjs` | 1995 | LASSO / MULTI-SELECT |
| `fn` | `duplicateSel` | 2004 | LASSO / MULTI-SELECT |
| `fn` | `deleteSel` | 2005 | LASSO / MULTI-SELECT |
| `fn` | `copySel` | 2010 | LASSO / MULTI-SELECT |
| `fn` | `pasteClip` | 2019 | LASSO / MULTI-SELECT |
| `var` | `selBar` | 2020 | LASSO / MULTI-SELECT |
| `fn` | `placeSelBar` | 2024 | LASSO / MULTI-SELECT |

### `desk/snap` — 23

| | name | line | now in |
|---|---|---|---|
| `const` | `SNAP_ANG` | 1337 | SMART SNAP |
| `const` | `vsub` | 1338 | SMART SNAP |
| `const` | `vadd` | 1338 | SMART SNAP |
| `const` | `vmul` | 1338 | SMART SNAP |
| `const` | `vlen` | 1339 | SMART SNAP |
| `const` | `vdist` | 1339 | SMART SNAP |
| `const` | `vrot` | 1340 | SMART SNAP |
| `fn` | `angAt` | 1341 | SMART SNAP |
| `fn` | `dirDiff` | 1342 | SMART SNAP |
| `fn` | `axisTurn` | 1343 | SMART SNAP |
| `fn` | `rotAll` | 1347 | SMART SNAP |
| `fn` | `centroid` | 1348 | SMART SNAP |
| `fn` | `resample` | 1349 | SMART SNAP |
| `fn` | `findCorners` | 1362 | SMART SNAP |
| `fn` | `straightRatio` | 1386 | SMART SNAP |
| `fn` | `snapMagnets` | 1391 | SMART SNAP |
| `fn` | `nearestMagnet` | 1404 | SMART SNAP |
| `fn` | `stickVertices` | 1405 | SMART SNAP |
| `fn` | `regularTriangle` | 1413 | SMART SNAP |
| `fn` | `regularQuad` | 1445 | SMART SNAP |
| `fn` | `makePoly` | 1486 | SMART SNAP |
| `fn` | `polyWorld` | 1493 | SMART SNAP |
| `fn` | `trySnap` | 1506 | SMART SNAP |

### `desk/text` — 44

| | name | line | now in |
|---|---|---|---|
| `var` | `MATH_TRIGGER` | 1739 | MATH IN TEXT |
| `var` | `MATH_WORDS` | 1740 | MATH IN TEXT |
| `var` | `MATH_OPS` | 1741 | MATH IN TEXT |
| `var` | `mc` | 1742 | MATH IN TEXT |
| `var` | `mFont` | 1743 | MATH IN TEXT |
| `var` | `sans` | 1743 | MATH IN TEXT |
| `fn` | `mText` | 1744 | MATH IN TEXT |
| `fn` | `mRow` | 1748 | MATH IN TEXT |
| `fn` | `mSup` | 1753 | MATH IN TEXT |
| `fn` | `mFrac` | 1758 | MATH IN TEXT |
| `fn` | `mSqrt` | 1768 | MATH IN TEXT |
| `fn` | `mParen` | 1779 | MATH IN TEXT |
| `fn` | `mTokens` | 1785 | MATH IN TEXT |
| `fn` | `mAst` | 1805 | MATH IN TEXT |
| `fn` | `mLay` | 1835 | MATH IN TEXT |
| `fn` | `mInner` | 1843 | MATH IN TEXT |
| `var` | `textBlockCache` | 1844 | MATH IN TEXT |
| `fn` | `textBlock` | 1845 | MATH IN TEXT |
| `fn` | `drawTextBlock` | 1861 | MATH IN TEXT |
| `const` | `textBox` | 2752 | TEXT TOOL |
| `const` | `symBar` | 2753 | TEXT TOOL |
| `const` | `measureCtx` | 2754 | TEXT TOOL |
| `let` | `textTargetWorld` | 2755 | TEXT TOOL |
| `let` | `editingObj` | 2755 | TEXT TOOL |
| `let` | `textFont` | 2755 | TEXT TOOL |
| `let` | `textColor` | 2755 | TEXT TOOL |
| `const` | `textOpen` | 2756 | TEXT TOOL |
| `fn` | `textWidth` | 2757 | TEXT TOOL |
| `fn` | `layoutText` | 2761 | TEXT TOOL |
| `fn` | `keepTextVisible` | 2784 | TEXT TOOL |
| `let` | `textLiveTimer` | 2798 | TEXT TOOL |
| `let` | `textLiveId` | 2798 | TEXT TOOL |
| `fn` | `sendTextLive` | 2799 | TEXT TOOL |
| `fn` | `openText` | 2808 | TEXT TOOL |
| `fn` | `closeText` | 2827 | TEXT TOOL |
| `fn` | `calcEval` | 2834 | TEXT TOOL |
| `fn` | `calcFormat` | 2896 | TEXT TOOL |
| `fn` | `calcLine` | 2904 | TEXT TOOL |
| `fn` | `quickCalc` | 2913 | TEXT TOOL |
| `const` | `calcHint` | 2922 | TEXT TOOL |
| `fn` | `updateCalcHint` | 2924 | TEXT TOOL |
| `fn` | `commitText` | 2940 | TEXT TOOL |
| `fn` | `cancelText` | 2956 | TEXT TOOL |
| `fn` | `insertAtCaret` | 2965 | TEXT TOOL |

### `desk/grid` — 5

| | name | line | now in |
|---|---|---|---|
| `fn` | `gridGeom` | 1867 | COORDINATE GRID |
| `fn` | `drawGrid` | 1868 | COORDINATE GRID |
| `fn` | `gridAt` | 1893 | COORDINATE GRID |
| `fn` | `snapToGrid` | 1900 | COORDINATE GRID |
| `fn` | `drawGridPoint` | 1905 | COORDINATE GRID |

### `desk/widgets` — 12

| | name | line | now in |
|---|---|---|---|
| `let` | `boardWidgets` | 55 | STATE |
| `fn` | `makeWidgetInteractive` | 3070 | ON-BOARD WIDGETS |
| `fn` | `spawnFormulaOnBoard` | 3092 | ON-BOARD WIDGETS |
| `const` | `desmosReadyCbs` | 3102 | ON-BOARD WIDGETS |
| `fn` | `whenDesmosReady` | 3103 | ON-BOARD WIDGETS |
| `fn` | `flushDesmosReady` | 3104 | ON-BOARD WIDGETS |
| `fn` | `putInDesmos` | 3105 | ON-BOARD WIDGETS |
| `fn` | `spawnDesmosOnBoard` | 3119 | ON-BOARD WIDGETS |
| `const` | `TOPIC_NAMES` | 3129 | ON-BOARD WIDGETS |
| `fn` | `spawnCardsOnBoard` | 3130 | ON-BOARD WIDGETS |
| `fn` | `renderCardsWidget` | 3139 | ON-BOARD WIDGETS |
| `fn` | `renderBoardWidget` | 3226 | ON-BOARD WIDGETS |

### `desk/eraser` — 2

| | name | line | now in |
|---|---|---|---|
| `let` | `eraseHintAt` | 4128 | BOOT |
| `fn` | `eraseHint` | 4129 | BOOT |

### `desk/scribble` — 2

| | name | line | now in |
|---|---|---|---|
| `fn` | `scribbleTargets` | 4533 | BOOT |
| `fn` | `tryScribbleErase` | 4557 | BOOT |

### `desk/layouts/workspace` — 4

| | name | line | now in |
|---|---|---|---|
| `let` | `diagramScale` | 53 | STATE |
| `let` | `customDiagramImg` | 59 | STATE |
| `fn` | `getDiagramWorldRect` | 1172 | DIAGRAM SCALE + LINKED INK |
| `fn` | `applyDiagramScaleUI` | 1176 | DIAGRAM SCALE + LINKED INK |

### `mech/M5` — 6

| | name | line | now in |
|---|---|---|---|
| `let` | `replay` | 2698 | FEELINGS |
| `const` | `replayBar` | 2699 | FEELINGS |
| `fn` | `startReplay` | 2700 | FEELINGS |
| `let` | `replaySpeed` | 2710 | FEELINGS |
| `fn` | `replayTick` | 2711 | FEELINGS |
| `fn` | `stopReplay` | 2733 | FEELINGS |

### `features/room` — 124

| | name | line | now in |
|---|---|---|---|
| `let` | `activeRoom` | 62 | STATE |
| `let` | `savedRooms` | 63 | STATE |
| `const` | `peerLasers` | 89 | STATE |
| `let` | `sb` | 134 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `roomChannel` | 135 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `roomCode` | 136 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `isHost` | 137 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `tutorLocked` | 138 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `peers` | 139 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `lastCursorSend` | 140 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `rememberRoom` | 192 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `renderSavedRooms` | 206 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `swapRoom` | 236 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `lastLiveStrokeSend` | 246 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `setRoomStatus` | 248 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `clearBoardMemory` | 254 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `peerTexts` | 267 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `mergeRemoteObject` | 269 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `syncedObjs` | 280 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `syncedWidgets` | 280 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `snapshotSynced` | 281 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `diffAgainst` | 285 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `applyBoardOps` | 298 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `broadcastObject` | 310 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `boardPayload` | 321 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `desmosSendTimer` | 331 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `desmosList` | 358 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dBlank` | 359 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dLive` | 360 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dJ` | 361 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `whatever` | 361 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `dClock` | 362 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `dQid` | 362 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dMeta` | 363 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `lid` | 363 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dKeyOf` | 364 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dPending` | 365 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dNewer` | 366 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `applyRemoteWidgets` | 521 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `joinRoom` | 554 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `leaveRoom` | 739 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `applyRoomSnapshot` | 757 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `dbWriteTimer` | 781 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `lastMeta` | 781 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `broadcastBoard` | 782 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `writeRoomDb` | 801 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `renderPeerCursors` | 818 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `myName` | 2538 | FEELINGS |
| `const` | `fxLayer` | 2539 | FEELINGS |
| `const` | `fxScale` | 2542 | FEELINGS |
| `fn` | `anchorFx` | 2549 | FEELINGS |
| `fn` | `floatEmoji` | 2555 | FEELINGS |
| `fn` | `sendReaction` | 2567 | FEELINGS |
| `let` | `pickerAt` | 2574 | FEELINGS |
| `let` | `holdTimer` | 2574 | FEELINGS |
| `let` | `holdStart` | 2574 | FEELINGS |
| `const` | `closePicker` | 2582 | FEELINGS |
| `let` | `lastPtr` | 2583 | FEELINGS |
| `let` | `lastBoardPtr` | 2586 | FEELINGS |
| `fn` | `clearHold` | 2602 | FEELINGS |
| `fn` | `addLostPin` | 2618 | FEELINGS |
| `fn` | `drawPin` | 2624 | FEELINGS |
| `const` | `pinMenu` | 2639 | FEELINGS |
| `let` | `pinMenuFor` | 2640 | FEELINGS |
| `fn` | `openPinMenu` | 2641 | FEELINGS |
| `const` | `confCanvas` | 2660 | FEELINGS |
| `const` | `confCtx` | 2660 | FEELINGS |
| `let` | `confParts` | 2661 | FEELINGS |
| `let` | `confRaf` | 2661 | FEELINGS |
| `const` | `roomBackdrop` | 3869 | ROOM MODAL |
| `const` | `PEOPLE_COLORS` | 3985 | BOOT |
| `const` | `people` | 3986 | BOOT |
| `fn` | `myColor` | 3987 | BOOT |
| `fn` | `applyMyColorVars` | 3988 | BOOT |
| `fn` | `takenColors` | 3993 | BOOT |
| `fn` | `hello` | 3994 | BOOT |
| `fn` | `seePerson` | 3995 | BOOT |
| `fn` | `renderPeople` | 4015 | BOOT |
| `const` | `SLEEP_MS` | 4071 | BOOT |
| `const` | `curEls` | 4072 | BOOT |
| `const` | `isAsleep` | 4073 | BOOT |
| `fn` | `renderPeerCursorsNew` | 4074 | BOOT |
| `let` | `lastCurAt` | 4115 | BOOT |
| `let` | `lastCurWire` | 4115 | BOOT |
| `const` | `keepAwake` | 4116 | BOOT |
| `const` | `isMine` | 4127 | BOOT |
| `fn` | `recvTimer` | 4259 | BOOT |
| `let` | `following` | 4282 | BOOT |
| `const` | `followers` | 4283 | BOOT |
| `let` | `lastCamSend` | 4284 | BOOT |
| `let` | `camSendTimer` | 4284 | BOOT |
| `let` | `applyingRemoteCam` | 4284 | BOOT |
| `fn` | `viewWire` | 4285 | BOOT |
| `fn` | `applyView` | 4286 | BOOT |
| `fn` | `sendCam` | 4294 | BOOT |
| `fn` | `onCameraMoved` | 4302 | BOOT |
| `fn` | `startFollow` | 4307 | BOOT |
| `fn` | `stopFollow` | 4315 | BOOT |
| `fn` | `goToPerson` | 4320 | BOOT |
| `fn` | `wireTiramisuRoom` | 4326 | BOOT |
| `fn` | `onPresenceSync` | 4334 | BOOT |
| `fn` | `onRoomJoined` | 4344 | BOOT |
| `fn` | `onRoomLeft` | 4345 | BOOT |
| `fn` | `retrack` | 4420 | BOOT |
| `const` | `meBig` | 4445 | BOOT |
| `fn` | `paintMeBig` | 4446 | BOOT |
| `const` | `STK_MAX` | 4576 | TELEGRAM STICKERS |
| `fn` | `stickerFn` | 4577 | TELEGRAM STICKERS |
| `const` | `stkUrl` | 4581 | TELEGRAM STICKERS |
| `const` | `isSafari` | 4582 | TELEGRAM STICKERS |
| `let` | `lottieP` | 4583 | TELEGRAM STICKERS |
| `fn` | `loadLottie` | 4584 | TELEGRAM STICKERS |
| `const` | `lottieData` | 4589 | TELEGRAM STICKERS |
| `fn` | `getLottie` | 4590 | TELEGRAM STICKERS |
| `fn` | `stickerThumb` | 4592 | TELEGRAM STICKERS |
| `fn` | `stickerFull` | 4599 | TELEGRAM STICKERS |
| `fn` | `floatSticker` | 4610 | TELEGRAM STICKERS |
| `fn` | `sendSticker` | 4619 | TELEGRAM STICKERS |
| `fn` | `renderPickerStickers` | 4624 | TELEGRAM STICKERS |
| `let` | `stkPack` | 4632 | TELEGRAM STICKERS |
| `const` | `stkStatus` | 4633 | TELEGRAM STICKERS |
| `const` | `hasStk` | 4634 | TELEGRAM STICKERS |
| `fn` | `renderStickerSettings` | 4635 | TELEGRAM STICKERS |
| `fn` | `loadPack` | 4662 | TELEGRAM STICKERS |

### `features/desmos` — 19

| | name | line | now in |
|---|---|---|---|
| `let` | `desmosCalc` | 57 | STATE |
| `let` | `savedDesmosState` | 58 | STATE |
| `fn` | `shareableDesmos` | 337 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `canon` | 344 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dEnsureQ` | 367 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dSeed` | 369 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `rememberDesmosIds` | 374 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dCollect` | 376 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dSnapshot` | 395 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dWrite` | 402 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dLidFor` | 426 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dApply` | 434 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `applyDesmosState` | 463 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `onDesmosSelectionChange` | 474 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dMergeIntoSaved` | 489 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `onLocalDesmosChange` | 504 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `formatDesmosLatex` | 2991 | DESMOS COMPOSITE SNAPSHOT |
| `fn` | `buildDesmosComposite` | 3021 | DESMOS COMPOSITE SNAPSHOT |
| `fn` | `snapshotDesmosComposite` | 3063 | DESMOS COMPOSITE SNAPSHOT |

### `features/photos` — 6

| | name | line | now in |
|---|---|---|---|
| `let` | `desmosPhotos` | 56 | STATE |
| `let` | `soloMode` | 72 | STATE |
| `let` | `soloRevealed` | 73 | STATE |
| `fn` | `pinImageToBoard` | 3617 | NUET BANK |
| `fn` | `renderPhotos` | 3631 | PHOTOS + SOLO MODE |
| `fn` | `handlePastedFile` | 3660 | PHOTOS + SOLO MODE |

### `features/ingest` — 7

| | name | line | now in |
|---|---|---|---|
| `fn` | `photoToJpeg` | 3413 | NUET BANK |
| `const` | `nuetUI` | 3443 | NUET BANK |
| `fn` | `nuetRender` | 3444 | NUET BANK |
| `fn` | `nuetAnswer` | 3451 | NUET BANK |
| `fn` | `nuetFinish` | 3460 | NUET BANK |
| `fn` | `nuetAddFiles` | 3468 | NUET BANK |
| `const` | `nm` | 3490 | NUET BANK |

### `features/export` — 1

| | name | line | now in |
|---|---|---|---|
| `fn` | `wrapText` | 3736 | EXPORT PNG |

### `ui/shell` — 32

| | name | line | now in |
|---|---|---|---|
| `let` | `zenOn` | 74 | STATE |
| `fn` | `paintAnswer` | 919 | QUESTION LOADING & SWITCHING |
| `fn` | `keyName` | 2069 | SHORTCUT SHEET |
| `const` | `SV` | 2070 | SHORTCUT SHEET |
| `const` | `GI` | 2071 | SHORTCUT SHEET |
| `const` | `GESTURE_PIC` | 2082 | SHORTCUT SHEET |
| `let` | `keysHelpHeldAt` | 2090 | SHORTCUT SHEET |
| `fn` | `keysHelpDown` | 2091 | SHORTCUT SHEET |
| `fn` | `keysHelpUp` | 2096 | SHORTCUT SHEET |
| `fn` | `openKeysHelp` | 2101 | SHORTCUT SHEET |
| `fn` | `paintKeyHints` | 2141 | SHORTCUT SHEET |
| `const` | `TIPS` | 2148 | FIRST-USE TIPS |
| `const` | `TIP_KEY` | 2168 | FIRST-USE TIPS |
| `let` | `tipSeen` | 2169 | FIRST-USE TIPS |
| `let` | `tipTimer` | 2170 | FIRST-USE TIPS |
| `let` | `tipShown` | 2170 | FIRST-USE TIPS |
| `const` | `saveTips` | 2171 | FIRST-USE TIPS |
| `fn` | `hideTip` | 2172 | FIRST-USE TIPS |
| `fn` | `maybeTip` | 2173 | FIRST-USE TIPS |
| `const` | `sideDrawer` | 3374 | DRAWER |
| `const` | `views` | 3375 | DRAWER |
| `const` | `subBtns` | 3376 | DRAWER |
| `let` | `activeDrawerTab` | 3377 | DRAWER |
| `fn` | `openDrawerTab` | 3379 | DRAWER |
| `fn` | `closeDrawer` | 3387 | DRAWER |
| `fn` | `renderFormulas` | 3532 | NUET BANK |
| `fn` | `toggleZen` | 3743 | ZEN MODE |
| `fn` | `placeMenu` | 4027 | BOOT |
| `const` | `moreMenu` | 4035 | BOOT |
| `fn` | `closeMenus` | 4038 | BOOT |
| `fn` | `openPersonMenu` | 4047 | BOOT |
| `fn` | `confirmBox` | 4150 | BOOT |

### `ui/picker` — 18

| | name | line | now in |
|---|---|---|---|
| `let` | `filterTopic` | 3398 | DRAWER |
| `let` | `filterDiff` | 3398 | DRAWER |
| `let` | `filterStatus` | 3398 | DRAWER |
| `fn` | `statusOk` | 3400 | DRAWER |
| `fn` | `inCollection` | 3407 | DRAWER |
| `fn` | `collectionIdx` | 3412 | DRAWER |
| `fn` | `updateNavText` | 3413 | DRAWER |
| `fn` | `stepCollection` | 3419 | DRAWER |
| `fn` | `initTopicDropdown` | 3494 | NUET BANK |
| `fn` | `renderQuestionBrowser` | 3506 | NUET BANK |
| `const` | `pickerBd` | 4175 | BOOT |
| `const` | `TOPICS` | 4176 | BOOT |
| `const` | `numOf` | 4177 | BOOT |
| `fn` | `segButtons` | 4178 | BOOT |
| `fn` | `renderPicker` | 4182 | BOOT |
| `fn` | `afterFilter` | 4203 | BOOT |
| `fn` | `openQPicker` | 4204 | BOOT |
| `fn` | `closeQPicker` | 4205 | BOOT |

### `ui/palette` — 3

| | name | line | now in |
|---|---|---|---|
| `fn` | `renderColorPalette` | 1257 | DRAWING ENGINE |
| `fn` | `renderColorPaletteNew` | 4137 | BOOT |
| `fn` | `updateTray` | 4166 | BOOT |

### `ui/reactions` — 9

| | name | line | now in |
|---|---|---|---|
| `const` | `picker` | 2573 | FEELINGS |
| `fn` | `openPicker` | 2575 | FEELINGS |
| `fn` | `armHold` | 2603 | FEELINGS |
| `const` | `EMOJI_BANK` | 4384 | BOOT |
| `let` | `quickSlot` | 4385 | BOOT |
| `const` | `QUICK_MAX` | 4387 | BOOT |
| `fn` | `putQuick` | 4388 | BOOT |
| `fn` | `renderQuickEditor` | 4394 | BOOT |
| `fn` | `renderPickerQuick` | 4414 | BOOT |

### `ui/timer` — 10

| | name | line | now in |
|---|---|---|---|
| `let` | `timer` | 4220 | BOOT |
| `let` | `tpMinutes` | 4221 | BOOT |
| `let` | `timerTick` | 4221 | BOOT |
| `const` | `fmt` | 4222 | BOOT |
| `fn` | `timerLeft` | 4223 | BOOT |
| `fn` | `paintTimer` | 4224 | BOOT |
| `fn` | `beep` | 4237 | BOOT |
| `fn` | `runTimerLoop` | 4246 | BOOT |
| `fn` | `setTimer` | 4254 | BOOT |
| `const` | `timerWire` | 4258 | BOOT |

### `ui/cursors` — 4

| | name | line | now in |
|---|---|---|---|
| `const` | `CURSOR_STYLES` | 4480 | BOOT |
| `fn` | `cursorSvg` | 4481 | BOOT |
| `fn` | `myCursorStyle` | 4522 | BOOT |
| `fn` | `renderCursorPicker` | 4523 | BOOT |

### `ui/settings` — 10

| | name | line | now in |
|---|---|---|---|
| `const` | `settingsBackdrop` | 3801 | SETTINGS MODAL |
| `let` | `listeningKeybind` | 3802 | SETTINGS MODAL |
| `const` | `KEY_LABELS` | 3804 | SETTINGS MODAL |
| `fn` | `populateSettingsUI` | 3805 | SETTINGS MODAL |
| `const` | `TAB_TITLES` | 4349 | BOOT |
| `fn` | `showSettingsTab` | 4350 | BOOT |
| `fn` | `openSettings` | 4356 | BOOT |
| `fn` | `renderMyColorSwatches` | 4358 | BOOT |
| `fn` | `renderExtraInks` | 4372 | BOOT |
| `fn` | `populateTiramisuSettings` | 4421 | BOOT |

### `ui/feel` — 24

| | name | line | now in |
|---|---|---|---|
| `const` | `liveFx` | 2541 | FEELINGS |
| `fn` | `placeFx` | 2543 | FEELINGS |
| `fn` | `repositionFx` | 2553 | FEELINGS |
| `let` | `streak` | 2659 | FEELINGS |
| `fn` | `confetti` | 2662 | FEELINGS |
| `fn` | `confStep` | 2670 | FEELINGS |
| `fn` | `showBanner` | 2681 | FEELINGS |
| `fn` | `celebrate` | 2687 | FEELINGS |
| `let` | `shakeUntil` | 4443 | BOOT |
| `const` | `shakeTrail` | 4444 | BOOT |
| `const` | `calmMotion` | 4685 | FEEL |
| `fn` | `playAnim` | 4686 | FEEL |
| `let` | `lastAnswerLook` | 4694 | FEEL |
| `fn` | `animateAnswer` | 4695 | FEEL |
| `let` | `inkSeen` | 4706 | FEEL |
| `let` | `inkSeenQ` | 4706 | FEEL |
| `fn` | `sampleObject` | 4707 | FEEL |
| `fn` | `crumble` | 4727 | FEEL |
| `fn` | `watchInk` | 4743 | FEEL |
| `let` | `lastCardQ` | 4754 | FEEL |
| `let` | `cardArrivedAt` | 4754 | FEEL |
| `fn` | `animateCard` | 4755 | FEEL |
| `const` | `avSeen` | 4762 | FEEL |
| `fn` | `popNewAvatars` | 4763 | FEEL |

