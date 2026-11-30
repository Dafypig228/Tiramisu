# MAP.md — where every piece of `app.js` goes

Written for `ARCHITECTURE.md` section 6 step 4. **Nothing has been moved.**
This is the plan to argue with before any code moves.

`app.js` is one IIFE of 4891 lines: **295 top-level functions** and **201 top-level `let`/`const`/`var`**, in 35 commented sections. Every one of them is below.

Rules this follows, from section 0: one move per commit, no behaviour change,
tools never call each other (they go through World and You).

## Read this part first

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

### Two notes on the result

- **`main.js` has no entries below, and that is right.** Section 6 says main.js is
  boot only, and the boot section of `app.js` is pure wiring: it declares nothing
  at the top level. Everything the BOOT banner appears to contain (menus, peer
  cursors, the timer, follow, the cursor styles, scribble erase, the quick-reaction
  editor) is a feature that was written after boot and is listed under its own
  module.
- **`features/room` is the biggest by far (129).** That is honest, not a mistake:
  multiplayer, presence, peer cursors, follow, reactions, stickers and the room
  modal are all one tangle today. It should end up as several files under
  `features/room/`. I have not guessed the split, because step 10 is where that
  gets decided and it depends on what the board API ends up looking like.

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
| `const` | `$` | 4097 | BOOT |
| `const` | `initial` | 4099 | BOOT |
| `fn` | `toastAction` | 4439 | BOOT |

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

### `world/catalog` — 10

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
| `let` | `progress` | 175 | STATE |

### `world/objects` — 32

| | name | line | now in |
|---|---|---|---|
| `const` | `resolveCardIds` | 21 | (before any section) |
| `const` | `cardById` | 22 | (before any section) |
| `const` | `cardApi` | 33 | (before any section) |
| `fn` | `currentQ` | 925 | QUESTION LOADING & SWITCHING |
| `fn` | `switchQuestion` | 927 | QUESTION LOADING & SWITCHING |
| `fn` | `updateStarUI` | 1008 | QUESTION LOADING & SWITCHING |
| `let` | `answerState` | 1022 | QUESTION LOADING & SWITCHING |
| `const` | `escHtml` | 1023 | QUESTION LOADING & SWITCHING |
| `fn` | `paintAnswer` | 1024 | QUESTION LOADING & SWITCHING |
| `fn` | `setAnswer` | 1042 | QUESTION LOADING & SWITCHING |
| `let` | `gridSendTimer` | 1047 | QUESTION LOADING & SWITCHING |
| `let` | `missedThisVisit` | 1056 | QUESTION LOADING & SWITCHING |
| `const` | `NUET_SECTIONS` | 3540 | NUET BANK |
| `fn` | `nuetDb` | 3541 | NUET BANK |
| `fn` | `nuetAll` | 3542 | NUET BANK |
| `fn` | `nuetPut` | 3543 | NUET BANK |
| `fn` | `nuetDel` | 3544 | NUET BANK |
| `fn` | `nuetToQ` | 3545 | NUET BANK |
| `fn` | `loadNuetQuestions` | 3546 | NUET BANK |
| `fn` | `photoToJpeg` | 3550 | NUET BANK |
| `const` | `nuetUI` | 3555 | NUET BANK |
| `fn` | `nuetRender` | 3556 | NUET BANK |
| `fn` | `nuetAnswer` | 3563 | NUET BANK |
| `fn` | `nuetFinish` | 3572 | NUET BANK |
| `fn` | `nuetAddFiles` | 3580 | NUET BANK |
| `const` | `nm` | 3602 | NUET BANK |
| `fn` | `initTopicDropdown` | 3606 | NUET BANK |
| `fn` | `renderQuestionBrowser` | 3618 | NUET BANK |
| `let` | `formulaTopic` | 3631 | NUET BANK |
| `fn` | `filterCards` | 3632 | NUET BANK |
| `fn` | `renderFormulas` | 3644 | NUET BANK |
| `fn` | `pinImageToBoard` | 3729 | NUET BANK |

