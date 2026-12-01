# MAP.md — where every piece of `app.js` goes

Written for `ARCHITECTURE.md` section 6 step 4. **Nothing has been moved.**
This is the plan to argue with before any code moves.

`app.js` is one IIFE of 4884 lines: **294 top-level functions** and **236 top-level `let`/`const`/`var`**, in 35 commented sections. Every one of them is below.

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
- **`ui/reactions`** — not in the layout. Your call on the review: the reaction picker and the quick-slot editor are used alone, not only in a room.
- **`features/photos`** — not in the layout. Your call on the review: pasted photos are not Desmos calculator logic.
- **`you/answer`** — not in the layout, and you did not name it. You said keep `picked` with `answerState`; this is where they went. `you/log` would do instead — say which.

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

- **One thing to settle: the sticker picker.** You put the reaction picker in
  `ui/reactions` because it is used alone, and stickers in `features/room`. But
  the sticker grid is part of that same picker, so as written, picking a sticker
  while solo would reach into a module that only loads in a room. Either stickers
  come out to `ui/reactions` with the rest of the picker and only the *sending*
  stays in `features/room`, or stickers really are room-only and the picker hides
  them when alone. Your call.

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

### What is already gone

Step 2 removed the phone UI, the geometry mark tools (their drawing code stays),
figure zoom (the Copy button stays), the peek window, the overridden Inter-era CSS,
the `ai-tutor` function and the ten unreferenced files from the upload. None of it
appears below.

## The map

`fn` = function, `let`/`const`/`var` = top-level binding. Line numbers are current `app.js`.

### `core/settings` — 4

| | name | line | now in |
|---|---|---|---|
| `const` | `DEFAULT_SETTINGS` | 36 | DEFAULT SETTINGS & PERSISTENCE |
| `let` | `settings` | 78 | DEFAULT SETTINGS & PERSISTENCE |
| `fn` | `loadSettings` | 79 | DEFAULT SETTINGS & PERSISTENCE |
| `fn` | `saveSettings` | 87 | DEFAULT SETTINGS & PERSISTENCE |

### `core/helpers` — 8

| | name | line | now in |
|---|---|---|---|
| `fn` | `toast` | 94 | HELPERS |
| `const` | `mathWaiting` | 99 | HELPERS |
| `fn` | `renderMath` | 100 | HELPERS |
| `let` | `clientId` | 114 | HELPERS |
| `const` | `peerId` | 119 | HELPERS |
| `const` | `$` | 4090 | BOOT |
| `const` | `initial` | 4092 | BOOT |
| `fn` | `toastAction` | 4432 | BOOT |

### `core/db` — 4

| | name | line | now in |
|---|---|---|---|
| `let` | `dbP` | 122 | INDEXEDDB |
| `fn` | `openDB` | 123 | INDEXEDDB |
| `fn` | `idbSet` | 134 | INDEXEDDB |
| `fn` | `idbGet` | 142 | INDEXEDDB |

### `core/sync` — 9

| | name | line | now in |
|---|---|---|---|
| `const` | `imgCache` | 194 | STATE |
| `const` | `SIGNED_TTL` | 200 | STATE |
| `const` | `signedUrls` | 201 | STATE |
| `fn` | `assetPath` | 202 | STATE |
| `fn` | `forgetSignedUrl` | 209 | STATE |
| `fn` | `resolveAsset` | 213 | STATE |
| `fn` | `showAsset` | 226 | STATE |
| `fn` | `initSupabase` | 246 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `syncProfileToSupabase` | 285 | SUPABASE CLIENT & LIVE MULTIPLAYER |

### `world/catalog` — 9

| | name | line | now in |
|---|---|---|---|
| `const` | `QUESTIONS` | 2 | (before any section) |
| `const` | `ALL_CARDS` | 5 | (before any section) |
| `const` | `TOPIC_ORDER` | 7 | (before any section) |
| `const` | `NEW_CARDS` | 8 | (before any section) |
| `const` | `FORMULAS` | 9 | (before any section) |
| `const` | `CARD_BY_ID` | 18 | (before any section) |
| `const` | `CK` | 32 | (before any section) |
| `let` | `currentIndex` | 152 | STATE |
| `let` | `hasLoadedCurrentQ` | 173 | STATE |

### `world/objects` — 19