### `world/migrations` — 1

| | name | line | now in |
|---|---|---|---|
| `const` | `CARD_MAP_OLD` | 6 | (before any section) |

### `you/log` — 1

| | name | line | now in |
|---|---|---|---|
| `let` | `picked` | 164 | STATE |

### `desk/board` — 5

| | name | line | now in |
|---|---|---|---|
| `fn` | `homeCam` | 153 | STATE |
| `let` | `objects` | 158 | STATE |
| `fn` | `workspaceKey` | 3864 | SAVE / LOAD / PACK |
| `fn` | `saveWorkspace` | 3867 | SAVE / LOAD / PACK |
| `fn` | `loadWorkspace` | 3874 | SAVE / LOAD / PACK |

### `desk/canvas` — 38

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
| `fn` | `refreshShields` | 1164 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `setActiveWin` | 1176 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `openWindowByTap` | 1185 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `startPendingWin` | 1198 | CAMERA, PAN & SMART CLICK-THROUGH |
| `const` | `endPendingWin` | 1221 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `ctrlWheelZoom` | 1252 | CAMERA, PAN & SMART CLICK-THROUGH |
| `fn` | `resizeCanvas` | 1289 | DRAWING ENGINE |
| `let` | `undoOpen` | 1299 | DRAWING ENGINE |
| `fn` | `objMap` | 1300 | DRAWING ENGINE |
| `fn` | `closeUndo` | 1301 | DRAWING ENGINE |
| `fn` | `pushUndo` | 1310 | DRAWING ENGINE |
| `fn` | `noteRemote` | 1315 | DRAWING ENGINE |
| `fn` | `applyChanges` | 1316 | DRAWING ENGINE |
| `fn` | `undo` | 1326 | DRAWING ENGINE |
| `fn` | `redo` | 1333 | DRAWING ENGINE |
| `fn` | `setTool` | 1343 | DRAWING ENGINE |
| `fn` | `renderColorPalette` | 1362 | DRAWING ENGINE |
| `fn` | `renderColorPaletteOld` | 1363 | DRAWING ENGINE |
| `const` | `grids` | 1378 | DRAWING ENGINE |
| `fn` | `applyGrid` | 1379 | DRAWING ENGINE |
| `const` | `shapesBtn` | 1386 | DRAWING ENGINE |
| `const` | `shapesMenu` | 1387 | DRAWING ENGINE |
| `fn` | `getBounds` | 1401 | DRAWING ENGINE |
| `fn` | `hitTest` | 1414 | DRAWING ENGINE |
| `fn` | `isInsideDiagram` | 1437 | DRAWING ENGINE |

### `desk/input` — 25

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
| `let` | `pState` | 1848 | POINTER EVENTS |
| `const` | `touchPts` | 2522 | TOUCH / IPAD INPUT |
| `let` | `tapGesture` | 2523 | TOUCH / IPAD INPUT |
| `let` | `pinch` | 2524 | TOUCH / IPAD INPUT |
| `let` | `penSeen` | 2525 | TOUCH / IPAD INPUT |
| `let` | `lastPenUp` | 2526 | TOUCH / IPAD INPUT |
| `const` | `UI_TARGETS` | 2527 | TOUCH / IPAD INPUT |
| `fn` | `touchesDraw` | 2529 | TOUCH / IPAD INPUT |
| `fn` | `setPanHint` | 2530 | TOUCH / IPAD INPUT |
| `fn` | `startPinch` | 2536 | TOUCH / IPAD INPUT |
| `fn` | `updatePinch` | 2540 | TOUCH / IPAD INPUT |
| `fn` | `cancelActiveStroke` | 2549 | TOUCH / IPAD INPUT |
| `fn` | `stageDown` | 2561 | TOUCH / IPAD INPUT |
| `fn` | `stageMove` | 2582 | TOUCH / IPAD INPUT |
| `fn` | `stageUp` | 2601 | TOUCH / IPAD INPUT |
| `let` | `gestureScale` | 2636 | TOUCH / IPAD INPUT |
| `const` | `gestureOverUi` | 2637 | TOUCH / IPAD INPUT |