| | name | line | now in |
|---|---|---|---|
| `const` | `resolveCardIds` | 21 | (before any section) |
| `const` | `cardById` | 22 | (before any section) |
| `const` | `cardApi` | 33 | (before any section) |
| `fn` | `currentQ` | 925 | QUESTION LOADING & SWITCHING |
| `fn` | `switchQuestion` | 927 | QUESTION LOADING & SWITCHING |
| `fn` | `updateStarUI` | 1008 | QUESTION LOADING & SWITCHING |
| `const` | `escHtml` | 1023 | QUESTION LOADING & SWITCHING |
| `fn` | `setAnswer` | 1042 | QUESTION LOADING & SWITCHING |
| `let` | `gridSendTimer` | 1047 | QUESTION LOADING & SWITCHING |
| `const` | `NUET_SECTIONS` | 3533 | NUET BANK |
| `fn` | `nuetDb` | 3534 | NUET BANK |
| `fn` | `nuetAll` | 3535 | NUET BANK |
| `fn` | `nuetPut` | 3536 | NUET BANK |
| `fn` | `nuetDel` | 3537 | NUET BANK |
| `fn` | `nuetToQ` | 3538 | NUET BANK |
| `fn` | `loadNuetQuestions` | 3539 | NUET BANK |
| `fn` | `photoToJpeg` | 3543 | NUET BANK |
| `let` | `formulaTopic` | 3624 | NUET BANK |
| `fn` | `filterCards` | 3625 | NUET BANK |

### `world/migrations` — 1

| | name | line | now in |
|---|---|---|---|
| `const` | `CARD_MAP_OLD` | 6 | (before any section) |

### `you/log` — 3

| | name | line | now in |
|---|---|---|---|
| `let` | `progress` | 175 | STATE |
| `let` | `missedThisVisit` | 1056 | QUESTION LOADING & SWITCHING |
| `fn` | `recordAnswer` | 1057 | QUESTION LOADING & SWITCHING |

### `you/answer` — 2

| | name | line | now in |
|---|---|---|---|
| `let` | `picked` | 164 | STATE |
| `let` | `answerState` | 1022 | QUESTION LOADING & SWITCHING |

### `desk/board` — 5

| | name | line | now in |
|---|---|---|---|
| `fn` | `homeCam` | 153 | STATE |
| `let` | `objects` | 158 | STATE |
| `fn` | `workspaceKey` | 3857 | SAVE / LOAD / PACK |
| `fn` | `saveWorkspace` | 3860 | SAVE / LOAD / PACK |
| `fn` | `loadWorkspace` | 3867 | SAVE / LOAD / PACK |

### `desk/canvas` — 30

| | name | line | now in |
|---|---|---|---|
| `let` | `cam` | 156 | STATE |
| `const` | `boardStage` | 1103 | CAMERA, PAN & SMART CLICK-THROUGH |
| `const` | `worldLayer` | 1104 | CAMERA, PAN & SMART CLICK-THROUGH |
| `const` | `boardCanvas` | 1105 | CAMERA, PAN & SMART CLICK-THROUGH |
| `const` | `ctx` | 1106 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `applyCamera` | 1108 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `screenToWorld` | 1119 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `zoomAt` | 1120 | CAMERA, PAN & SMART CLICK-THROUGH |
| `const` | `PASSTHROUGH_SEL` | 1127 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `updateSmartPassThrough` | 1128 | CAMERA, PAN & SMART CLICK-THROUGH |
| `let` | `rightPan` | 1151 | CAMERA, PAN & SMART CLICK-THROUGH |
| `const` | `drawsOverWindows` | 1162 | CAMERA, PAN & SMART CLICK-THROUGH |
| `let` | `activeWin` | 1163 | CAMERA, PAN & SMART CLICK-THROUGH |
| `let` | `winPending` | 1163 | CAMERA, PAN & SMART CLICK-THROUGH |
| `let` | `winTipShown` | 1163 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `refreshShields` | 1164 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `setActiveWin` | 1176 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `openWindowByTap` | 1185 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `startPendingWin` | 1198 | CAMERA, PAN & SMART CLICK-THROUGH |
| `const` | `endPendingWin` | 1221 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `ctrlWheelZoom` | 1252 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `resizeCanvas` | 1289 | DRAWING ENGINE |
| `const` | `grids` | 1371 | DRAWING ENGINE |
| `fn` | `applyGrid` | 1372 | DRAWING ENGINE |
| `const` | `shapesBtn` | 1379 | DRAWING ENGINE |
| `const` | `shapesMenu` | 1380 | DRAWING ENGINE |
| `fn` | `getBounds` | 1394 | DRAWING ENGINE |
| `fn` | `hitTest` | 1407 | DRAWING ENGINE |
| `fn` | `isInsideDiagram` | 1430 | DRAWING ENGINE |
| `fn` | `renderBoard` | 1669 | SMART SNAP |

### `desk/input` — 38

| | name | line | now in |
|---|---|---|---|
| `let` | `tool` | 180 | STATE |
| `let` | `shapeType` | 181 | STATE |
| `let` | `inkColor` | 182 | STATE |
| `let` | `inkWidth` | 183 | STATE |
| `let` | `snapOn` | 184 | STATE |
| `let` | `spaceHeld` | 185 | STATE |
| `let` | `laserTrail` | 191 | STATE |
| `let` | `laserActive` | 192 | STATE |
| `fn` | `setTool` | 1343 | DRAWING ENGINE |
| `let` | `pState` | 1841 | POINTER EVENTS |
| `const` | `touchUI` | 2308 | FIRST-USE TIPS |
| `fn` | `capturePtr` | 2309 | FIRST-USE TIPS |
| `fn` | `onBoardDown` | 2310 | FIRST-USE TIPS |
| `fn` | `scheduleSnap` | 2384 | FIRST-USE TIPS |
| `fn` | `onBoardMove` | 2404 | FIRST-USE TIPS |
| `fn` | `onBoardUp` | 2468 | FIRST-USE TIPS |
| `fn` | `onBoardDblClick` | 2504 | FIRST-USE TIPS |
| `const` | `touchPts` | 2515 | TOUCH / IPAD INPUT |
| `let` | `tapGesture` | 2516 | TOUCH / IPAD INPUT |
| `let` | `pinch` | 2517 | TOUCH / IPAD INPUT |
| `let` | `penSeen` | 2518 | TOUCH / IPAD INPUT |
| `let` | `lastPenUp` | 2519 | TOUCH / IPAD INPUT |
| `const` | `UI_TARGETS` | 2520 | TOUCH / IPAD INPUT |
| `const` | `button` | 2520 | TOUCH / IPAD INPUT |
| `const` | `input` | 2520 | TOUCH / IPAD INPUT |
| `const` | `textarea` | 2520 | TOUCH / IPAD INPUT |
| `const` | `select` | 2520 | TOUCH / IPAD INPUT |
| `const` | `a` | 2520 | TOUCH / IPAD INPUT |
| `fn` | `touchesDraw` | 2522 | TOUCH / IPAD INPUT |
| `fn` | `setPanHint` | 2523 | TOUCH / IPAD INPUT |
| `fn` | `startPinch` | 2529 | TOUCH / IPAD INPUT |
| `fn` | `updatePinch` | 2533 | TOUCH / IPAD INPUT |
| `fn` | `cancelActiveStroke` | 2542 | TOUCH / IPAD INPUT |
| `fn` | `stageDown` | 2554 | TOUCH / IPAD INPUT |
| `fn` | `stageMove` | 2575 | TOUCH / IPAD INPUT |
| `fn` | `stageUp` | 2594 | TOUCH / IPAD INPUT |
| `let` | `gestureScale` | 2629 | TOUCH / IPAD INPUT |
| `const` | `gestureOverUi` | 2630 | TOUCH / IPAD INPUT |

### `desk/strokes` — 3

| | name | line | now in |
|---|---|---|---|
| `fn` | `drawPoly` | 1599 | SMART SNAP |
| `fn` | `drawStamp` | 1822 | SMART SNAP |
| `fn` | `drawMark` | 2033 | GEOMETRY MARKS |

### `desk/undo` — 10

| | name | line | now in |
|---|---|---|---|
| `const` | `undoByQ` | 187 | STATE |
| `const` | `redoByQ` | 188 | STATE |
| `let` | `undoOpen` | 1299 | DRAWING ENGINE |
| `fn` | `objMap` | 1300 | DRAWING ENGINE |
| `fn` | `closeUndo` | 1301 | DRAWING ENGINE |
| `fn` | `pushUndo` | 1310 | DRAWING ENGINE |
| `fn` | `noteRemote` | 1315 | DRAWING ENGINE |
| `fn` | `applyChanges` | 1316 | DRAWING ENGINE |
| `fn` | `undo` | 1326 | DRAWING ENGINE |
| `fn` | `redo` | 1333 | DRAWING ENGINE |

### `desk/select` — 21

| | name | line | now in |
|---|---|---|---|
| `let` | `selectedId` | 189 | STATE |
| `var` | `multiSel` | 2058 | LASSO / MULTI-SELECT |
| `fn` | `clearSel` | 2059 | LASSO / MULTI-SELECT |
| `fn` | `selObjs` | 2060 | LASSO / MULTI-SELECT |
| `fn` | `selBounds` | 2061 | LASSO / MULTI-SELECT |
| `fn` | `cloneSel` | 2067 | LASSO / MULTI-SELECT |
| `fn` | `moveObjFrom` | 2068 | LASSO / MULTI-SELECT |
| `fn` | `scaleObjFrom` | 2072 | LASSO / MULTI-SELECT |
| `fn` | `pointInPoly` | 2079 | LASSO / MULTI-SELECT |
| `fn` | `finishLasso` | 2087 | LASSO / MULTI-SELECT |
| `var` | `boardClip` | 2098 | LASSO / MULTI-SELECT |
| `var` | `clipToken` | 2098 | LASSO / MULTI-SELECT |
| `var` | `clipNoSys` | 2098 | LASSO / MULTI-SELECT |
| `fn` | `newId` | 2099 | LASSO / MULTI-SELECT |
| `fn` | `pasteObjs` | 2100 | LASSO / MULTI-SELECT |
| `fn` | `duplicateSel` | 2109 | LASSO / MULTI-SELECT |
| `fn` | `deleteSel` | 2110 | LASSO / MULTI-SELECT |
| `fn` | `copySel` | 2115 | LASSO / MULTI-SELECT |
| `fn` | `pasteClip` | 2124 | LASSO / MULTI-SELECT |
| `var` | `selBar` | 2125 | LASSO / MULTI-SELECT |
| `fn` | `placeSelBar` | 2129 | LASSO / MULTI-SELECT |