### `desk/strokes` — 1

| | name | line | now in |
|---|---|---|---|
| `fn` | `drawMark` | 2040 | GEOMETRY MARKS |

### `desk/undo` — 2

| | name | line | now in |
|---|---|---|---|
| `const` | `undoByQ` | 187 | STATE |
| `const` | `redoByQ` | 188 | STATE |

### `desk/select` — 19

| | name | line | now in |
|---|---|---|---|
| `let` | `selectedId` | 189 | STATE |
| `var` | `multiSel` | 2065 | LASSO / MULTI-SELECT |
| `fn` | `clearSel` | 2066 | LASSO / MULTI-SELECT |
| `fn` | `selObjs` | 2067 | LASSO / MULTI-SELECT |
| `fn` | `selBounds` | 2068 | LASSO / MULTI-SELECT |
| `fn` | `cloneSel` | 2074 | LASSO / MULTI-SELECT |
| `fn` | `moveObjFrom` | 2075 | LASSO / MULTI-SELECT |
| `fn` | `scaleObjFrom` | 2079 | LASSO / MULTI-SELECT |
| `fn` | `pointInPoly` | 2086 | LASSO / MULTI-SELECT |
| `fn` | `finishLasso` | 2094 | LASSO / MULTI-SELECT |
| `var` | `boardClip` | 2105 | LASSO / MULTI-SELECT |
| `fn` | `newId` | 2106 | LASSO / MULTI-SELECT |
| `fn` | `pasteObjs` | 2107 | LASSO / MULTI-SELECT |
| `fn` | `duplicateSel` | 2116 | LASSO / MULTI-SELECT |
| `fn` | `deleteSel` | 2117 | LASSO / MULTI-SELECT |
| `fn` | `copySel` | 2122 | LASSO / MULTI-SELECT |
| `fn` | `pasteClip` | 2131 | LASSO / MULTI-SELECT |
| `var` | `selBar` | 2132 | LASSO / MULTI-SELECT |
| `fn` | `placeSelBar` | 2136 | LASSO / MULTI-SELECT |

### `desk/snap` — 23

| | name | line | now in |
|---|---|---|---|
| `const` | `SNAP_ANG` | 1449 | SMART SNAP |
| `const` | `vsub` | 1450 | SMART SNAP |
| `const` | `vlen` | 1451 | SMART SNAP |
| `const` | `vrot` | 1452 | SMART SNAP |
| `fn` | `angAt` | 1453 | SMART SNAP |
| `fn` | `dirDiff` | 1454 | SMART SNAP |
| `fn` | `axisTurn` | 1455 | SMART SNAP |
| `fn` | `rotAll` | 1459 | SMART SNAP |
| `fn` | `centroid` | 1460 | SMART SNAP |
| `fn` | `resample` | 1461 | SMART SNAP |
| `fn` | `findCorners` | 1474 | SMART SNAP |
| `fn` | `straightRatio` | 1498 | SMART SNAP |
| `fn` | `snapMagnets` | 1503 | SMART SNAP |
| `fn` | `nearestMagnet` | 1516 | SMART SNAP |
| `fn` | `stickVertices` | 1517 | SMART SNAP |
| `fn` | `regularTriangle` | 1525 | SMART SNAP |
| `fn` | `regularQuad` | 1557 | SMART SNAP |
| `fn` | `makePoly` | 1598 | SMART SNAP |
| `fn` | `polyWorld` | 1605 | SMART SNAP |
| `fn` | `drawPoly` | 1606 | SMART SNAP |
| `fn` | `trySnap` | 1618 | SMART SNAP |
| `fn` | `renderBoard` | 1676 | SMART SNAP |
| `fn` | `drawStamp` | 1829 | SMART SNAP |

### `desk/text` — 39