### `desk/snap` — 23

| | name | line | now in |
|---|---|---|---|
| `const` | `SNAP_ANG` | 1442 | SMART SNAP |
| `const` | `vsub` | 1443 | SMART SNAP |
| `const` | `vadd` | 1443 | SMART SNAP |
| `const` | `vmul` | 1443 | SMART SNAP |
| `const` | `vlen` | 1444 | SMART SNAP |
| `const` | `vdist` | 1444 | SMART SNAP |
| `const` | `vrot` | 1445 | SMART SNAP |
| `fn` | `angAt` | 1446 | SMART SNAP |
| `fn` | `dirDiff` | 1447 | SMART SNAP |
| `fn` | `axisTurn` | 1448 | SMART SNAP |
| `fn` | `rotAll` | 1452 | SMART SNAP |
| `fn` | `centroid` | 1453 | SMART SNAP |
| `fn` | `resample` | 1454 | SMART SNAP |
| `fn` | `findCorners` | 1467 | SMART SNAP |
| `fn` | `straightRatio` | 1491 | SMART SNAP |
| `fn` | `snapMagnets` | 1496 | SMART SNAP |
| `fn` | `nearestMagnet` | 1509 | SMART SNAP |
| `fn` | `stickVertices` | 1510 | SMART SNAP |
| `fn` | `regularTriangle` | 1518 | SMART SNAP |
| `fn` | `regularQuad` | 1550 | SMART SNAP |
| `fn` | `makePoly` | 1591 | SMART SNAP |
| `fn` | `polyWorld` | 1598 | SMART SNAP |
| `fn` | `trySnap` | 1611 | SMART SNAP |

### `desk/text` — 44

| | name | line | now in |
|---|---|---|---|
| `var` | `MATH_TRIGGER` | 1844 | MATH IN TEXT |
| `var` | `MATH_WORDS` | 1845 | MATH IN TEXT |
| `var` | `MATH_OPS` | 1846 | MATH IN TEXT |
| `var` | `mc` | 1847 | MATH IN TEXT |
| `var` | `mFont` | 1848 | MATH IN TEXT |
| `var` | `sans` | 1848 | MATH IN TEXT |
| `fn` | `mText` | 1849 | MATH IN TEXT |
| `fn` | `mRow` | 1853 | MATH IN TEXT |
| `fn` | `mSup` | 1858 | MATH IN TEXT |
| `fn` | `mFrac` | 1863 | MATH IN TEXT |
| `fn` | `mSqrt` | 1873 | MATH IN TEXT |
| `fn` | `mParen` | 1884 | MATH IN TEXT |
| `fn` | `mTokens` | 1890 | MATH IN TEXT |
| `fn` | `mAst` | 1910 | MATH IN TEXT |
| `fn` | `mLay` | 1940 | MATH IN TEXT |
| `fn` | `mInner` | 1948 | MATH IN TEXT |
| `var` | `textBlockCache` | 1949 | MATH IN TEXT |
| `fn` | `textBlock` | 1950 | MATH IN TEXT |
| `fn` | `drawTextBlock` | 1966 | MATH IN TEXT |
| `const` | `textBox` | 2857 | TEXT TOOL |
| `const` | `symBar` | 2858 | TEXT TOOL |
| `const` | `measureCtx` | 2859 | TEXT TOOL |
| `let` | `textTargetWorld` | 2860 | TEXT TOOL |
| `let` | `editingObj` | 2860 | TEXT TOOL |
| `let` | `textFont` | 2860 | TEXT TOOL |
| `let` | `textColor` | 2860 | TEXT TOOL |
| `const` | `textOpen` | 2861 | TEXT TOOL |
| `fn` | `textWidth` | 2862 | TEXT TOOL |
| `fn` | `layoutText` | 2866 | TEXT TOOL |
| `fn` | `keepTextVisible` | 2889 | TEXT TOOL |
| `let` | `textLiveTimer` | 2903 | TEXT TOOL |
| `let` | `textLiveId` | 2903 | TEXT TOOL |
| `fn` | `sendTextLive` | 2904 | TEXT TOOL |
| `fn` | `openText` | 2913 | TEXT TOOL |
| `fn` | `closeText` | 2932 | TEXT TOOL |
| `fn` | `calcEval` | 2939 | TEXT TOOL |
| `fn` | `calcFormat` | 3001 | TEXT TOOL |
| `fn` | `calcLine` | 3009 | TEXT TOOL |
| `fn` | `quickCalc` | 3018 | TEXT TOOL |
| `const` | `calcHint` | 3027 | TEXT TOOL |
| `fn` | `updateCalcHint` | 3029 | TEXT TOOL |
| `fn` | `commitText` | 3045 | TEXT TOOL |
| `fn` | `cancelText` | 3061 | TEXT TOOL |
| `fn` | `insertAtCaret` | 3070 | TEXT TOOL |

### `desk/grid` — 5