| | name | line | now in |
|---|---|---|---|
| `var` | `MATH_TRIGGER` | 1851 | MATH IN TEXT |
| `var` | `MATH_WORDS` | 1852 | MATH IN TEXT |
| `var` | `MATH_OPS` | 1853 | MATH IN TEXT |
| `var` | `mc` | 1854 | MATH IN TEXT |
| `var` | `mFont` | 1855 | MATH IN TEXT |
| `fn` | `mText` | 1856 | MATH IN TEXT |
| `fn` | `mRow` | 1860 | MATH IN TEXT |
| `fn` | `mSup` | 1865 | MATH IN TEXT |
| `fn` | `mFrac` | 1870 | MATH IN TEXT |
| `fn` | `mSqrt` | 1880 | MATH IN TEXT |
| `fn` | `mParen` | 1891 | MATH IN TEXT |
| `fn` | `mTokens` | 1897 | MATH IN TEXT |
| `fn` | `mAst` | 1917 | MATH IN TEXT |
| `fn` | `mLay` | 1947 | MATH IN TEXT |
| `fn` | `mInner` | 1955 | MATH IN TEXT |
| `var` | `textBlockCache` | 1956 | MATH IN TEXT |
| `fn` | `textBlock` | 1957 | MATH IN TEXT |
| `fn` | `drawTextBlock` | 1973 | MATH IN TEXT |
| `const` | `textBox` | 2864 | TEXT TOOL |
| `const` | `symBar` | 2865 | TEXT TOOL |
| `const` | `measureCtx` | 2866 | TEXT TOOL |
| `let` | `textTargetWorld` | 2867 | TEXT TOOL |
| `const` | `textOpen` | 2868 | TEXT TOOL |
| `fn` | `textWidth` | 2869 | TEXT TOOL |
| `fn` | `layoutText` | 2873 | TEXT TOOL |
| `fn` | `keepTextVisible` | 2896 | TEXT TOOL |
| `let` | `textLiveTimer` | 2910 | TEXT TOOL |
| `fn` | `sendTextLive` | 2911 | TEXT TOOL |
| `fn` | `openText` | 2920 | TEXT TOOL |
| `fn` | `closeText` | 2939 | TEXT TOOL |
| `fn` | `calcEval` | 2946 | TEXT TOOL |
| `fn` | `calcFormat` | 3008 | TEXT TOOL |
| `fn` | `calcLine` | 3016 | TEXT TOOL |
| `fn` | `quickCalc` | 3025 | TEXT TOOL |
| `const` | `calcHint` | 3034 | TEXT TOOL |
| `fn` | `updateCalcHint` | 3036 | TEXT TOOL |
| `fn` | `commitText` | 3052 | TEXT TOOL |
| `fn` | `cancelText` | 3068 | TEXT TOOL |
| `fn` | `insertAtCaret` | 3077 | TEXT TOOL |

### `desk/grid` — 5

| | name | line | now in |
|---|---|---|---|
| `fn` | `gridGeom` | 1979 | COORDINATE GRID |
| `fn` | `drawGrid` | 1980 | COORDINATE GRID |
| `fn` | `gridAt` | 2005 | COORDINATE GRID |
| `fn` | `snapToGrid` | 2012 | COORDINATE GRID |
| `fn` | `drawGridPoint` | 2017 | COORDINATE GRID |

### `desk/widgets` — 12

| | name | line | now in |
|---|---|---|---|
| `let` | `boardWidgets` | 159 | STATE |
| `fn` | `makeWidgetInteractive` | 3182 | ON-BOARD WIDGETS |
| `fn` | `spawnFormulaOnBoard` | 3204 | ON-BOARD WIDGETS |
| `const` | `desmosReadyCbs` | 3214 | ON-BOARD WIDGETS |
| `fn` | `whenDesmosReady` | 3215 | ON-BOARD WIDGETS |
| `fn` | `flushDesmosReady` | 3216 | ON-BOARD WIDGETS |
| `fn` | `putInDesmos` | 3217 | ON-BOARD WIDGETS |
| `fn` | `spawnDesmosOnBoard` | 3231 | ON-BOARD WIDGETS |
| `const` | `TOPIC_NAMES` | 3241 | ON-BOARD WIDGETS |
| `fn` | `spawnCardsOnBoard` | 3242 | ON-BOARD WIDGETS |
| `fn` | `renderCardsWidget` | 3251 | ON-BOARD WIDGETS |
| `fn` | `renderBoardWidget` | 3338 | ON-BOARD WIDGETS |