| | name | line | now in |
|---|---|---|---|
| `fn` | `gridGeom` | 1972 | COORDINATE GRID |
| `fn` | `drawGrid` | 1973 | COORDINATE GRID |
| `fn` | `gridAt` | 1998 | COORDINATE GRID |
| `fn` | `snapToGrid` | 2005 | COORDINATE GRID |
| `fn` | `drawGridPoint` | 2010 | COORDINATE GRID |

### `desk/widgets` — 12

| | name | line | now in |
|---|---|---|---|
| `let` | `boardWidgets` | 159 | STATE |
| `fn` | `makeWidgetInteractive` | 3175 | ON-BOARD WIDGETS |
| `fn` | `spawnFormulaOnBoard` | 3197 | ON-BOARD WIDGETS |
| `const` | `desmosReadyCbs` | 3207 | ON-BOARD WIDGETS |
| `fn` | `whenDesmosReady` | 3208 | ON-BOARD WIDGETS |
| `fn` | `flushDesmosReady` | 3209 | ON-BOARD WIDGETS |
| `fn` | `putInDesmos` | 3210 | ON-BOARD WIDGETS |
| `fn` | `spawnDesmosOnBoard` | 3224 | ON-BOARD WIDGETS |
| `const` | `TOPIC_NAMES` | 3234 | ON-BOARD WIDGETS |
| `fn` | `spawnCardsOnBoard` | 3235 | ON-BOARD WIDGETS |
| `fn` | `renderCardsWidget` | 3244 | ON-BOARD WIDGETS |
| `fn` | `renderBoardWidget` | 3331 | ON-BOARD WIDGETS |

### `desk/eraser` — 2

| | name | line | now in |
|---|---|---|---|
| `let` | `eraseHintAt` | 4235 | BOOT |
| `fn` | `eraseHint` | 4236 | BOOT |

### `desk/scribble` — 2

| | name | line | now in |
|---|---|---|---|
| `fn` | `scribbleTargets` | 4646 | BOOT |
| `fn` | `tryScribbleErase` | 4670 | BOOT |

### `desk/layouts/workspace` — 4

| | name | line | now in |
|---|---|---|---|
| `let` | `diagramScale` | 157 | STATE |
| `let` | `customDiagramImg` | 163 | STATE |
| `fn` | `getDiagramWorldRect` | 1277 | DIAGRAM SCALE + LINKED INK |
| `fn` | `applyDiagramScaleUI` | 1281 | DIAGRAM SCALE + LINKED INK |

### `mech/M5` — 6

| | name | line | now in |
|---|---|---|---|
| `let` | `replay` | 2803 | FEELINGS |
| `const` | `replayBar` | 2804 | FEELINGS |
| `fn` | `startReplay` | 2805 | FEELINGS |
| `let` | `replaySpeed` | 2815 | FEELINGS |
| `fn` | `replayTick` | 2816 | FEELINGS |
| `fn` | `stopReplay` | 2838 | FEELINGS |

### `features/room` — 124