### `desk/eraser` — 2

| | name | line | now in |
|---|---|---|---|
| `let` | `eraseHintAt` | 4242 | BOOT |
| `fn` | `eraseHint` | 4243 | BOOT |

### `desk/scribble` — 2

| | name | line | now in |
|---|---|---|---|
| `fn` | `scribbleTargets` | 4653 | BOOT |
| `fn` | `tryScribbleErase` | 4677 | BOOT |

### `desk/layouts/workspace` — 4

| | name | line | now in |
|---|---|---|---|
| `let` | `diagramScale` | 157 | STATE |
| `let` | `customDiagramImg` | 163 | STATE |
| `fn` | `getDiagramWorldRect` | 1277 | DIAGRAM SCALE + LINKED INK |
| `fn` | `applyDiagramScaleUI` | 1281 | DIAGRAM SCALE + LINKED INK |

### `mech/M5` — 7

| | name | line | now in |
|---|---|---|---|
| `fn` | `recordAnswer` | 1057 | QUESTION LOADING & SWITCHING |
| `let` | `replay` | 2810 | FEELINGS |
| `const` | `replayBar` | 2811 | FEELINGS |
| `fn` | `startReplay` | 2812 | FEELINGS |
| `let` | `replaySpeed` | 2822 | FEELINGS |
| `fn` | `replayTick` | 2823 | FEELINGS |
| `fn` | `stopReplay` | 2845 | FEELINGS |