| | name | line | now in |
|---|---|---|---|
| `let` | `activeRoom` | 166 | STATE |
| `let` | `savedRooms` | 167 | STATE |
| `const` | `peerLasers` | 193 | STATE |
| `let` | `sb` | 238 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `roomChannel` | 239 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `roomCode` | 240 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `isHost` | 241 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `tutorLocked` | 242 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `peers` | 243 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `lastCursorSend` | 244 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `rememberRoom` | 296 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `renderSavedRooms` | 310 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `swapRoom` | 340 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `lastLiveStrokeSend` | 350 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `setRoomStatus` | 352 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `clearBoardMemory` | 358 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `peerTexts` | 371 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `mergeRemoteObject` | 373 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `syncedObjs` | 384 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `syncedWidgets` | 384 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `snapshotSynced` | 385 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `diffAgainst` | 389 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `applyBoardOps` | 402 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `broadcastObject` | 414 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `boardPayload` | 425 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `desmosSendTimer` | 435 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `desmosList` | 462 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dBlank` | 463 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dLive` | 464 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dJ` | 465 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `whatever` | 465 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `dClock` | 466 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `dQid` | 466 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dMeta` | 467 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `lid` | 467 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dKeyOf` | 468 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dPending` | 469 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dNewer` | 470 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `applyRemoteWidgets` | 625 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `joinRoom` | 658 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `leaveRoom` | 843 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `applyRoomSnapshot` | 861 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `dbWriteTimer` | 885 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `lastMeta` | 885 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `broadcastBoard` | 886 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `writeRoomDb` | 905 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `renderPeerCursors` | 922 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `myName` | 2643 | FEELINGS |
| `const` | `fxLayer` | 2644 | FEELINGS |
| `const` | `fxScale` | 2647 | FEELINGS |
| `fn` | `anchorFx` | 2654 | FEELINGS |
| `fn` | `floatEmoji` | 2660 | FEELINGS |
| `fn` | `sendReaction` | 2672 | FEELINGS |
| `let` | `pickerAt` | 2679 | FEELINGS |
| `let` | `holdTimer` | 2679 | FEELINGS |
| `let` | `holdStart` | 2679 | FEELINGS |
| `const` | `closePicker` | 2687 | FEELINGS |
| `let` | `lastPtr` | 2688 | FEELINGS |
| `let` | `lastBoardPtr` | 2691 | FEELINGS |
| `fn` | `clearHold` | 2707 | FEELINGS |
| `fn` | `addLostPin` | 2723 | FEELINGS |
| `fn` | `drawPin` | 2729 | FEELINGS |
| `const` | `pinMenu` | 2744 | FEELINGS |
| `let` | `pinMenuFor` | 2745 | FEELINGS |
| `fn` | `openPinMenu` | 2746 | FEELINGS |
| `const` | `confCanvas` | 2765 | FEELINGS |
| `const` | `confCtx` | 2765 | FEELINGS |
| `let` | `confParts` | 2766 | FEELINGS |
| `let` | `confRaf` | 2766 | FEELINGS |
| `const` | `roomBackdrop` | 3974 | ROOM MODAL |
| `const` | `PEOPLE_COLORS` | 4091 | BOOT |
| `const` | `people` | 4093 | BOOT |
| `fn` | `myColor` | 4094 | BOOT |
| `fn` | `applyMyColorVars` | 4095 | BOOT |
| `fn` | `takenColors` | 4100 | BOOT |
| `fn` | `hello` | 4101 | BOOT |
| `fn` | `seePerson` | 4102 | BOOT |
| `fn` | `renderPeople` | 4122 | BOOT |
| `const` | `SLEEP_MS` | 4178 | BOOT |
| `const` | `curEls` | 4179 | BOOT |
| `const` | `isAsleep` | 4180 | BOOT |
| `fn` | `renderPeerCursorsNew` | 4181 | BOOT |
| `let` | `lastCurAt` | 4222 | BOOT |
| `let` | `lastCurWire` | 4222 | BOOT |
| `const` | `keepAwake` | 4223 | BOOT |
| `const` | `isMine` | 4234 | BOOT |
| `fn` | `recvTimer` | 4366 | BOOT |
| `let` | `following` | 4389 | BOOT |
| `const` | `followers` | 4390 | BOOT |
| `let` | `lastCamSend` | 4391 | BOOT |
| `let` | `camSendTimer` | 4391 | BOOT |
| `let` | `applyingRemoteCam` | 4391 | BOOT |
| `fn` | `viewWire` | 4392 | BOOT |
| `fn` | `applyView` | 4393 | BOOT |
| `fn` | `sendCam` | 4401 | BOOT |
| `fn` | `onCameraMoved` | 4409 | BOOT |
| `fn` | `startFollow` | 4414 | BOOT |
| `fn` | `stopFollow` | 4422 | BOOT |
| `fn` | `goToPerson` | 4427 | BOOT |
| `fn` | `wireTiramisuRoom` | 4439 | BOOT |
| `fn` | `onPresenceSync` | 4447 | BOOT |
| `fn` | `onRoomJoined` | 4457 | BOOT |
| `fn` | `onRoomLeft` | 4458 | BOOT |
| `fn` | `retrack` | 4533 | BOOT |
| `const` | `meBig` | 4558 | BOOT |
| `fn` | `paintMeBig` | 4559 | BOOT |
| `const` | `STK_MAX` | 4689 | TELEGRAM STICKERS |
| `fn` | `stickerFn` | 4690 | TELEGRAM STICKERS |
| `const` | `stkUrl` | 4694 | TELEGRAM STICKERS |
| `const` | `isSafari` | 4695 | TELEGRAM STICKERS |
| `let` | `lottieP` | 4696 | TELEGRAM STICKERS |
| `fn` | `loadLottie` | 4697 | TELEGRAM STICKERS |
| `const` | `lottieData` | 4702 | TELEGRAM STICKERS |
| `fn` | `getLottie` | 4703 | TELEGRAM STICKERS |
| `fn` | `stickerThumb` | 4705 | TELEGRAM STICKERS |
| `fn` | `stickerFull` | 4712 | TELEGRAM STICKERS |
| `fn` | `floatSticker` | 4723 | TELEGRAM STICKERS |
| `fn` | `sendSticker` | 4732 | TELEGRAM STICKERS |
| `fn` | `renderPickerStickers` | 4737 | TELEGRAM STICKERS |
| `let` | `stkPack` | 4745 | TELEGRAM STICKERS |
| `const` | `stkStatus` | 4746 | TELEGRAM STICKERS |
| `const` | `hasStk` | 4747 | TELEGRAM STICKERS |
| `fn` | `renderStickerSettings` | 4748 | TELEGRAM STICKERS |
| `fn` | `loadPack` | 4775 | TELEGRAM STICKERS |

### `features/desmos` — 19

| | name | line | now in |
|---|---|---|---|
| `let` | `desmosCalc` | 161 | STATE |
| `let` | `savedDesmosState` | 162 | STATE |
| `fn` | `shareableDesmos` | 441 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `canon` | 448 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dEnsureQ` | 471 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dSeed` | 473 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `rememberDesmosIds` | 478 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dCollect` | 480 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dSnapshot` | 499 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dWrite` | 506 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dLidFor` | 530 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dApply` | 538 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `applyDesmosState` | 567 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `onDesmosSelectionChange` | 578 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `dMergeIntoSaved` | 593 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `onLocalDesmosChange` | 608 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `formatDesmosLatex` | 3096 | DESMOS COMPOSITE SNAPSHOT |
| `fn` | `buildDesmosComposite` | 3126 | DESMOS COMPOSITE SNAPSHOT |
| `fn` | `snapshotDesmosComposite` | 3168 | DESMOS COMPOSITE SNAPSHOT |