### `features/room` — 129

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
| `let` | `dClock` | 466 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dMeta` | 467 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dKeyOf` | 468 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dPending` | 469 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `dNewer` | 470 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `applyRemoteWidgets` | 625 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `joinRoom` | 658 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `leaveRoom` | 843 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `applyRoomSnapshot` | 861 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `let` | `dbWriteTimer` | 885 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `broadcastBoard` | 886 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `writeRoomDb` | 905 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `fn` | `renderPeerCursors` | 922 | SUPABASE CLIENT & LIVE MULTIPLAYER |
| `const` | `myName` | 2650 | FEELINGS |
| `const` | `fxLayer` | 2651 | FEELINGS |
| `const` | `liveFx` | 2653 | FEELINGS |
| `const` | `fxScale` | 2654 | FEELINGS |
| `fn` | `placeFx` | 2655 | FEELINGS |
| `fn` | `anchorFx` | 2661 | FEELINGS |
| `fn` | `repositionFx` | 2665 | FEELINGS |
| `fn` | `floatEmoji` | 2667 | FEELINGS |
| `fn` | `sendReaction` | 2679 | FEELINGS |
| `const` | `picker` | 2685 | FEELINGS |
| `let` | `pickerAt` | 2686 | FEELINGS |
| `fn` | `openPicker` | 2687 | FEELINGS |
| `const` | `closePicker` | 2694 | FEELINGS |
| `let` | `lastPtr` | 2695 | FEELINGS |
| `let` | `lastBoardPtr` | 2698 | FEELINGS |
| `fn` | `clearHold` | 2714 | FEELINGS |
| `fn` | `armHold` | 2715 | FEELINGS |
| `fn` | `addLostPin` | 2730 | FEELINGS |
| `fn` | `drawPin` | 2736 | FEELINGS |
| `const` | `pinMenu` | 2751 | FEELINGS |
| `let` | `pinMenuFor` | 2752 | FEELINGS |
| `fn` | `openPinMenu` | 2753 | FEELINGS |
| `let` | `streak` | 2771 | FEELINGS |
| `const` | `confCanvas` | 2772 | FEELINGS |
| `let` | `confParts` | 2773 | FEELINGS |
| `fn` | `confetti` | 2774 | FEELINGS |
| `fn` | `confStep` | 2782 | FEELINGS |
| `fn` | `showBanner` | 2793 | FEELINGS |
| `fn` | `celebrate` | 2799 | FEELINGS |
| `const` | `roomBackdrop` | 3981 | ROOM MODAL |
| `const` | `PEOPLE_COLORS` | 4098 | BOOT |
| `const` | `people` | 4100 | BOOT |
| `fn` | `myColor` | 4101 | BOOT |
| `fn` | `applyMyColorVars` | 4102 | BOOT |
| `fn` | `takenColors` | 4107 | BOOT |
| `fn` | `hello` | 4108 | BOOT |
| `fn` | `seePerson` | 4109 | BOOT |
| `fn` | `renderPeople` | 4129 | BOOT |
| `const` | `SLEEP_MS` | 4185 | BOOT |
| `const` | `curEls` | 4186 | BOOT |
| `const` | `isAsleep` | 4187 | BOOT |
| `fn` | `renderPeerCursorsNew` | 4188 | BOOT |
| `let` | `lastCurAt` | 4229 | BOOT |
| `const` | `keepAwake` | 4230 | BOOT |
| `const` | `isMine` | 4241 | BOOT |
| `fn` | `recvTimer` | 4373 | BOOT |
| `let` | `following` | 4396 | BOOT |
| `const` | `followers` | 4397 | BOOT |
| `let` | `lastCamSend` | 4398 | BOOT |
| `fn` | `viewWire` | 4399 | BOOT |
| `fn` | `applyView` | 4400 | BOOT |
| `fn` | `sendCam` | 4408 | BOOT |
| `fn` | `onCameraMoved` | 4416 | BOOT |
| `fn` | `startFollow` | 4421 | BOOT |
| `fn` | `stopFollow` | 4429 | BOOT |
| `fn` | `goToPerson` | 4434 | BOOT |
| `fn` | `wireTiramisuRoom` | 4446 | BOOT |
| `fn` | `onPresenceSync` | 4454 | BOOT |
| `fn` | `onRoomJoined` | 4464 | BOOT |
| `fn` | `onRoomLeft` | 4465 | BOOT |
| `const` | `EMOJI_BANK` | 4504 | BOOT |
| `let` | `quickSlot` | 4505 | BOOT |
| `const` | `QUICK_MAX` | 4507 | BOOT |
| `fn` | `putQuick` | 4508 | BOOT |
| `fn` | `renderQuickEditor` | 4514 | BOOT |
| `fn` | `renderPickerQuick` | 4534 | BOOT |
| `fn` | `retrack` | 4540 | BOOT |
| `const` | `meBig` | 4565 | BOOT |
| `fn` | `paintMeBig` | 4566 | BOOT |
| `const` | `STK_MAX` | 4696 | TELEGRAM STICKERS |
| `fn` | `stickerFn` | 4697 | TELEGRAM STICKERS |
| `const` | `stkUrl` | 4701 | TELEGRAM STICKERS |
| `const` | `isSafari` | 4702 | TELEGRAM STICKERS |
| `let` | `lottieP` | 4703 | TELEGRAM STICKERS |
| `fn` | `loadLottie` | 4704 | TELEGRAM STICKERS |
| `const` | `lottieData` | 4709 | TELEGRAM STICKERS |
| `fn` | `getLottie` | 4710 | TELEGRAM STICKERS |
| `fn` | `stickerThumb` | 4712 | TELEGRAM STICKERS |
| `fn` | `stickerFull` | 4719 | TELEGRAM STICKERS |
| `fn` | `floatSticker` | 4730 | TELEGRAM STICKERS |
| `fn` | `sendSticker` | 4739 | TELEGRAM STICKERS |
| `fn` | `renderPickerStickers` | 4744 | TELEGRAM STICKERS |
| `let` | `stkPack` | 4752 | TELEGRAM STICKERS |
| `const` | `stkStatus` | 4753 | TELEGRAM STICKERS |
| `const` | `hasStk` | 4754 | TELEGRAM STICKERS |
| `fn` | `renderStickerSettings` | 4755 | TELEGRAM STICKERS |
| `fn` | `loadPack` | 4782 | TELEGRAM STICKERS |

### `features/desmos` — 24

| | name | line | now in |
|---|---|---|---|
| `let` | `desmosPhotos` | 160 | STATE |
| `let` | `desmosCalc` | 161 | STATE |
| `let` | `savedDesmosState` | 162 | STATE |
| `let` | `soloMode` | 176 | STATE |
| `let` | `soloRevealed` | 177 | STATE |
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
| `fn` | `formatDesmosLatex` | 3103 | DESMOS COMPOSITE SNAPSHOT |
| `fn` | `buildDesmosComposite` | 3133 | DESMOS COMPOSITE SNAPSHOT |
| `fn` | `snapshotDesmosComposite` | 3175 | DESMOS COMPOSITE SNAPSHOT |
| `fn` | `renderPhotos` | 3743 | PHOTOS + SOLO MODE |
| `fn` | `handlePastedFile` | 3772 | PHOTOS + SOLO MODE |

### `features/export` — 1

| | name | line | now in |
|---|---|---|---|
| `fn` | `wrapText` | 3848 | EXPORT PNG |

### `ui/shell` — 42

| | name | line | now in |
|---|---|---|---|
| `let` | `zenOn` | 178 | STATE |
| `fn` | `keyName` | 2181 | SHORTCUT SHEET |
| `const` | `SV` | 2182 | SHORTCUT SHEET |
| `const` | `GI` | 2183 | SHORTCUT SHEET |
| `const` | `GESTURE_PIC` | 2194 | SHORTCUT SHEET |
| `let` | `keysHelpHeldAt` | 2202 | SHORTCUT SHEET |
| `fn` | `keysHelpDown` | 2203 | SHORTCUT SHEET |
| `fn` | `keysHelpUp` | 2208 | SHORTCUT SHEET |
| `fn` | `openKeysHelp` | 2213 | SHORTCUT SHEET |
| `fn` | `paintKeyHints` | 2253 | SHORTCUT SHEET |
| `const` | `TIPS` | 2260 | FIRST-USE TIPS |
| `const` | `TIP_KEY` | 2280 | FIRST-USE TIPS |
| `let` | `tipSeen` | 2281 | FIRST-USE TIPS |
| `let` | `tipTimer` | 2282 | FIRST-USE TIPS |
| `const` | `saveTips` | 2283 | FIRST-USE TIPS |
| `fn` | `hideTip` | 2284 | FIRST-USE TIPS |
| `fn` | `maybeTip` | 2285 | FIRST-USE TIPS |
| `const` | `touchUI` | 2315 | FIRST-USE TIPS |
| `fn` | `capturePtr` | 2316 | FIRST-USE TIPS |
| `fn` | `onBoardDown` | 2317 | FIRST-USE TIPS |
| `fn` | `scheduleSnap` | 2391 | FIRST-USE TIPS |
| `fn` | `onBoardMove` | 2411 | FIRST-USE TIPS |
| `fn` | `onBoardUp` | 2475 | FIRST-USE TIPS |
| `fn` | `onBoardDblClick` | 2511 | FIRST-USE TIPS |
| `const` | `sideDrawer` | 3486 | DRAWER |
| `const` | `views` | 3487 | DRAWER |
| `const` | `subBtns` | 3488 | DRAWER |
| `let` | `activeDrawerTab` | 3489 | DRAWER |
| `fn` | `openDrawerTab` | 3491 | DRAWER |
| `fn` | `closeDrawer` | 3499 | DRAWER |
| `let` | `filterTopic` | 3510 | DRAWER |
| `fn` | `statusOk` | 3512 | DRAWER |
| `fn` | `inCollection` | 3519 | DRAWER |
| `fn` | `collectionIdx` | 3524 | DRAWER |
| `fn` | `updateNavText` | 3525 | DRAWER |
| `fn` | `stepCollection` | 3531 | DRAWER |
| `fn` | `toggleZen` | 3855 | ZEN MODE |
| `fn` | `placeMenu` | 4141 | BOOT |
| `const` | `moreMenu` | 4149 | BOOT |
| `fn` | `closeMenus` | 4152 | BOOT |
| `fn` | `openPersonMenu` | 4161 | BOOT |
| `fn` | `confirmBox` | 4264 | BOOT |

### `ui/picker` — 8

| | name | line | now in |
|---|---|---|---|
| `const` | `pickerBd` | 4289 | BOOT |
| `const` | `TOPICS` | 4290 | BOOT |
| `const` | `numOf` | 4291 | BOOT |
| `fn` | `segButtons` | 4292 | BOOT |
| `fn` | `renderPicker` | 4296 | BOOT |
| `fn` | `afterFilter` | 4317 | BOOT |
| `fn` | `openQPicker` | 4318 | BOOT |
| `fn` | `closeQPicker` | 4319 | BOOT |

### `ui/palette` — 2

| | name | line | now in |
|---|---|---|---|
| `fn` | `renderColorPaletteNew` | 4251 | BOOT |
| `fn` | `updateTray` | 4280 | BOOT |

### `ui/timer` — 9

| | name | line | now in |
|---|---|---|---|
| `let` | `timer` | 4334 | BOOT |
| `let` | `tpMinutes` | 4335 | BOOT |
| `const` | `fmt` | 4336 | BOOT |
| `fn` | `timerLeft` | 4337 | BOOT |
| `fn` | `paintTimer` | 4338 | BOOT |
| `fn` | `beep` | 4351 | BOOT |
| `fn` | `runTimerLoop` | 4360 | BOOT |
| `fn` | `setTimer` | 4368 | BOOT |
| `const` | `timerWire` | 4372 | BOOT |

### `ui/cursors` — 4

| | name | line | now in |
|---|---|---|---|
| `const` | `CURSOR_STYLES` | 4600 | BOOT |
| `fn` | `cursorSvg` | 4601 | BOOT |
| `fn` | `myCursorStyle` | 4642 | BOOT |
| `fn` | `renderCursorPicker` | 4643 | BOOT |

### `ui/settings` — 10

| | name | line | now in |
|---|---|---|---|
| `const` | `settingsBackdrop` | 3913 | SETTINGS MODAL |
| `let` | `listeningKeybind` | 3914 | SETTINGS MODAL |
| `const` | `KEY_LABELS` | 3916 | SETTINGS MODAL |
| `fn` | `populateSettingsUI` | 3917 | SETTINGS MODAL |
| `const` | `TAB_TITLES` | 4469 | BOOT |
| `fn` | `showSettingsTab` | 4470 | BOOT |
| `fn` | `openSettings` | 4476 | BOOT |
| `fn` | `renderMyColorSwatches` | 4478 | BOOT |
| `fn` | `renderExtraInks` | 4492 | BOOT |
| `fn` | `populateTiramisuSettings` | 4541 | BOOT |

### `ui/feel` — 14

| | name | line | now in |
|---|---|---|---|
| `let` | `shakeUntil` | 4563 | BOOT |
| `const` | `shakeTrail` | 4564 | BOOT |
| `const` | `calmMotion` | 4805 | FEEL |
| `fn` | `playAnim` | 4806 | FEEL |
| `let` | `lastAnswerLook` | 4814 | FEEL |
| `fn` | `animateAnswer` | 4815 | FEEL |
| `let` | `inkSeen` | 4826 | FEEL |
| `fn` | `sampleObject` | 4827 | FEEL |
| `fn` | `crumble` | 4847 | FEEL |
| `fn` | `watchInk` | 4863 | FEEL |
| `let` | `lastCardQ` | 4874 | FEEL |
| `fn` | `animateCard` | 4875 | FEEL |
| `const` | `avSeen` | 4882 | FEEL |
| `fn` | `popNewAvatars` | 4883 | FEEL |