### `features/photos` — 6

| | name | line | now in |
|---|---|---|---|
| `let` | `desmosPhotos` | 160 | STATE |
| `let` | `soloMode` | 176 | STATE |
| `let` | `soloRevealed` | 177 | STATE |
| `fn` | `pinImageToBoard` | 3722 | NUET BANK |
| `fn` | `renderPhotos` | 3736 | PHOTOS + SOLO MODE |
| `fn` | `handlePastedFile` | 3765 | PHOTOS + SOLO MODE |

### `features/ingest` — 6

| | name | line | now in |
|---|---|---|---|
| `const` | `nuetUI` | 3548 | NUET BANK |
| `fn` | `nuetRender` | 3549 | NUET BANK |
| `fn` | `nuetAnswer` | 3556 | NUET BANK |
| `fn` | `nuetFinish` | 3565 | NUET BANK |
| `fn` | `nuetAddFiles` | 3573 | NUET BANK |
| `const` | `nm` | 3595 | NUET BANK |

### `features/export` — 1

| | name | line | now in |
|---|---|---|---|
| `fn` | `wrapText` | 3841 | EXPORT PNG |

### `ui/shell` — 32

| | name | line | now in |
|---|---|---|---|
| `let` | `zenOn` | 178 | STATE |
| `fn` | `paintAnswer` | 1024 | QUESTION LOADING & SWITCHING |
| `fn` | `keyName` | 2174 | SHORTCUT SHEET |
| `const` | `SV` | 2175 | SHORTCUT SHEET |
| `const` | `GI` | 2176 | SHORTCUT SHEET |
| `const` | `GESTURE_PIC` | 2187 | SHORTCUT SHEET |
| `let` | `keysHelpHeldAt` | 2195 | SHORTCUT SHEET |
| `fn` | `keysHelpDown` | 2196 | SHORTCUT SHEET |
| `fn` | `keysHelpUp` | 2201 | SHORTCUT SHEET |
| `fn` | `openKeysHelp` | 2206 | SHORTCUT SHEET |
| `fn` | `paintKeyHints` | 2246 | SHORTCUT SHEET |
| `const` | `TIPS` | 2253 | FIRST-USE TIPS |
| `const` | `TIP_KEY` | 2273 | FIRST-USE TIPS |
| `let` | `tipSeen` | 2274 | FIRST-USE TIPS |
| `let` | `tipTimer` | 2275 | FIRST-USE TIPS |
| `let` | `tipShown` | 2275 | FIRST-USE TIPS |
| `const` | `saveTips` | 2276 | FIRST-USE TIPS |
| `fn` | `hideTip` | 2277 | FIRST-USE TIPS |
| `fn` | `maybeTip` | 2278 | FIRST-USE TIPS |
| `const` | `sideDrawer` | 3479 | DRAWER |
| `const` | `views` | 3480 | DRAWER |
| `const` | `subBtns` | 3481 | DRAWER |
| `let` | `activeDrawerTab` | 3482 | DRAWER |
| `fn` | `openDrawerTab` | 3484 | DRAWER |
| `fn` | `closeDrawer` | 3492 | DRAWER |
| `fn` | `renderFormulas` | 3637 | NUET BANK |
| `fn` | `toggleZen` | 3848 | ZEN MODE |
| `fn` | `placeMenu` | 4134 | BOOT |
| `const` | `moreMenu` | 4142 | BOOT |
| `fn` | `closeMenus` | 4145 | BOOT |
| `fn` | `openPersonMenu` | 4154 | BOOT |
| `fn` | `confirmBox` | 4257 | BOOT |

### `ui/picker` — 18

| | name | line | now in |
|---|---|---|---|
| `let` | `filterTopic` | 3503 | DRAWER |
| `let` | `filterDiff` | 3503 | DRAWER |
| `let` | `filterStatus` | 3503 | DRAWER |
| `fn` | `statusOk` | 3505 | DRAWER |
| `fn` | `inCollection` | 3512 | DRAWER |
| `fn` | `collectionIdx` | 3517 | DRAWER |
| `fn` | `updateNavText` | 3518 | DRAWER |
| `fn` | `stepCollection` | 3524 | DRAWER |
| `fn` | `initTopicDropdown` | 3599 | NUET BANK |
| `fn` | `renderQuestionBrowser` | 3611 | NUET BANK |
| `const` | `pickerBd` | 4282 | BOOT |
| `const` | `TOPICS` | 4283 | BOOT |
| `const` | `numOf` | 4284 | BOOT |
| `fn` | `segButtons` | 4285 | BOOT |
| `fn` | `renderPicker` | 4289 | BOOT |
| `fn` | `afterFilter` | 4310 | BOOT |
| `fn` | `openQPicker` | 4311 | BOOT |
| `fn` | `closeQPicker` | 4312 | BOOT |

### `ui/palette` — 3

| | name | line | now in |
|---|---|---|---|
| `fn` | `renderColorPalette` | 1362 | DRAWING ENGINE |
| `fn` | `renderColorPaletteNew` | 4244 | BOOT |
| `fn` | `updateTray` | 4273 | BOOT |

### `ui/reactions` — 9

| | name | line | now in |
|---|---|---|---|
| `const` | `picker` | 2678 | FEELINGS |
| `fn` | `openPicker` | 2680 | FEELINGS |
| `fn` | `armHold` | 2708 | FEELINGS |
| `const` | `EMOJI_BANK` | 4497 | BOOT |
| `let` | `quickSlot` | 4498 | BOOT |
| `const` | `QUICK_MAX` | 4500 | BOOT |
| `fn` | `putQuick` | 4501 | BOOT |
| `fn` | `renderQuickEditor` | 4507 | BOOT |
| `fn` | `renderPickerQuick` | 4527 | BOOT |

### `ui/timer` — 10

| | name | line | now in |
|---|---|---|---|
| `let` | `timer` | 4327 | BOOT |
| `let` | `tpMinutes` | 4328 | BOOT |
| `let` | `timerTick` | 4328 | BOOT |
| `const` | `fmt` | 4329 | BOOT |
| `fn` | `timerLeft` | 4330 | BOOT |
| `fn` | `paintTimer` | 4331 | BOOT |
| `fn` | `beep` | 4344 | BOOT |
| `fn` | `runTimerLoop` | 4353 | BOOT |
| `fn` | `setTimer` | 4361 | BOOT |
| `const` | `timerWire` | 4365 | BOOT |

### `ui/cursors` — 4

| | name | line | now in |
|---|---|---|---|
| `const` | `CURSOR_STYLES` | 4593 | BOOT |
| `fn` | `cursorSvg` | 4594 | BOOT |
| `fn` | `myCursorStyle` | 4635 | BOOT |
| `fn` | `renderCursorPicker` | 4636 | BOOT |

### `ui/settings` — 10

| | name | line | now in |
|---|---|---|---|
| `const` | `settingsBackdrop` | 3906 | SETTINGS MODAL |
| `let` | `listeningKeybind` | 3907 | SETTINGS MODAL |
| `const` | `KEY_LABELS` | 3909 | SETTINGS MODAL |
| `fn` | `populateSettingsUI` | 3910 | SETTINGS MODAL |
| `const` | `TAB_TITLES` | 4462 | BOOT |
| `fn` | `showSettingsTab` | 4463 | BOOT |
| `fn` | `openSettings` | 4469 | BOOT |
| `fn` | `renderMyColorSwatches` | 4471 | BOOT |
| `fn` | `renderExtraInks` | 4485 | BOOT |
| `fn` | `populateTiramisuSettings` | 4534 | BOOT |

### `ui/feel` — 24

| | name | line | now in |
|---|---|---|---|
| `const` | `liveFx` | 2646 | FEELINGS |
| `fn` | `placeFx` | 2648 | FEELINGS |
| `fn` | `repositionFx` | 2658 | FEELINGS |
| `let` | `streak` | 2764 | FEELINGS |
| `fn` | `confetti` | 2767 | FEELINGS |
| `fn` | `confStep` | 2775 | FEELINGS |
| `fn` | `showBanner` | 2786 | FEELINGS |
| `fn` | `celebrate` | 2792 | FEELINGS |
| `let` | `shakeUntil` | 4556 | BOOT |
| `const` | `shakeTrail` | 4557 | BOOT |
| `const` | `calmMotion` | 4798 | FEEL |
| `fn` | `playAnim` | 4799 | FEEL |
| `let` | `lastAnswerLook` | 4807 | FEEL |
| `fn` | `animateAnswer` | 4808 | FEEL |
| `let` | `inkSeen` | 4819 | FEEL |
| `let` | `inkSeenQ` | 4819 | FEEL |
| `fn` | `sampleObject` | 4820 | FEEL |
| `fn` | `crumble` | 4840 | FEEL |
| `fn` | `watchInk` | 4856 | FEEL |
| `let` | `lastCardQ` | 4867 | FEEL |
| `let` | `cardArrivedAt` | 4867 | FEEL |
| `fn` | `animateCard` | 4868 | FEEL |
| `const` | `avSeen` | 4875 | FEEL |
| `fn` | `popNewAvatars` | 4876 | FEEL |

