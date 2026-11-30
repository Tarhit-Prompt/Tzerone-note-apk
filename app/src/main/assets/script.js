import { initializeApp } from "https://www.gstatic.com/firebasejs/12.17.0/firebase-app.js";
import {
  getAuth, signInAnonymously, onAuthStateChanged,
  setPersistence, browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/12.17.0/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, setDoc, onSnapshot, query, where, writeBatch
} from "https://www.gstatic.com/firebasejs/12.17.0/firebase-firestore.js";

(() => {
  'use strict';

  /* ============================================================
     Firebase — project: tzerone-note
     Firestore is used as the single source of truth for notes.
     Offline persistence (IndexedDB) is enabled, so notes can be
     created/edited/deleted while offline — Firestore queues those
     writes locally and syncs them automatically the moment the
     device is back online. No manual merge logic needed.
     ============================================================ */
  const firebaseConfig = {
    apiKey: "AIzaSyDeXocT1jmqVYAxO2IBEtfruakq0RiNQ8s",
    authDomain: "tzerone-note.firebaseapp.com",
    projectId: "tzerone-note",
    storageBucket: "tzerone-note.firebasestorage.app",
    messagingSenderId: "846245113181",
    appId: "1:846245113181:web:79ec2e016756a77bea4cb4",
    measurementId: "G-TVSB75JQ65"
  };

  const fbApp = initializeApp(firebaseConfig);
  const auth = getAuth(fbApp);
  setPersistence(auth, browserLocalPersistence).catch(() => {});

  let db;
  try{
    db = initializeFirestore(fbApp, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
    });
  }catch(e){
    db = initializeFirestore(fbApp, {});
  }
  const notesCol = collection(db, 'notes');
  const noteRef = (id) => doc(notesCol, id);

  function createNoteDoc(note){
    return setDoc(noteRef(note.id), note).catch(err => console.error('Create failed', err));
  }
  function patchNoteDoc(id, patch){
    return setDoc(noteRef(id), patch, { merge: true }).catch(err => console.error('Update failed', err));
  }
  async function batchPatch(ids, patch){
    if(!ids.length) return;
    const batch = writeBatch(db);
    ids.forEach(id => batch.set(noteRef(id), patch, { merge: true }));
    try{ await batch.commit(); }catch(err){ console.error('Batch update failed', err); }
  }
  async function batchDelete(ids){
    if(!ids.length) return;
    const batch = writeBatch(db);
    ids.forEach(id => batch.delete(noteRef(id)));
    try{ await batch.commit(); }catch(err){ console.error('Batch delete failed', err); }
  }

  /* ============================================================
     State (T-Zeron Notes)
     ============================================================ */
  const SORT_KEY = 'trove-sort-v1';

  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'n' + Date.now() + Math.random().toString(16).slice(2));

  let notes = [];                    // populated live from Firestore (onSnapshot)
  let notesReady = false;            // becomes true after first snapshot resolves
  let currentUid = null;
  let unsubscribeNotes = null;
  let view = 'home';                 // home | pinned | archive | trash
  let sortMode = localStorage.getItem(SORT_KEY) || 'newest'; // newest | oldest
  if(sortMode !== 'newest' && sortMode !== 'oldest') sortMode = 'newest'; // migrate legacy 'title' value
  let searchQuery = '';
  let editingId = null;              // id of note open in editor, or null for a fresh note
  let editorIsNew = false;
  let isEditing = false;             // false = read-only preview mode, true = fields are editable
  let originalTitle = '';            // snapshot of title/body at open time, used to detect whether
  let originalBody = '';             // an active edit session actually changed anything before saving
  let suppressCardAnim = false;      // true only while a swipe-completed view switch is rendering,
                                      // so cards don't replay their fade-in and cause a flicker
  let resetSwipeVisual = () => {};   // filled in by initSwipeNav(); forces the swipe transform/peek
                                      // pane back to a clean resting state on ANY view change, so a
                                      // stale mid-swipe transform can never be left behind off-screen

  // Long-press multi-selection state — only ever entered while view is
  // 'home' or 'pinned' (enforced in enterSelectionMode / switchView).
  const LONG_PRESS_MS = 480;
  let selectionMode = false;
  let selectedIds = new Set();

  // Back-button navigation — armed after a first back-press at the Home
  // root, until the confirmation window elapses or a second press lands.
  let backExitArmed = false;
  let backExitTimer = null;

  /* ============================================================
     DOM refs
     ============================================================ */
  const $ = (id) => document.getElementById(id);

  const screenList = $('screen-list');
  const screenEditor = $('screen-editor');
  const topbar = $('topbar');
  const folderBanner = $('folderBanner');
  const folderTitle = $('folderTitle');
  const emptyTrashBtn = $('emptyTrashBtn');
  const listViewport = $('listViewport');
  const listBody = $('listBody');
  const recentSection = $('recentSection');
  const recentCarousel = $('recentCarousel');
  const normalSectionTitle = $('normalSectionTitle');
  const notesGrid = $('notesGrid');
  const emptyState = $('emptyState');
  const emptyStateText = $('emptyStateText');
  const listBodyPeek = $('listBodyPeek');
  const recentSectionPeek = $('recentSectionPeek');
  const recentCarouselPeek = $('recentCarouselPeek');
  const normalSectionTitlePeek = $('normalSectionTitlePeek');
  const notesGridPeek = $('notesGridPeek');
  const emptyStatePeek = $('emptyStatePeek');
  const emptyStateTextPeek = $('emptyStateTextPeek');
  const searchInput = $('searchInput');
  const searchClear = $('searchClear');
  const sortBtn = $('sortBtn');
  const fab = $('fab');
  const bottomnav = $('bottomnav');
  const navHome = $('navHome');
  const navPin = $('navPin');
  const logoBtn = $('logoBtn');
  const drawer = $('drawer');
  const drawerOverlay = $('drawerOverlay');
  const folderBackBtn = $('folderBackBtn');
  const ptrIndicator = $('ptrIndicator');

  const selectionBar = $('selectionBar');
  const selectionCount = $('selectionCount');
  const selectionCloseBtn = $('selectionCloseBtn');
  const selectionPinBtn = $('selectionPinBtn');
  const selectionDeleteBtn = $('selectionDeleteBtn');
  const selectionArchiveBtn = $('selectionArchiveBtn');

  const titleInput = $('titleInput');
  const editorLabelBadge = $('editorLabelBadge');
  const bodyInput = $('bodyInput');
  const editorBackBtn = $('editorBackBtn');
  const editorSearchBtn = $('editorSearchBtn');
  const editorPinBtn = $('editorPinBtn');
  const editorWordCount = $('editorWordCount');
  const editorCharCount = $('editorCharCount');
  const editorFab = $('editorFab');
  const editorEditBtn = $('editorEditBtn');
  const editorCopyFabBtn = $('editorCopyFabBtn');
  const editorOptionsWrap = $('editorOptionsWrap');
  const editorOptionsBtn = $('editorOptionsBtn');
  const editorMenu = $('editorMenu');
  const editorLabelBtn = $('editorLabelBtn');
  const editorDownloadBtn = $('editorDownloadBtn');
  const editorArchiveBtn = $('editorArchiveBtn');
  const editorArchiveLabel = $('editorArchiveLabel');
  const editorDeleteBtn = $('editorDeleteBtn');
  const editorDeleteLabel = $('editorDeleteLabel');

  const toastEl = $('toast');
  const syncPill = $('syncPill');
  const syncPillText = $('syncPillText');
  const dialogOverlay = $('dialogOverlay');
  const dialogText = $('dialogText');
  const dialogCancel = $('dialogCancel');
  const dialogConfirm = $('dialogConfirm');

  const searchModalOverlay = $('searchModalOverlay');
  const searchModalCloseBtn = $('searchModalCloseBtn');
  const searchModalInput = $('searchModalInput');
  const replaceModalInput = $('replaceModalInput');
  const searchSuggestWrap = $('searchSuggestWrap');
  const searchSuggestGrid = $('searchSuggestGrid');
  const searchGoBtn = $('searchGoBtn');
  const replaceBtn = $('replaceBtn');
  const replaceAllBtn = $('replaceAllBtn');
  const optCaseSensitive = $('optCaseSensitive');
  const optRegex = $('optRegex');
  const optWrapAround = $('optWrapAround');
  const bodyHighlightOverlay = $('bodyHighlightOverlay');

  const labelModalOverlay = $('labelModalOverlay');
  const labelModalCloseBtn = $('labelModalCloseBtn');
  const labelOptions = $('labelOptions');
  const labelCustomPanel = $('labelCustomPanel');
  const labelCustomText = $('labelCustomText');
  const labelCustomColor = $('labelCustomColor');
  const labelCustomPreview = $('labelCustomPreview');
  const labelCustomCancelBtn = $('labelCustomCancelBtn');
  const labelCustomApplyBtn = $('labelCustomApplyBtn');
  const labelCustomColorBtn = $('labelCustomColorBtn');
  const labelCustomColorFill = $('labelCustomColorFill');
  let labelTargetId = null;

  const colorPickerOverlay = $('colorPickerOverlay');
  const colorPickerSV = $('colorPickerSV');
  const colorPickerSVCursor = $('colorPickerSVCursor');
  const colorPickerHue = $('colorPickerHue');
  const colorPickerHueThumb = $('colorPickerHueThumb');
  const colorPickerPreviewSwatch = $('colorPickerPreviewSwatch');
  const colorPickerHexInput = $('colorPickerHexInput');
  const colorPickerPresets = $('colorPickerPresets');
  const colorPickerCancelBtn = $('colorPickerCancelBtn');
  const colorPickerSetBtn = $('colorPickerSetBtn');

  const downloadModalOverlay = $('downloadModalOverlay');
  const downloadModalCloseBtn = $('downloadModalCloseBtn');
  const downloadFormatPdfBtn = $('downloadFormatPdfBtn');
  const downloadFormatTxtBtn = $('downloadFormatTxtBtn');
  const downloadThemeSection = $('downloadThemeSection');
  const downloadThemeLightBtn = $('downloadThemeLightBtn');
  const downloadThemeDarkBtn = $('downloadThemeDarkBtn');
  const downloadCancelBtn = $('downloadCancelBtn');
  const downloadConfirmBtn = $('downloadConfirmBtn');
  let downloadTargetId = null;
  let downloadFormat = 'pdf';
  let downloadTheme = 'dark';

  /* ============================================================
     Helpers
     ============================================================ */
  const BRAND_MARK_PATH_D = 'M629.5 257C631.68 267.88 627.31 283.58 631 293.5C635.8 295.9 641.15 296.15 646.31 297.19C654.63 298.85 662.97 300.52 671.31 302.19C697.57 307.44 723.72 313.68 750.02 318.5C750.02 306.33 750.02 294.17 750.02 282C757.68 282.44 765.21 285.32 772.69 286.81C785.71 289.42 798.79 291.73 811.69 294.81C816.53 295.97 831.12 297.33 833.47 302.03C835.18 305.45 834 321.72 834 326.5C834 346.17 834 365.83 834 385.5C831.45 385.5 829.08 384.55 826.47 384.03C818.75 382.49 811.03 380.67 803.31 379.19C789.95 376.61 776.63 373.85 763.31 371.19C710.38 360.6 657.63 349.4 604.69 338.81C591.69 336.21 578.72 333.42 565.69 330.81C562.04 330.08 558.37 329.52 554.69 328.81C552.33 328.36 549.96 327 547.5 327C541.47 327 531.54 330.57 525.31 331.81C510.63 334.75 495.98 337.99 481.31 340.81C431 350.5 380.93 361.14 330.69 371.19C314.68 374.39 298.72 377.98 282.69 381.19C277.14 382.3 264.94 386.17 260.01 385.5C260.01 357 260.01 328.5 260.01 300C264.85 298.14 270.23 297.83 275.31 296.81C278.45 296.18 281.55 294.82 284.69 294.19C294.23 292.28 303.78 290.72 313.31 288.81C320.99 287.28 328.61 285.35 336.31 283.81C339.09 283.26 341.21 282.12 344 282.5C344 294.17 344 305.83 344 317.5C353.33 319.37 363.62 315 372.69 313.19C393.69 308.99 414.9 305.15 435.69 300.19C442.31 298.61 449.05 297.46 455.69 296.19C458.42 295.66 461.36 296.31 463.47 293.97C465.85 291.33 465 286.72 465 283.5C465 274.95 463.84 265.32 465.5 257C485.13 253.07 504.66 248.74 524.31 244.81C531.07 243.46 537.64 242.04 544.47 240.97C545.53 240.8 546.43 240.06 547.5 240.06C550.66 240.06 554.38 241.45 557.53 241.97C568.69 243.8 579.61 246.6 590.69 248.81C598.71 250.42 606.69 252.21 614.69 253.81C619.65 254.81 624.71 255.22 629.5 257ZM530.99 363.5C530.99 387.33 530.99 411.17 530.99 435C498.66 441.83 466.33 448.67 434 455.5C431.49 460.76 433 477.77 433 484.5C433 507.17 433 529.83 433 552.5C433 612.83 433 673.17 433 733.5C433 752.83 433 772.17 433 791.5C433 800.99 434.35 811.76 432.5 821C424.25 817.77 416.39 812.29 408.97 807.53C399.54 801.48 389.39 796.57 379.97 790.53C373.77 786.56 364.22 783.83 360.16 777.34C357.44 773 359 759.95 359 754.5C359 734.83 359 715.17 359 695.5C359 645.17 359 594.83 359 544.5C359 528.5 359 512.5 359 496.5C359 488.26 360.1 479.02 358.5 471C352.75 468.86 338.01 473.66 331.47 474.97C316.2 478.02 300.97 481.13 285.69 484.19C277.47 485.83 268.98 489 260.5 489C259.39 483.43 260 477.23 260 471.5C260 460.83 260 450.17 260 439.5C260 433.52 258.46 424.82 261 419.5C264.93 416.44 278.99 415.06 284.47 413.97C301.1 410.64 317.64 407.02 334.31 403.81C348.99 400.99 363.6 397.64 378.31 394.81C381.45 394.21 384.55 392.79 387.69 392.19C416.94 386.55 446.06 380.45 475.31 374.81C489.73 372.04 503.96 368.34 518.47 365.97C522.71 365.28 526.79 363.5 530.99 363.5ZM834.5 419C835.57 424.35 835.87 449 834.81 454.31C833.5 460.88 824.42 472.1 820.53 478.03C810.5 493.35 800.56 508.72 790.53 524.03C756.58 575.85 722.93 627.77 689.47 679.97C679.19 696 668.75 711.93 658.47 727.97C654.67 733.89 645.34 745.27 644 751.5C648.77 751.5 654.54 746.74 658.66 744.16C668.78 737.81 679.54 732.5 689.66 726.16C706.16 715.81 723.64 707.04 740.03 696.53C748.57 691.05 757.75 687.9 763.47 678.97C771.03 667.18 768 645.2 768 631.5C768 628.02 767.5 624.1 768.19 620.69C770.28 610.2 782.43 595.19 788.47 585.97C798.25 571.04 807.69 555.89 817.47 540.97C822.69 532.99 827.74 523.76 834.5 517C835.92 524.1 835 532.2 835 539.5C835 553.83 835 568.17 835 582.5C835 599.83 835 617.17 835 634.5C835 652.15 835.36 668.2 831.81 685.31C829.43 696.78 822.76 709.15 816.47 718.97C797.93 747.89 765.81 759.72 738.03 777.53C712.05 794.19 684.5 808.44 658.34 824.84C649.03 830.68 638.97 835.32 629.66 841.16C617.7 848.65 604.92 854.91 593.03 862.53C584.87 867.76 573.33 875.54 564.5 879C562.47 868.84 564 856.92 564 846.5C564 825.17 564 803.83 564 782.5C564 776.73 564.86 770.22 563.97 764.53C562.42 754.66 562.57 744.16 566.19 734.69C568.96 727.41 576.79 717.37 581.47 710.97C583.75 707.85 585.41 704.27 587.53 701.03C594.78 689.97 602.33 679.1 609.47 667.97C628.33 638.54 647.61 609.39 666.47 579.97C674.81 566.96 683.14 553.96 691.47 540.97C694.59 536.09 697.17 530.74 700.53 526.03C707.66 516.05 713.4 505.01 720.53 495.03C726.31 486.94 732.55 478.4 737 469.5C701.67 462.5 666.33 455.5 631 448.5C631 469.17 631 489.83 631 510.5C624.52 511.38 614.95 507.51 608.31 506.19C598.62 504.25 588.99 502.12 579.31 500.19C574.09 499.14 568.51 498.86 563.5 497C561.47 486.84 563 474.92 563 464.5C563 443.17 563 421.83 563 400.5C563 392.17 563 383.83 563 375.5C563 371.53 562.32 367.03 564 363.5C654.17 382 744.33 400.5 834.5 419ZM326 508.5C328.22 513.16 327 520.27 327 525.5C327 538.5 327 551.5 327 564.5C327 609.83 327 655.17 327 700.5C327 714.5 327 728.5 327 742.5C327 747.36 328.53 755.1 325.5 759C318.76 754.77 311.46 751.16 305.03 746.47C301.79 744.1 299.2 740.89 295.97 738.53C292.81 736.23 289.49 733.64 287 730.5C277.86 719 270.52 707.81 265.81 693.69C265.01 691.28 263.7 688.79 263.19 686.31C261.89 680.07 261.01 673.73 260.03 667.47C258.56 658.06 260.86 647.99 260 638.5C259.87 637.02 259.26 635.9 259.03 634.47C258.49 630.99 259 627.02 259 623.5C259 614.83 259 606.17 259 597.5C259 587.5 259 577.5 259 567.5C259 563.01 258.34 557.96 259.03 553.53C259.26 552.1 259.87 550.98 260 549.5C260.85 540.13 258.66 530.2 260.5 521C282.33 516.83 304.17 512.67 326 508.5ZM465.5 763C474.36 766.47 483.05 772.35 491.03 777.47C498.83 782.46 507.25 786.48 515.03 791.47C518.91 793.95 528.44 797.97 530.47 802.03C532.45 806 531 818.58 531 823.5C531 835.5 531 847.5 531 859.5C531 865.86 531.74 872.82 530.5 879C526.25 877.34 522.22 874.59 518.34 872.16C507.83 865.57 496.85 859.74 486.34 853.16C482.11 850.5 467.49 843.88 465.53 839.97C463.55 836 465 823.42 465 818.5C465 806.5 465 794.5 465 782.5C465 776.14 464.26 769.18 465.5 763Z';
  const ICON_RESTORE = '<svg viewBox="0 0 24 24" fill="none"><path d="M4 4V9H9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 15A8 8 0 1 0 6 7.3L4 9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_DELETE = '<svg viewBox="0 0 24 24" fill="none"><path d="M4 7H20" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M9 7V4.5C9 3.67157 9.67157 3 10.5 3H13.5C14.3284 3 15 3.67157 15 4.5V7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M6 7L6.8 19.2C6.86 20.19 7.68 21 8.68 21H15.32C16.32 21 17.14 20.19 17.2 19.2L18 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  /* ============================================================
     Momentary press / ripple feedback
     Delegated so it also covers note cards rendered later by
     renderGrid(). Adds .is-pressed only for the duration of the
     touch/click and always removes it on release, cancel, or the
     pointer sliding away — so no button (sort, pin, delete,
     archive, nav, menu items) is ever left with a stuck highlight.
     Permanent state toggles (.is-active on nav/drawer/pin, .is-open
     on menus) are untouched by this and keep working as before.
     ============================================================ */
  const PRESSABLE_SELECTOR = '.iconbtn, .navbtn, .fab, .note-card, .drawer__item, ' +
    '.editor-menu__item, .editor-fab__btn, .note-card__row-actions button, .text-btn, .logo, ' +
    '.download-format-btn, .download-theme-btn';
  let pressedEl = null;
  function clearPress(){
    if(pressedEl){ pressedEl.classList.remove('is-pressed'); pressedEl = null; }
  }
  document.addEventListener('pointerdown', (e) => {
    const target = e.target.closest(PRESSABLE_SELECTOR);
    if(!target) return;
    clearPress();
    pressedEl = target;
    target.classList.add('is-pressed');
  }, { passive: true });
  ['pointerup', 'pointercancel', 'pointerleave', 'pointerout'].forEach(evt => {
    document.addEventListener(evt, clearPress, { passive: true });
  });
  // Belt-and-suspenders: some mobile browsers leave a stray focus ring on a
  // tapped button after release. Clearing focus right after the click
  // (mouse/touch only, not keyboard) keeps that ring from lingering while
  // leaving keyboard focus-visible navigation untouched.
  document.addEventListener('click', (e) => {
    const target = e.target.closest(PRESSABLE_SELECTOR);
    if(target && e.detail !== 0) target.blur();
  });

  // Guards a click handler against rapid repeated taps (e.g. double-tapping
  // a nav button or the FAB) so two invocations can't collide mid-transition.
  function debounceClick(fn, wait){
    let locked = false;
    return function(...args){
      if(locked) return;
      locked = true;
      fn.apply(this, args);
      setTimeout(() => { locked = false; }, wait || 350);
    };
  }

  function findNote(id){ return notes.find(n => n.id === id); }

  function activeNotes(){
    // never-trashed, never-archived
    return notes.filter(n => !n.trashed && !n.archived);
  }

  function visibleNotes(forView){
    const v = forView || view;
    let list;
    if(v === 'home')      list = activeNotes().filter(n => !n.pinned);
    else if(v === 'pinned') list = activeNotes().filter(n => n.pinned);
    else if(v === 'archive') list = notes.filter(n => n.archived && !n.trashed);
    else if(v === 'trash')   list = notes.filter(n => n.trashed);

    if(searchQuery){
      const q = searchQuery.toLowerCase();
      list = list.filter(n => (n.title + ' ' + n.body).toLowerCase().includes(q));
    }

    list = list.slice();
    // Sort strictly by createdAt (never updatedAt) so editing or viewing a
    // note never reorders it — only creating a brand-new note changes
    // position (it lands at the top in Newest First, per spec).
    if(sortMode === 'newest') list.sort((a,b) => b.createdAt - a.createdAt);
    else if(sortMode === 'oldest') list.sort((a,b) => a.createdAt - b.createdAt);

    return list;
  }

  // Notes edited within the last 24h, most-recently-edited first, capped at
  // exactly 2 (fixed 2-box grid — no carousel, no 4-box layout). Only applies
  // to Home / Pinned (never Archive / Trash). A note only ever lands here
  // after an explicit edit (updatedAt is only set by actual edit/patch calls,
  // never by merely opening/viewing a note), and drops out on its own once
  // the 24h window elapses. Used to power the "Recently Edited" section — a
  // duplicated reference on top of the note's normal position in the list
  // below, never a move of the original card.
  const RECENT_EDIT_MS = 24 * 60 * 60 * 1000;
  function recentlyEditedNotes(forView){
    const v = forView || view;
    if(v !== 'home' && v !== 'pinned') return [];
    const now = Date.now();
    let list = activeNotes().filter(n => (v === 'home' ? !n.pinned : n.pinned));
    if(searchQuery){
      const q = searchQuery.toLowerCase();
      list = list.filter(n => (n.title + ' ' + n.body).toLowerCase().includes(q));
    }
    list = list.filter(n => typeof n.updatedAt === 'number' && (now - n.updatedAt) < RECENT_EDIT_MS);
    list.sort((a,b) => b.updatedAt - a.updatedAt);
    return list.slice(0, 2);
  }

  function copyToClipboard(text){
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    } else {
      fallbackCopy(text);
    }
  }
  function fallbackCopy(text){
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try{ document.execCommand('copy'); }catch(e){}
    document.body.removeChild(ta);
  }

  let toastTimer = null;
  function showToast(message, actionLabel, actionFn){
    clearTimeout(toastTimer);
    toastEl.innerHTML = '';
    const span = document.createElement('span');
    span.textContent = message;
    toastEl.appendChild(span);
    if(actionLabel && actionFn){
      const btn = document.createElement('button');
      btn.textContent = actionLabel;
      btn.addEventListener('click', () => { actionFn(); hideToast(); });
      toastEl.appendChild(btn);
    }
    toastEl.classList.add('is-visible');
    toastTimer = setTimeout(hideToast, 4200);
  }
  function hideToast(){ toastEl.classList.remove('is-visible'); }

  function confirmDialog(message, confirmLabel){
    return new Promise((resolve) => {
      dialogText.textContent = message;
      dialogConfirm.textContent = confirmLabel || 'Delete';
      dialogOverlay.hidden = false;
      requestAnimationFrame(() => dialogOverlay.classList.add('is-open'));
      const cleanup = (result) => {
        dialogOverlay.classList.remove('is-open');
        setTimeout(() => { dialogOverlay.hidden = true; }, 200);
        dialogConfirm.removeEventListener('click', onConfirm);
        dialogCancel.removeEventListener('click', onCancel);
        resolve(result);
      };
      const onConfirm = () => cleanup(true);
      const onCancel = () => cleanup(false);
      dialogConfirm.addEventListener('click', onConfirm);
      dialogCancel.addEventListener('click', onCancel);
    });
  }

  /* ============================================================
     Labels
     ============================================================ */
  const LABEL_PRESETS = {
    high: { type:'high', text:'High', color:'#FFFFFF', background:'rgba(229,72,77,0.18)', border:'#E5484D' },
    medium: { type:'medium', text:'Medium', color:'#FFFFFF', background:'rgba(74,99,231,0.18)', border:'#5F76FF' },
    low: { type:'low', text:'Low', color:'#FFFFFF', background:'rgba(61,214,140,0.16)', border:'#3DD68C' }
  };

  function normalizeLabel(label){
    if(!label || typeof label !== 'object' || !label.text) return null;
    return { type:label.type || 'custom', text:String(label.text).slice(0,32), color:label.color || '#FFFFFF', background:label.background || 'rgba(139,92,246,0.18)', border:label.border || label.color || '#8B5CF6' };
  }
  function hexToRgba(hex, alpha){
    const clean=String(hex||'').replace('#','');
    if(!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(139,92,246,${alpha})`;
    return `rgba(${parseInt(clean.slice(0,2),16)},${parseInt(clean.slice(2,4),16)},${parseInt(clean.slice(4,6),16)},${alpha})`;
  }

  /* ============================================================
     Custom color picker — HSV colour math + drag interaction for the
     themed Select color popup that replaces the native <input type=color>.
     ============================================================ */
  function clamp01(n){ return Math.min(1, Math.max(0, n)); }
  function hexToHsv(hex){
    const clean=String(hex||'').replace('#','');
    const valid=/^[0-9a-fA-F]{6}$/.test(clean) ? clean : '8B5CF6';
    const r=parseInt(valid.slice(0,2),16)/255, g=parseInt(valid.slice(2,4),16)/255, b=parseInt(valid.slice(4,6),16)/255;
    const max=Math.max(r,g,b), min=Math.min(r,g,b), d=max-min;
    let h=0;
    if(d!==0){
      if(max===r) h=60*(((g-b)/d)%6);
      else if(max===g) h=60*((b-r)/d+2);
      else h=60*((r-g)/d+4);
    }
    if(h<0) h+=360;
    const s = max===0 ? 0 : d/max;
    const v = max;
    return {h,s,v};
  }
  function hsvToHex(h,s,v){
    h=((h%360)+360)%360; s=clamp01(s); v=clamp01(v);
    const c=v*s, x=c*(1-Math.abs((h/60)%2-1)), m=v-c;
    let r=0,g=0,b=0;
    if(h<60){r=c;g=x;b=0;} else if(h<120){r=x;g=c;b=0;} else if(h<180){r=0;g=c;b=x;}
    else if(h<240){r=0;g=x;b=c;} else if(h<300){r=x;g=0;b=c;} else {r=c;g=0;b=x;}
    const toHex=(n)=>Math.round((n+m)*255).toString(16).padStart(2,'0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
  }
  const PRESET_COLORS=['#E5484D','#F5A623','#F4C724','#3DD68C','#22D3EE','#5F76FF','#8B5CF6','#F472B6'];
  let pickerHSV={h:262,s:0.63,v:0.96};

  function updateColorSwatchFill(hex){
    labelCustomColorFill.style.background = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#8B5CF6';
  }
  function buildColorPresets(){
    colorPickerPresets.innerHTML='';
    PRESET_COLORS.forEach(hex=>{
      const btn=document.createElement('button');
      btn.type='button'; btn.className='color-picker__preset'; btn.style.background=hex;
      btn.dataset.hex=hex; btn.setAttribute('aria-label',`Color ${hex}`);
      btn.addEventListener('click',()=>{ pickerHSV=hexToHsv(hex); renderColorPicker(); });
      colorPickerPresets.appendChild(btn);
    });
  }
  function renderColorPicker(){
    const {h,s,v}=pickerHSV;
    const hex=hsvToHex(h,s,v);
    colorPickerSV.style.background=`hsl(${h.toFixed(1)},100%,50%)`;
    colorPickerSVCursor.style.left=`${s*100}%`;
    colorPickerSVCursor.style.top=`${(1-v)*100}%`;
    colorPickerHueThumb.style.left=`${(h/360)*100}%`;
    colorPickerPreviewSwatch.style.background=hex;
    colorPickerHexInput.value=hex.replace('#','');
    colorPickerPresets.querySelectorAll('.color-picker__preset').forEach(el=>{
      el.classList.toggle('is-active', el.dataset.hex.toLowerCase()===hex.toLowerCase());
    });
  }
  function openColorPicker(){
    const seed=/^#[0-9a-fA-F]{6}$/.test(labelCustomColor.value) ? labelCustomColor.value : '#8B5CF6';
    pickerHSV=hexToHsv(seed);
    renderColorPicker();
    colorPickerOverlay.hidden=false;
    requestAnimationFrame(()=>colorPickerOverlay.classList.add('is-open'));
  }
  function closeColorPicker(){
    colorPickerOverlay.classList.remove('is-open');
    setTimeout(()=>{colorPickerOverlay.hidden=true;},180);
  }
  function bindDragSurface(el,onMove){
    el.addEventListener('pointerdown',(e)=>{
      e.preventDefault(); el.setPointerCapture(e.pointerId);
      onMove(e);
      const move=(ev)=>onMove(ev);
      const up=()=>{
        el.removeEventListener('pointermove',move);
        el.removeEventListener('pointerup',up);
        el.removeEventListener('pointercancel',up);
      };
      el.addEventListener('pointermove',move);
      el.addEventListener('pointerup',up);
      el.addEventListener('pointercancel',up);
    });
  }
  function paintLabelBadge(el,label){
    const normalized=normalizeLabel(label);
    if(!el) return;
    if(!normalized){ el.hidden=true; el.textContent=''; return; }
    el.hidden=false; el.textContent=normalized.text;
    el.style.setProperty('--label-bg',normalized.background);
    el.style.setProperty('--label-border',normalized.border);
    el.style.setProperty('--label-color',normalized.color);
  }
  function getLabelForType(type){
    if(type==='none' || type==='custom') return null;
    return LABEL_PRESETS[type] ? {...LABEL_PRESETS[type]} : null;
  }
  function updateCustomLabelPreview(){
    const text=labelCustomText.value.trim() || 'Preview'; const color=labelCustomColor.value || '#8B5CF6';
    labelCustomPreview.textContent=text.slice(0,32);
    labelCustomPreview.style.setProperty('--label-bg',hexToRgba(color,.18));
    labelCustomPreview.style.setProperty('--label-border',color);
    labelCustomPreview.style.setProperty('--label-color','#FFFFFF');
  }
  // Used by the editor's Label / Archive menu actions so they work on a
  // brand-new, not-yet-saved note too: creates the note in Firestore right
  // away (same shape commitEditor() would use on close) and flips the
  // editor's local state to "existing" so the later close-time save patches
  // it instead of creating a duplicate. Returns the note (existing or newly
  // created), or null if there's nothing to save yet.
  function persistNewNoteIfNeeded(){
    if(!editorIsNew) return findNote(editingId) || null;
    const title = titleInput.value.trim();
    const body = bodyInput.value.trim();
    if(!title && !body){
      showToast('Add a title or note first');
      return null;
    }
    const ownerUid = currentUid || (auth.currentUser && auth.currentUser.uid);
    if(!ownerUid){
      showToast('Still connecting — try again in a moment');
      return null;
    }
    const note = {
      id: uid(), title, body,
      pinned: editorPinBtn.classList.contains('is-active'),
      archived: false, trashed: false,
      label: null,
      createdAt: Date.now(), updatedAt: Date.now(),
      uid: ownerUid
    };
    createNoteDoc(note);
    notes.push(note); // optimistic local insert so it's usable immediately, before the Firestore snapshot echoes back
    editingId = note.id;
    editorIsNew = false;
    originalTitle = title;
    originalBody = body;
    return note;
  }

  function openLabelModal(id){
    const note=findNote(id); if(!note) return; labelTargetId=id;
    labelCustomPanel.hidden=true;
    labelCustomText.value=note.label && note.label.type==='custom' ? note.label.text : '';
    labelCustomColor.value=note.label && /^#[0-9a-fA-F]{6}$/.test(note.label.border||'') ? note.label.border : '#8B5CF6';
    updateColorSwatchFill(labelCustomColor.value);
    updateCustomLabelPreview();
    const current=normalizeLabel(note.label);
    labelOptions.querySelectorAll('.label-option').forEach(btn=>{
      const type=btn.dataset.labelType; btn.classList.toggle('is-current', type==='none' ? !current : !!current && current.type===type);
    });
    labelModalOverlay.hidden=false; requestAnimationFrame(()=>labelModalOverlay.classList.add('is-open'));
  }
  function closeLabelModal(){
    labelModalOverlay.classList.remove('is-open');
    setTimeout(()=>{labelModalOverlay.hidden=true;},180); labelTargetId=null;
  }
  function applyLabel(label){
    if(!labelTargetId) return; const id=labelTargetId;
    const normalized=normalizeLabel(label);
    // Update the local note in place first so the label shows instantly in
    // both the editor header and the main list, rather than waiting on the
    // Firestore write + snapshot round-trip to repaint it.
    const n=findNote(id);
    if(n) n.label=normalized;
    patchNoteDoc(id,{label:normalized,updatedAt:Date.now()});
    closeLabelModal(); render(); showToast(normalized ? `Label set: ${normalized.text}` : 'Label removed');
  }
  function customLabelFromUI(){
    const text=labelCustomText.value.trim().slice(0,32);
    if(!text){showToast('Enter custom label text');labelCustomText.focus();return null;}
    const color=labelCustomColor.value || '#8B5CF6';
    return {type:'custom',text,color:'#FFFFFF',background:hexToRgba(color,.18),border:color};
  }

  /* ============================================================
     Download (PDF / Text export)
     ============================================================ */
  // jsPDF is loaded lazily (not via a blocking <script> tag) so a single
  // slow/blocked CDN can never break page load or silently leave the
  // Download feature dead. Several mirrors are tried in order and the
  // resulting load is cached/reused for the rest of the session.
  const JSPDF_CDN_URLS = [
    'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.2/jspdf.umd.min.js',
    'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js',
    'https://unpkg.com/jspdf@2.5.2/dist/jspdf.umd.min.js'
  ];
  let jsPDFLoadPromise = null;
  function loadScriptTag(url){
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[data-jspdf-src="${url}"]`);
      if(existing){ existing.addEventListener('load', () => resolve()); existing.addEventListener('error', () => reject(new Error('load failed'))); return; }
      const s = document.createElement('script');
      s.src = url; s.async = true; s.dataset.jspdfSrc = url;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('load failed: ' + url));
      document.head.appendChild(s);
    });
  }
  function ensureJsPDF(){
    if(window.jspdf && window.jspdf.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
    if(jsPDFLoadPromise) return jsPDFLoadPromise;
    jsPDFLoadPromise = (async () => {
      for(const url of JSPDF_CDN_URLS){
        try{
          await loadScriptTag(url);
          if(window.jspdf && window.jspdf.jsPDF) return window.jspdf.jsPDF;
        }catch(e){ /* try next mirror */ }
      }
      jsPDFLoadPromise = null; // allow a retry on the next attempt instead of caching a permanent failure
      throw new Error('All jsPDF sources failed to load');
    })();
    return jsPDFLoadPromise;
  }
  // Warm the cache in the background as soon as the app is idle, so the
  // library is usually already in memory by the time someone taps Download.
  // This never blocks anything and any failure here is silent — the
  // on-demand call inside downloadNoteAsPdf() will simply try again.
  if('requestIdleCallback' in window) requestIdleCallback(() => { ensureJsPDF().catch(() => {}); });
  else setTimeout(() => { ensureJsPDF().catch(() => {}); }, 2500);

  let logoLightDataUrl = null;
  let logoDarkDataUrl = null;

  function rasterizeBrandMark(color, size){
    return new Promise((resolve) => {
      try{
        const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1095 1095" width="${size}" height="${size}"><rect width="1095" height="1095" fill="none"/><path fill="${color}" d="${BRAND_MARK_PATH_D}"/></svg>`;
        const svgBlob = new Blob([svgMarkup], {type:'image/svg+xml'});
        const url = URL.createObjectURL(svgBlob);
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = size; canvas.height = size;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, size, size);
          URL.revokeObjectURL(url);
          resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
        img.src = url;
      }catch(e){ resolve(null); }
    });
  }
  async function getBrandMarkDataUrl(theme){
    if(theme === 'light'){
      if(!logoLightDataUrl) logoLightDataUrl = await rasterizeBrandMark('#14151b', 128);
      return logoLightDataUrl;
    }
    if(!logoDarkDataUrl) logoDarkDataUrl = await rasterizeBrandMark('#FFFFFF', 128);
    return logoDarkDataUrl;
  }

  function downloadBlob(filename, blob){
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function sanitizeFilename(name){
    return (name || 'Untitled').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'Untitled';
  }

  function buildTxtContent(note){
    const lines = [];
    lines.push(note.title && note.title.trim() ? note.title.trim() : 'Untitled');
    const label = normalizeLabel(note.label);
    if(label) lines.push(`[${label.text}]`);
    lines.push('');
    lines.push(note.body || '');
    lines.push('');
    lines.push('© T•Zerone Notes');
    return lines.join('\n');
  }
  function downloadNoteAsTxt(note){
    const content = buildTxtContent(note);
    const blob = new Blob([content], {type:'text/plain;charset=utf-8'});
    downloadBlob(`${sanitizeFilename(note.title)}.txt`, blob);
  }

  async function downloadNoteAsPdf(note, theme){
    let JsPDFCtor;
    try{
      JsPDFCtor = await ensureJsPDF();
    }catch(e){
      showToast('Could not load the PDF engine — check your connection and try again');
      return;
    }
    if(!JsPDFCtor){ showToast('Could not load the PDF engine — check your connection and try again'); return; }

    const isDark = theme === 'dark';
    const pageBg = isDark ? '#0d0e11' : '#FFFFFF';
    const headerBg = isDark ? '#08090b' : '#EFEFF3';
    const textColor = isDark ? '#ECECEF' : '#16171C';
    const mutedColor = isDark ? '#8b8c96' : '#6b6c76';
    const headerTextColor = isDark ? '#FFFFFF' : '#16171C';

    const doc = new JsPDFCtor({ unit:'pt', format:'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const margin = 48;
    const headerH = 76;
    const footerH = 40;
    const contentW = pageW - margin * 2;

    function paintPageChrome(){
      doc.setFillColor(pageBg);
      doc.rect(0, 0, pageW, pageH, 'F');
      doc.setFillColor(headerBg);
      doc.rect(0, 0, pageW, headerH, 'F');
      doc.setDrawColor(mutedColor);
      doc.setTextColor(mutedColor);
      doc.setFontSize(8.5);
      doc.text('© T•Zerone Notes', pageW / 2, pageH - footerH / 2 + 3, { align:'center' });
    }

    const logoUrl = await getBrandMarkDataUrl(theme);
    paintPageChrome();
    if(logoUrl){
      try{ doc.addImage(logoUrl, 'PNG', margin, 20, 34, 34); }catch(e){}
    }
    doc.setTextColor(headerTextColor);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text('T•Zerone Notes', margin + (logoUrl ? 44 : 0), 42);

    let y = headerH + 40;

    const label = normalizeLabel(note.label);
    if(label){
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      const labelText = label.text.toUpperCase();
      const padX = 8;
      const labelW = doc.getTextWidth(labelText) + padX * 2;
      const labelH = 18;
      const borderColor = /^#[0-9a-fA-F]{6}$/.test(label.border) ? label.border : '#8B5CF6';
      doc.setDrawColor(borderColor);
      doc.setFillColor(isDark ? '#1a1b21' : '#F5F5F8');
      doc.roundedRect(margin, y, labelW, labelH, 5, 5, 'FD');
      doc.setTextColor(borderColor);
      doc.text(labelText, margin + padX, y + 12.5);
      y += labelH + 16;
    }

    doc.setTextColor(textColor);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    const titleLines = doc.splitTextToSize(note.title && note.title.trim() ? note.title.trim() : 'Untitled', contentW);
    titleLines.forEach(line => {
      if(y > pageH - footerH - 24){ doc.addPage(); paintPageChrome(); y = headerH + 40; }
      doc.text(line, margin, y);
      y += 26;
    });
    y += 8;

    doc.setDrawColor(mutedColor);
    doc.line(margin, y, pageW - margin, y);
    y += 24;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11.5);
    doc.setTextColor(textColor);
    const bodyText = note.body && note.body.trim() ? note.body : '(This note is empty)';
    const bodyLines = doc.splitTextToSize(bodyText, contentW);
    const lineHeight = 17;
    bodyLines.forEach(line => {
      if(y > pageH - footerH - 10){ doc.addPage(); paintPageChrome(); y = headerH + 40; }
      doc.text(line, margin, y);
      y += lineHeight;
    });

    doc.save(`${sanitizeFilename(note.title)}.pdf`);
  }

  function setDownloadFormat(format){
    downloadFormat = format;
    downloadFormatPdfBtn.classList.toggle('is-current', format === 'pdf');
    downloadFormatTxtBtn.classList.toggle('is-current', format === 'txt');
    downloadThemeSection.hidden = format !== 'pdf';
  }
  function setDownloadTheme(theme){
    downloadTheme = theme;
    downloadThemeLightBtn.classList.toggle('is-current', theme === 'light');
    downloadThemeDarkBtn.classList.toggle('is-current', theme === 'dark');
  }
  function openDownloadModal(id){
    downloadTargetId = id;
    setDownloadFormat('pdf');
    setDownloadTheme('dark');
    downloadModalOverlay.hidden = false;
    requestAnimationFrame(() => downloadModalOverlay.classList.add('is-open'));
  }
  function closeDownloadModal(){
    downloadModalOverlay.classList.remove('is-open');
    setTimeout(() => { downloadModalOverlay.hidden = true; }, 180);
    downloadTargetId = null;
  }
  downloadFormatPdfBtn.addEventListener('click', () => setDownloadFormat('pdf'));
  downloadFormatTxtBtn.addEventListener('click', () => setDownloadFormat('txt'));
  downloadThemeLightBtn.addEventListener('click', () => setDownloadTheme('light'));
  downloadThemeDarkBtn.addEventListener('click', () => setDownloadTheme('dark'));
  downloadModalCloseBtn.addEventListener('click', closeDownloadModal);
  downloadCancelBtn.addEventListener('click', closeDownloadModal);
  downloadModalOverlay.addEventListener('click', (e) => { if(e.target === downloadModalOverlay) closeDownloadModal(); });
  downloadConfirmBtn.addEventListener('click', async () => {
    const note = findNote(downloadTargetId);
    if(!note){ closeDownloadModal(); return; }
    const format = downloadFormat, theme = downloadTheme;
    closeDownloadModal();
    if(format === 'txt'){
      downloadNoteAsTxt(note);
      showToast('Note downloaded');
    }else{
      showToast('Preparing PDF…');
      try{ await downloadNoteAsPdf(note, theme); }
      catch(e){ console.error('PDF export failed', e); showToast('PDF export failed'); }
    }
  });

  /* ============================================================
     Rendering
     ============================================================ */
  function render(){
    renderTopbar();
    renderGrid();
    renderNav();
    renderSelectionBar();
    syncEditorLabelBadge();
  }

  // Keeps the editor header's label badge (top-right of the open note)
  // perfectly in sync with the underlying note data — fires on every
  // render() call (including the instant optimistic one from onSnapshot),
  // so label changes made via the picker reflect immediately with no
  // manual refresh, and the badge disappears the moment a label is removed.
  function syncEditorLabelBadge(){
    if(!editingId) return;
    const note = findNote(editingId);
    paintLabelBadge(editorLabelBadge, note ? note.label : null);
  }

  function renderTopbar(){
    const inFolder = (view === 'archive' || view === 'trash');
    topbar.hidden = inFolder;
    folderBanner.hidden = !inFolder;

    if(inFolder){
      folderTitle.textContent = view === 'archive' ? 'Archive' : 'Trash';
      emptyTrashBtn.hidden = !(view === 'trash' && notes.some(n => n.trashed));
    }

    fab.hidden = inFolder;
  }

  function renderNav(){
    navHome.classList.toggle('is-active', view === 'home');
    navPin.classList.toggle('is-active', view === 'pinned');
  }

  // Shows the top selection action bar (Pin / Delete / Archive) in place of
  // the normal topbar/folder-banner while a long-press selection is active.
  // Selection is only ever active on Home/Pinned, so this never fights with
  // the Archive/Trash folder banner.
  function renderSelectionBar(){
    if(selectionMode){
      topbar.hidden = true;
      folderBanner.hidden = true;
      selectionBar.hidden = false;
      selectionCount.textContent = selectedIds.size + (selectedIds.size === 1 ? ' note selected' : ' notes selected');
    } else {
      selectionBar.hidden = true;
    }
  }

  function paintGrid(gridEl, emptyEl, emptyTextEl, forView, recentSectionEl, recentCarouselEl, normalTitleEl){
    const list = visibleNotes(forView);
    const inFolder = (forView === 'archive' || forView === 'trash');
    gridEl.classList.toggle('folder-view', inFolder);
    gridEl.classList.toggle('no-anim', suppressCardAnim);
    gridEl.classList.toggle('is-selecting', selectionMode && !inFolder);
    // Recently Edited cards must obey the same no-anim suppression as the
    // main grid — otherwise they replay their fade-in on every swipe-
    // completed view switch or selection re-render, causing a visible
    // flicker in that section while the rest of the list stays stable.
    if(recentCarouselEl) recentCarouselEl.classList.toggle('no-anim', suppressCardAnim);

    gridEl.innerHTML = '';

    // Recently Edited carousel — Home/Pinned only, hidden during search or
    // multi-select so it never gets in the way of those flows. Cards here
    // are duplicated references: tapping opens the same note, but the
    // carousel never affects the original card's position below.
    if(recentSectionEl && recentCarouselEl){
      const showRecent = !inFolder && !searchQuery && !selectionMode;
      const recentList = showRecent ? recentlyEditedNotes(forView) : [];
      recentCarouselEl.innerHTML = '';
      if(recentList.length){
        const rfrag = document.createDocumentFragment();
        recentList.forEach(note => rfrag.appendChild(buildCard(note, false, forView, true)));
        recentCarouselEl.appendChild(rfrag);
        recentSectionEl.hidden = false;
      } else {
        recentSectionEl.hidden = true;
      }
    }
    if(normalTitleEl){
      normalTitleEl.hidden = inFolder;
    }

    if(!notesReady){
      emptyEl.hidden = false;
      emptyTextEl.textContent = 'Loading your notes…';
      return;
    }

    if(list.length === 0){
      emptyEl.hidden = false;
      emptyTextEl.textContent = searchQuery
        ? 'No notes match your search.'
        : forView === 'home' ? 'No notes yet — tap + Create a note to start.'
        : forView === 'pinned' ? 'Pin a note to see it here.'
        : forView === 'archive' ? 'Archived notes will appear here.'
        : 'Trash is empty.';
      return;
    }
    emptyEl.hidden = true;

    const frag = document.createDocumentFragment();
    list.forEach(note => frag.appendChild(buildCard(note, inFolder, forView)));
    gridEl.appendChild(frag);
  }

  function renderGrid(){
    paintGrid(notesGrid, emptyState, emptyStateText, view, recentSection, recentCarousel, normalSectionTitle);
  }

  // Renders the adjacent view (home/pinned only) into the peek pane —
  // used while a swipe drag is in progress.
  function renderPeekGrid(forView){
    paintGrid(notesGridPeek, emptyStatePeek, emptyStateTextPeek, forView, recentSectionPeek, recentCarouselPeek, normalSectionTitlePeek);
  }

  function buildCard(note, inFolder, forView, isCarousel){
    const v = forView || view;
    const card = document.createElement('article');
    card.className = 'note-card';
    if(isCarousel) card.classList.add('note-card--recent');
    card.dataset.id = note.id;
    // Pin icon only shows in Home (v !== 'pinned'); the Pinned section itself implies it.
    if(note.pinned && v === 'home') card.classList.add('is-pinned');

    const cardLabel = document.createElement('span');
    cardLabel.className = 'note-card__label';
    paintLabelBadge(cardLabel, note.label);
    card.appendChild(cardLabel);

    if(card.classList.contains('is-pinned')){
      const pinIcon = document.createElement('div');
      pinIcon.className = 'note-card__pin';
      pinIcon.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16.729 4.271c-.389-.391-1.021-.393-1.414-.004-.104.104-.176.227-.225.355-.832 1.736-1.748 2.715-2.904 3.293-1.297.64-2.786 1.085-5.186 1.085-.13 0-.26.025-.382.076-.245.102-.439.297-.541.541-.101.244-.101.52 0 .764.051.123.124.234.217.326l3.243 3.243-4.537 6.05 6.05-4.537 3.242 3.242c.092.094.203.166.326.217.122.051.252.078.382.078s.26-.027.382-.078c.245-.102.44-.295.541-.541.051-.121.077-.252.077-.381 0-2.4.444-3.889 1.083-5.166.577-1.156 1.556-2.072 3.293-2.904.129-.049.251-.121.354-.225.389-.393.387-1.025-.004-1.414l-3.997-4.02z"/></svg>';
      card.appendChild(pinIcon);
    }

    if(note.title){
      const t = document.createElement('h3');
      t.className = 'note-card__title';
      t.textContent = note.title;
      card.appendChild(t);
    }
    if(note.body){
      const b = document.createElement('p');
      b.className = 'note-card__body';
      b.textContent = note.body;
      card.appendChild(b);
    }
    if(!note.title && !note.body){
      const b = document.createElement('p');
      b.className = 'note-card__body';
      b.textContent = 'Empty note';
      b.style.color = 'var(--text-faint)';
      card.appendChild(b);
    }

    if(inFolder && !isCarousel){
      const row = document.createElement('div');
      row.className = 'note-card__row-actions';
      if(v === 'archive'){
        row.appendChild(makeRowBtn('Unarchive', async () => {
          const ok = await confirmDialog('Unarchive this note?', 'Unarchive');
          if(ok) restoreFromArchive(note.id);
        }, false, ICON_RESTORE, true));
        row.appendChild(makeRowBtn('Delete', async () => {
          const ok = await confirmDialog('Move this note to Trash?', 'Delete');
          if(ok) archiveToTrash([note.id]);
        }, true, ICON_DELETE));
      } else if(v === 'trash'){
        row.appendChild(makeRowBtn('Restore', async () => {
          const ok = await confirmDialog('Restore this note from Trash?', 'Restore');
          if(ok) restoreFromTrash(note.id);
        }, false, ICON_RESTORE, true));
        row.appendChild(makeRowBtn('Delete', async () => {
          const ok = await confirmDialog('Permanently delete this note? This action cannot be undone.', 'Delete');
          if(ok) permanentlyDelete([note.id]);
        }, true, ICON_DELETE));
      }
      card.appendChild(row);
    }

    // Long-press multi-selection: only wired up on Home / Pinned cards
    // (never inside the Archive or Trash folders).
    let suppressClick = false;

    if(!inFolder && !isCarousel){
      if(selectionMode && selectedIds.has(note.id)) card.classList.add('is-selected');

      const check = document.createElement('div');
      check.className = 'note-card__check';
      check.innerHTML = '<svg viewBox="0 0 24 24" fill="none"><path d="M5 13l4 4L19 7" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      card.appendChild(check);

      let pressTimer = null;
      let pressMoved = false;
      let pressStartX = 0, pressStartY = 0;

      const onPressStart = (e) => {
        if(selectionMode) return; // already selecting — plain taps toggle instead
        pressMoved = false;
        const t = e.touches ? e.touches[0] : e;
        pressStartX = t.clientX; pressStartY = t.clientY;
        pressTimer = setTimeout(() => {
          pressTimer = null;
          if(!pressMoved){
            suppressClick = true; // swallow the click that follows this same gesture
            enterSelectionMode(note.id);
            if(navigator.vibrate) navigator.vibrate(12);
          }
        }, LONG_PRESS_MS);
      };
      const onPressMove = (e) => {
        const t = e.touches ? e.touches[0] : e;
        if(Math.abs(t.clientX - pressStartX) > 10 || Math.abs(t.clientY - pressStartY) > 10){
          pressMoved = true;
          if(pressTimer){ clearTimeout(pressTimer); pressTimer = null; }
        }
      };
      const onPressEnd = () => {
        if(pressTimer){ clearTimeout(pressTimer); pressTimer = null; }
      };

      card.addEventListener('touchstart', onPressStart, { passive: true });
      card.addEventListener('touchmove', onPressMove, { passive: true });
      card.addEventListener('touchend', onPressEnd, { passive: true });
      card.addEventListener('touchcancel', onPressEnd, { passive: true });
      card.addEventListener('mousedown', onPressStart);
      card.addEventListener('mousemove', onPressMove);
      card.addEventListener('mouseup', onPressEnd);
      card.addEventListener('mouseleave', onPressEnd);
      // The long-press that enters selection mode is exactly the gesture
      // mobile browsers use to trigger their own native text-selection /
      // "copy" callout. CSS alone (-webkit-touch-callout, user-select)
      // doesn't always suppress it, and that native callout is what was
      // rendering as a stray box near the bottom nav on cards close to
      // the edge of the screen. Block it explicitly at the source.
      card.addEventListener('contextmenu', (e) => e.preventDefault());
      card.addEventListener('selectstart', (e) => e.preventDefault());
    }

    card.addEventListener('click', () => {
      if(suppressClick){ suppressClick = false; return; }
      if(selectionMode && !inFolder && !isCarousel){ toggleSelect(note.id); return; }
      openEditor(note.id);
    });

    return card;
  }

  function makeRowBtn(label, fn, danger, icon, restore){
    const b = document.createElement('button');
    if(icon){
      const iconWrap = document.createElement('span');
      iconWrap.innerHTML = icon;
      b.appendChild(iconWrap.firstElementChild);
    }
    const labelSpan = document.createElement('span');
    labelSpan.textContent = label;
    b.appendChild(labelSpan);
    if(danger) b.classList.add('danger');
    if(restore) b.classList.add('restore');
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    return b;
  }

  /* ============================================================
     Long-press multi-selection (Home / Pin only)
     ============================================================ */
  // Selection-state re-renders rebuild the same cards that are already on
  // screen — replaying their fade/scale entrance animation on every tap
  // is what caused the flash/flicker. Suppress it for these renders only;
  // a genuine view switch still animates in normally.
  function renderNoAnim(){
    suppressCardAnim = true;
    render();
    suppressCardAnim = false;
  }
  function enterSelectionMode(initialId){
    if(view !== 'home' && view !== 'pinned') return; // scope restriction: Home/Pin only
    selectionMode = true;
    selectedIds = new Set([initialId]);
    renderNoAnim();
  }
  function toggleSelect(id){
    if(selectedIds.has(id)) selectedIds.delete(id);
    else selectedIds.add(id);
    if(selectedIds.size === 0) exitSelectionMode();
    else renderNoAnim();
  }
  function exitSelectionMode(){
    selectionMode = false;
    selectedIds = new Set();
    renderNoAnim();
  }

  selectionCloseBtn.addEventListener('click', () => exitSelectionMode());

  selectionPinBtn.addEventListener('click', () => {
    const ids = Array.from(selectedIds);
    if(!ids.length) return;
    const allPinned = ids.every(id => { const n = findNote(id); return n && n.pinned; });
    batchPatch(ids, { pinned: !allPinned, updatedAt: Date.now() });
    showToast(allPinned
      ? (ids.length > 1 ? 'Notes unpinned' : 'Note unpinned')
      : (ids.length > 1 ? 'Notes pinned' : 'Note pinned'));
    exitSelectionMode();
  });

  selectionDeleteBtn.addEventListener('click', async () => {
    const ids = Array.from(selectedIds);
    if(!ids.length) return;
    const ok = await confirmDialog(
      ids.length > 1 ? `Move ${ids.length} notes to Trash?` : 'Move this note to Trash?',
      'Delete'
    );
    if(!ok) return;
    archiveToTrash(ids); // reuses the existing move-to-trash + Undo toast logic
    exitSelectionMode();
  });

  selectionArchiveBtn.addEventListener('click', async () => {
    const ids = Array.from(selectedIds);
    if(!ids.length) return;
    const ok = await confirmDialog(
      ids.length > 1 ? `Move ${ids.length} notes to Archive?` : 'Move this note to Archive?',
      'Archive'
    );
    if(!ok) return;
    batchPatch(ids, { archived: true, pinned: false, updatedAt: Date.now() });
    showToast(ids.length > 1 ? 'Notes archived' : 'Note archived', 'Undo', () => {
      batchPatch(ids, { archived: false, updatedAt: Date.now() });
    });
    exitSelectionMode();
  });

  /* ============================================================
     Folder actions
     ============================================================ */
  function restoreFromArchive(id){
    patchNoteDoc(id, { archived: false, updatedAt: Date.now() });
    showToast('Note restored');
  }
  function restoreFromTrash(id){
    patchNoteDoc(id, { trashed: false, updatedAt: Date.now() });
    showToast('Note restored');
  }
  function archiveToTrash(ids){
    batchPatch(ids, { archived: false, trashed: true, updatedAt: Date.now() });
    showToast('Note moved to Trash', 'Undo', () => {
      batchPatch(ids, { trashed: false, archived: true, updatedAt: Date.now() });
    });
  }
  function permanentlyDelete(ids){
    // Fully removes the note document(s) from Firestore — a true, permanent delete.
    batchDelete(ids);
    showToast(ids.length > 1 ? 'Notes deleted forever' : 'Note deleted forever');
  }

  emptyTrashBtn.addEventListener('click', async () => {
    const ok = await confirmDialog('Permanently delete all notes in Trash? This action cannot be undone.', 'Empty trash');
    if(ok){
      const ids = notes.filter(n => n.trashed).map(n => n.id);
      permanentlyDelete(ids);
    }
  });

  folderBackBtn.addEventListener('click', debounceClick(() => switchView('home')));

  /* ============================================================
     Navigation / drawer
     ============================================================ */
  function switchView(v, fromPopState){
    const previousView = view;
    view = v;
    selectionMode = false;
    selectedIds = new Set();
    searchQuery = '';
    searchInput.value = '';
    searchClear.hidden = true;
    listBody.scrollTop = 0;
    closeDrawer();
    resetSwipeVisual();

    // Home is the root of the history stack. Entering a secondary section
    // (Pinned / Archive / Trash) from Home pushes one entry so a back press
    // returns straight to Home; moving between secondary sections replaces
    // that entry in place (never stacking two folders deep); returning to
    // Home collapses back down to the root entry. Skipped entirely when this
    // call is itself the result of a back press — the browser already moved
    // the history pointer correctly in that case.
    if(!fromPopState){
      if(v === 'home'){
        history.replaceState({ tzApp: true, screen: 'home' }, '', location.href);
      } else if(previousView === 'home'){
        history.pushState({ tzApp: true, screen: 'section' }, '', location.href);
      } else {
        history.replaceState({ tzApp: true, screen: 'section' }, '', location.href);
      }
    }

    render();
  }

  // Bottom nav taps switch instantly (no artificial delay) — each button
  // is guarded only against re-selecting the view it's already on, so
  // rapid/overlapping taps between Home and Pin always register immediately.
  navHome.addEventListener('click', () => { if(view !== 'home') switchView('home'); });
  navPin.addEventListener('click', () => { if(view !== 'pinned') switchView('pinned'); });

  function openDrawer(){ drawer.hidden = false; drawerOverlay.hidden = false; requestAnimationFrame(() => { drawer.classList.add('is-open'); drawerOverlay.classList.add('is-open'); }); }
  function closeDrawer(){
    drawer.classList.remove('is-open'); drawerOverlay.classList.remove('is-open');
    setTimeout(() => { drawer.hidden = true; drawerOverlay.hidden = true; }, 320);
  }
  logoBtn.addEventListener('click', openDrawer);
  drawerOverlay.addEventListener('click', closeDrawer);
  drawer.querySelectorAll('.drawer__item').forEach(item => {
    item.addEventListener('click', debounceClick(() => switchView(item.dataset.view)));
  });

  /* ============================================================
     Search
     ============================================================ */
  let searchDebounceId = null;
  searchInput.addEventListener('input', () => {
    searchClear.hidden = searchInput.value.trim().length === 0;
    if(searchDebounceId) clearTimeout(searchDebounceId);
    searchDebounceId = setTimeout(() => {
      searchQuery = searchInput.value.trim();
      renderGrid();
      searchDebounceId = null;
    }, 60);
  });
  searchClear.addEventListener('click', () => {
    if(searchDebounceId){ clearTimeout(searchDebounceId); searchDebounceId = null; }
    searchInput.value = ''; searchQuery = ''; searchClear.hidden = true;
    renderGrid(); searchInput.focus();
  });

  /* ============================================================
     Sort
     ============================================================ */
  const sortLabels = { newest: 'Newest first', oldest: 'Oldest first' };
  // Reflects sortMode as a fixed-center rotation (0deg = newest, 180deg =
  // oldest) that transitions smoothly and then holds — no keyframe replay,
  // so there's no snap-back and no sideways drift.
  function updateSortIcon(){
    sortBtn.classList.toggle('is-flipped', sortMode === 'oldest');
  }
  updateSortIcon();
  sortBtn.addEventListener('click', () => {
    const order = ['newest','oldest'];
    sortMode = order[(order.indexOf(sortMode) + 1) % order.length];
    localStorage.setItem(SORT_KEY, sortMode);
    updateSortIcon();
    showToast(sortLabels[sortMode]);
    renderGrid();
  });

  /* ============================================================
     FAB scroll behavior (rAF-throttled for smooth 120fps feel)
     Range-restricted: expanded only while inside the top range of
     the page. Scrolling down past it collapses to the compact +
     icon; scrolling back up does NOT re-expand until the scroll
     position returns all the way into the top range again.

     The collapse/expand itself is a smooth Material "extended FAB"
     morph (label fades/slides out, pill shrinks into a circle — no
     width-snapping, no icon rotation) whose speed is scaled to the
     user's scroll velocity: a slow scroll produces a longer, gentle
     transition; a fast scroll produces a short, snappy one.
     ============================================================ */
  const FAB_TOP_RANGE = 24;
  const FAB_MIN_DURATION = 160; // ms — fastest (high-velocity) collapse/expand
  const FAB_MAX_DURATION = 420; // ms — slowest (low-velocity) collapse/expand
  let ticking = false;
  let fabLastY = listBody.scrollTop;
  let fabLastT = performance.now();
  listBody.addEventListener('scroll', () => {
    if(!ticking){
      requestAnimationFrame(() => {
        const y = listBody.scrollTop;
        const t = performance.now();
        const dy = Math.abs(y - fabLastY);
        const dt = Math.max(t - fabLastT, 1);
        const velocity = dy / dt; // px per ms

        const duration = Math.max(FAB_MIN_DURATION, FAB_MAX_DURATION - velocity * 260);
        fab.style.setProperty('--fab-duration', duration.toFixed(0) + 'ms');

        fab.classList.toggle('is-compact', y >= FAB_TOP_RANGE);

        fabLastY = y;
        fabLastT = t;
        ticking = false;
      });
      ticking = true;
    }
  }, { passive: true });

  fab.addEventListener('click', debounceClick(() => openEditor(null), 400));

  /* ============================================================
     Editor
     ============================================================ */
  function openEditor(id){
    editingId = id;
    editorIsNew = (id === null);
    const note = id ? findNote(id) : null;

    titleInput.value = note ? note.title : '';
    bodyInput.value = note ? note.body : '';
    originalTitle = note ? note.title : '';
    originalBody = note ? note.body : '';
    clearAllMatchesHighlight();
    editorPinBtn.classList.toggle('is-active', !!(note && note.pinned));
    paintLabelBadge(editorLabelBadge, note ? note.label : null);

    const deleteLabel = view === 'trash' ? 'Delete forever' : 'Delete note';
    editorDeleteLabel.textContent = deleteLabel;
    // The three-dot options menu is always available, including for a
    // freshly created note — Label/Archive persist the note on demand,
    // and Delete simply discards it.
    editorOptionsWrap.hidden = false;

    // Archive option: hidden only for notes already in Trash.
    const inTrash = !!(note && note.trashed);
    editorArchiveBtn.hidden = inTrash;
    if(note){
      editorArchiveLabel.textContent = note.archived ? 'Unarchive note' : 'Archive note';
    }

    closeEditorMenu();

    // Existing notes always open in strict Read-Only preview; a brand-new note starts editable.
    isEditing = editorIsNew;
    titleInput.readOnly = !isEditing;
    bodyInput.readOnly = !isEditing;

    // Floating action bar only appears in Read-Only preview mode (never for a brand-new note).
    editorFab.hidden = editorIsNew;
    editorFab.classList.toggle('is-hidden', editorIsNew);

    screenList.hidden = true;
    screenEditor.hidden = false;
    history.pushState({ tzApp: true, screen: 'note' }, '', location.href);

    // Always open/preview a note starting at the very top (Title first),
    // never inheriting the scroll offset left over from a previous note.
    resetEditorScrollToTop();
    updateEditorMeta();

    if(editorIsNew){
      setTimeout(() => { titleInput.focus(); }, 50);
    }
  }

  // Forces the editor viewport back to the top and resizes the textarea
  // without preserving any prior scroll position. Runs across a couple of
  // animation frames so it wins against layout that settles after the
  // screen becomes visible (fonts, image icons, textarea auto-grow, etc.).
  function resetEditorScrollToTop(){
    if(editorBody) editorBody.scrollTop = 0;
    titleInput.scrollLeft = 0;
    autosizeTextarea(false);
    requestAnimationFrame(() => {
      if(editorBody) editorBody.scrollTop = 0;
      autosizeTextarea(false);
      requestAnimationFrame(() => {
        if(editorBody) editorBody.scrollTop = 0;
      });
    });
  }

  function enterEditMode(){
    if(isEditing) return;
    isEditing = true;
    titleInput.readOnly = false;
    bodyInput.readOnly = false;
    clearAllMatchesHighlight();

    editorFab.classList.add('is-hidden');
    setTimeout(() => { editorFab.hidden = true; }, 320);

    // Focus at the last edited position (end of the existing note body) and open the keyboard.
    setTimeout(() => {
      bodyInput.focus();
      const pos = bodyInput.value.length;
      bodyInput.setSelectionRange(pos, pos);
      scrollCaretIntoView();
    }, 50);
  }
  editorEditBtn.addEventListener('click', enterEditMode);

  editorCopyFabBtn.addEventListener('click', () => {
    copyToClipboard(bodyInput.value);
    showToast('Note body copied to clipboard');
  });

  /* ============================================================
     Search & Replace (in-note find & replace)
     Real-time suggestion chips are built from the note body: one
     chip per UNIQUE word, showing how many times that exact word
     occurs in the active note (case sensitivity honored). The word
     frequency map is scanned once per note body version (cached,
     off the keystroke path) so filtering while typing stays cheap
     even on long notes. SEARCH walks forward from the caret using
     plain-text or regex matching, honoring Case sensitive / Wrap
     around. Replace / Replace All edit bodyInput.value directly and
     feed the change through the normal input/autosize/save pipeline.
     ============================================================ */
  function ensureEditableForSearchEdit(){
    if(isEditing) return;
    isEditing = true;
    titleInput.readOnly = false;
    bodyInput.readOnly = false;
    editorFab.classList.add('is-hidden');
    setTimeout(() => { editorFab.hidden = true; }, 320);
  }

  function commitBodyChange(){
    bodyInput.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // Cache of unique-word -> occurrence data for the note body currently
  // loaded in the search modal. Rebuilt only when the note text or the
  // Case sensitive option actually changes, not on every keystroke.
  let searchWordFreq = null;
  let searchWordFreqSourceText = null;
  let searchWordFreqCaseSensitive = null;

  function getSearchWordFreq(){
    const caseSensitive = optCaseSensitive.checked;
    const text = bodyInput.value;
    if(searchWordFreq && searchWordFreqSourceText === text && searchWordFreqCaseSensitive === caseSensitive){
      return searchWordFreq;
    }
    const freq = new Map();
    const words = text.match(/[\p{L}\p{N}_']+/gu) || [];
    words.forEach(w => {
      const key = caseSensitive ? w : w.toLowerCase();
      const entry = freq.get(key);
      if(entry) entry.count++;
      else freq.set(key, { word: w, key, count: 1 });
    });
    searchWordFreq = freq;
    searchWordFreqSourceText = text;
    searchWordFreqCaseSensitive = caseSensitive;
    return freq;
  }

  function buildSearchSuggestions(query){
    if(!query) return [];
    const caseSensitive = optCaseSensitive.checked;
    const q = caseSensitive ? query : query.toLowerCase();
    const freq = getSearchWordFreq();
    const results = [];
    freq.forEach(entry => {
      if(entry.key.startsWith(q)) results.push(entry);
    });
    results.sort((a, b) => a.word.localeCompare(b.word));
    return results;
  }

  function renderSearchSuggestions(){
    const query = searchModalInput.value.trim();
    const list = buildSearchSuggestions(query);
    searchSuggestGrid.innerHTML = '';
    if(!list.length){
      searchSuggestWrap.hidden = true;
      return;
    }
    const caseSensitive = optCaseSensitive.checked;
    const activeKey = caseSensitive ? query : query.toLowerCase();
    const frag = document.createDocumentFragment();
    list.forEach(item => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'search-chip';
      // Full exact-word match (not just a partial/prefix match) gets the
      // active accent highlight so the typed word stands out in the list.
      if(item.key === activeKey) chip.classList.add('is-active');
      const wordSpan = document.createElement('span');
      wordSpan.className = 'search-chip__word';
      wordSpan.textContent = item.word;
      const countSpan = document.createElement('span');
      countSpan.className = 'search-chip__count';
      countSpan.textContent = item.count;
      chip.appendChild(wordSpan);
      chip.appendChild(countSpan);
      // Inserts the word into the search field only — never jumps the editor.
      chip.addEventListener('click', () => {
        searchModalInput.value = item.word;
        searchModalInput.focus();
        renderSearchSuggestions();
      });
      frag.appendChild(chip);
    });
    searchSuggestGrid.appendChild(frag);
    searchSuggestWrap.hidden = false;
  }
  searchModalInput.addEventListener('input', renderSearchSuggestions);
  optCaseSensitive.addEventListener('change', renderSearchSuggestions);

  function buildSearchRegex(){
    const raw = searchModalInput.value;
    if(!raw) return null;
    const caseSensitive = optCaseSensitive.checked;
    const useRegex = optRegex.checked;
    const flags = caseSensitive ? 'g' : 'gi';
    try{
      return useRegex ? new RegExp(raw, flags) : new RegExp(raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
    }catch(e){
      showToast('Invalid regular expression');
      return undefined; // distinct from null (empty query) so callers can bail without a duplicate toast
    }
  }

  function findNextMatch(fromIndex){
    const re = buildSearchRegex();
    if(!re) return re; // null (empty query) or undefined (bad regex)
    const text = bodyInput.value;
    re.lastIndex = fromIndex;
    let m = re.exec(text);
    if(!m && optWrapAround.checked){
      re.lastIndex = 0;
      m = re.exec(text);
    }
    return m;
  }

  function closeSearchModal(shouldClearHighlights){
    if(shouldClearHighlights === undefined) shouldClearHighlights = true;
    searchModalOverlay.classList.remove('is-open');
    setTimeout(() => { searchModalOverlay.hidden = true; }, 200);
    if(shouldClearHighlights) clearAllMatchesHighlight();
  }

  function goToMatch(m){
    const start = m.index;
    const end = start + m[0].length;
    bodyInput.focus();
    bodyInput.setSelectionRange(start, end);
    scrollCaretIntoView();
    flashSearchMatchHighlight();
  }

  // Briefly swaps in a bolder, higher-contrast selection color so a
  // just-navigated-to match is unmistakable, then eases back to the
  // note's normal (subtler) selection styling.
  let searchMatchFlashTimer = null;
  function flashSearchMatchHighlight(){
    bodyInput.classList.add('search-match-highlight');
    clearTimeout(searchMatchFlashTimer);
    searchMatchFlashTimer = setTimeout(() => {
      bodyInput.classList.remove('search-match-highlight');
    }, 1000);
  }

  searchGoBtn.addEventListener('click', () => {
    const re = buildSearchRegex();
    if(re === undefined) return; // invalid regex — toast already shown
    if(re === null){ showToast('Enter a word to search'); return; }
    const from = bodyInput.selectionEnd || 0;
    const m = findNextMatch(from);
    if(!m){ showToast('No matching word found'); return; }
    goToMatch(m);
    highlightAllMatches(re);
    closeSearchModal(false);
  });

  replaceBtn.addEventListener('click', () => {
    const re = buildSearchRegex();
    if(re === undefined) return;
    if(re === null){ showToast('Enter a word to search'); return; }

    const selStart = bodyInput.selectionStart;
    const selEnd = bodyInput.selectionEnd;
    let start, end;
    if(selEnd > selStart){
      // Replace whatever is currently selected (e.g. from a prior Search).
      start = selStart; end = selEnd;
    } else {
      const m = findNextMatch(selEnd || 0);
      if(!m){ showToast('No matching word found'); return; }
      start = m.index; end = m.index + m[0].length;
    }

    ensureEditableForSearchEdit();
    const replacement = replaceModalInput.value;
    const text = bodyInput.value;
    bodyInput.value = text.slice(0, start) + replacement + text.slice(end);
    const newPos = start + replacement.length;
    bodyInput.setSelectionRange(newPos, newPos);
    commitBodyChange();
    if(!searchSuggestWrap.hidden) renderSearchSuggestions();
    showToast('Replaced');
  });

  replaceAllBtn.addEventListener('click', () => {
    const re = buildSearchRegex();
    if(re === undefined) return;
    if(re === null){ showToast('Enter a word to search'); return; }

    const text = bodyInput.value;
    const count = (text.match(re) || []).length;
    if(!count){ showToast('No matching word found'); return; }

    ensureEditableForSearchEdit();
    const replacement = replaceModalInput.value;
    bodyInput.value = text.replace(re, replacement);
    commitBodyChange();
    if(!searchSuggestWrap.hidden) renderSearchSuggestions();
    showToast(count > 1 ? `${count} matches replaced` : '1 match replaced');
  });

  function openSearchModal(){
    searchModalInput.value = '';
    replaceModalInput.value = '';
    optCaseSensitive.checked = false;
    optRegex.checked = false;
    optWrapAround.checked = true;
    searchSuggestGrid.innerHTML = '';
    searchSuggestWrap.hidden = true;
    searchWordFreq = null;
    searchWordFreqSourceText = null;
    searchWordFreqCaseSensitive = null;
    searchModalOverlay.hidden = false;
    requestAnimationFrame(() => searchModalOverlay.classList.add('is-open'));
    setTimeout(() => searchModalInput.focus(), 60);
  }
  editorSearchBtn.addEventListener('click', openSearchModal);
  searchModalCloseBtn.addEventListener('click', closeSearchModal);
  searchModalOverlay.addEventListener('click', (e) => {
    if(e.target === searchModalOverlay) closeSearchModal();
  });

  function openEditorMenu(){
    editorMenu.hidden = false;
    requestAnimationFrame(() => editorMenu.classList.add('is-open'));
    editorOptionsBtn.setAttribute('aria-expanded', 'true');
    editorOptionsBtn.classList.add('is-menu-open');
  }
  function closeEditorMenu(){
    editorMenu.classList.remove('is-open');
    editorOptionsBtn.setAttribute('aria-expanded', 'false');
    editorOptionsBtn.classList.remove('is-menu-open');
    setTimeout(() => { editorMenu.hidden = true; }, 160);
  }
  editorOptionsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if(editorMenu.classList.contains('is-open')) closeEditorMenu();
    else openEditorMenu();
  });
  editorLabelBtn.addEventListener('click', (e) => {
    e.stopPropagation(); closeEditorMenu();
    const note = persistNewNoteIfNeeded();
    if(note) openLabelModal(note.id);
  });
  editorDownloadBtn.addEventListener('click', (e) => {
    e.stopPropagation(); closeEditorMenu();
    const note = persistNewNoteIfNeeded();
    if(note) openDownloadModal(note.id);
  });
  document.addEventListener('click', (e) => {
    if(!editorMenu.hidden && !editorOptionsWrap.contains(e.target)) closeEditorMenu();
  });

  labelOptions.querySelectorAll('.label-option').forEach(btn=>{
    btn.addEventListener('click',()=>{
      const type=btn.dataset.labelType;
      if(type==='custom'){
        // Give Custom the same active/highlighted state that preset cards
        // receive on selection, instead of leaving it unmarked while its
        // editing panel is open.
        labelOptions.querySelectorAll('.label-option').forEach(b=>b.classList.toggle('is-current', b===btn));
        labelCustomPanel.hidden=false;labelCustomText.focus();return;
      }
      applyLabel(getLabelForType(type));
    });
  });
  [labelCustomText,labelCustomColor].forEach(input=>input.addEventListener('input',updateCustomLabelPreview));
  labelCustomApplyBtn.addEventListener('click',()=>{const label=customLabelFromUI();if(label)applyLabel(label);});
  labelCustomCancelBtn.addEventListener('click',()=>{labelCustomPanel.hidden=true;});
  labelModalCloseBtn.addEventListener('click',closeLabelModal);
  labelModalOverlay.addEventListener('click',(e)=>{if(e.target===labelModalOverlay)closeLabelModal();});

  /* Custom color picker wiring */
  buildColorPresets();
  labelCustomColorBtn.addEventListener('click', openColorPicker);
  bindDragSurface(colorPickerSV,(e)=>{
    const rect=colorPickerSV.getBoundingClientRect();
    pickerHSV.s=clamp01((e.clientX-rect.left)/rect.width);
    pickerHSV.v=1-clamp01((e.clientY-rect.top)/rect.height);
    renderColorPicker();
  });
  bindDragSurface(colorPickerHue,(e)=>{
    const rect=colorPickerHue.getBoundingClientRect();
    pickerHSV.h=clamp01((e.clientX-rect.left)/rect.width)*360;
    renderColorPicker();
  });
  colorPickerHexInput.addEventListener('input',()=>{
    const clean=colorPickerHexInput.value.replace(/[^0-9a-fA-F]/g,'').slice(0,6);
    if(clean.length===6){ pickerHSV=hexToHsv('#'+clean); renderColorPicker(); }
  });
  colorPickerHexInput.addEventListener('blur',renderColorPicker);
  colorPickerCancelBtn.addEventListener('click', closeColorPicker);
  colorPickerOverlay.addEventListener('click',(e)=>{ if(e.target===colorPickerOverlay) closeColorPicker(); });
  colorPickerSetBtn.addEventListener('click',()=>{
    const hex=hsvToHex(pickerHSV.h,pickerHSV.s,pickerHSV.v);
    labelCustomColor.value=hex;
    labelCustomColor.dispatchEvent(new Event('input',{bubbles:true}));
    updateColorSwatchFill(hex);
    closeColorPicker();
  });

  const editorBody = document.querySelector('.editor-body');

  function autosizeTextarea(preserveScroll){
    if(preserveScroll === undefined) preserveScroll = true;
    if(!editorBody){
      bodyInput.style.height = 'auto';
      bodyInput.style.height = bodyInput.scrollHeight + 'px';
      return;
    }
    // Collapsing the textarea to height:auto (to re-measure scrollHeight)
    // shrinks the scrollable content for an instant, which makes the
    // browser clamp editor-body's scroll position back toward the top.
    // While actively typing, capture it first and re-apply the same visual
    // offset afterward so typing anywhere in a long note never jumps the
    // view to the top. When opening/previewing a note (preserveScroll =
    // false), skip that and pin the view to the top instead.
    const prevScrollTop = preserveScroll ? editorBody.scrollTop : 0;
    const prevHeight = preserveScroll ? bodyInput.offsetHeight : 0;
    bodyInput.style.height = 'auto';
    const newHeight = bodyInput.scrollHeight;
    bodyInput.style.height = newHeight + 'px';
    editorBody.scrollTop = preserveScroll ? (prevScrollTop + (newHeight - prevHeight)) : 0;
    if(bodyHighlightOverlay && bodyHighlightOverlay.classList.contains('is-active')) syncHighlightOverlayGeometry();
  }

  /* ============================================================
     Find & Replace: whole-note match highlighting overlay
     Mirrors bodyInput's exact position/size so its <mark> spans line up
     directly behind the note text (see .editor-note-highlight in CSS).
     ============================================================ */
  function escapeHtmlForOverlay(s){
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function syncHighlightOverlayGeometry(){
    if(!bodyHighlightOverlay) return;
    bodyHighlightOverlay.style.top = bodyInput.offsetTop + 'px';
    bodyHighlightOverlay.style.left = bodyInput.offsetLeft + 'px';
    bodyHighlightOverlay.style.width = bodyInput.offsetWidth + 'px';
  }
  function highlightAllMatches(re){
    if(!bodyHighlightOverlay) return;
    const text = bodyInput.value;
    const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
    const globalRe = new RegExp(re.source, flags);
    let html = '';
    let lastIndex = 0;
    let m;
    while((m = globalRe.exec(text))){
      if(m[0].length === 0){ globalRe.lastIndex++; continue; }
      html += escapeHtmlForOverlay(text.slice(lastIndex, m.index));
      html += '<mark>' + escapeHtmlForOverlay(m[0]) + '</mark>';
      lastIndex = m.index + m[0].length;
    }
    html += escapeHtmlForOverlay(text.slice(lastIndex));
    bodyHighlightOverlay.innerHTML = html;
    syncHighlightOverlayGeometry();
    bodyHighlightOverlay.classList.add('is-active');
  }
  function clearAllMatchesHighlight(){
    if(!bodyHighlightOverlay) return;
    bodyHighlightOverlay.classList.remove('is-active');
    bodyHighlightOverlay.innerHTML = '';
  }

  // Reused across calls (instead of created/appended/removed every keystroke)
  // to avoid unnecessary DOM churn and layout thrash while typing or scrolling.
  let caretMirrorEl = null;
  let caretMirrorMarker = null;
  function getCaretOffsetTop(el, position){
    const style = getComputedStyle(el);
    const props = ['boxSizing','width','paddingTop','paddingRight','paddingBottom','paddingLeft',
      'borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth',
      'fontFamily','fontSize','fontWeight','fontStyle','letterSpacing','lineHeight','wordSpacing'];

    if(!caretMirrorEl){
      caretMirrorEl = document.createElement('div');
      caretMirrorEl.style.position = 'absolute';
      caretMirrorEl.style.visibility = 'hidden';
      caretMirrorEl.style.whiteSpace = 'pre-wrap';
      caretMirrorEl.style.wordWrap = 'break-word';
      caretMirrorEl.style.top = '0';
      caretMirrorEl.style.left = '-9999px';
      caretMirrorEl.style.height = 'auto';
      caretMirrorMarker = document.createElement('span');
      caretMirrorEl.appendChild(caretMirrorMarker);
      document.body.appendChild(caretMirrorEl);
    }

    props.forEach(p => { caretMirrorEl.style[p] = style[p]; });
    caretMirrorEl.textContent = el.value.substring(0, position);
    caretMirrorMarker.textContent = el.value.substring(position) || '.';
    caretMirrorEl.appendChild(caretMirrorMarker);
    return caretMirrorMarker.offsetTop;
  }

  // Keeps the active typing/cursor position visible as the note grows —
  // the view stays anchored to wherever the person is writing instead of
  // resetting to the top of the note.
  function scrollCaretIntoView(){
    if(!editorBody || bodyInput.readOnly) return;
    const lineHeight = parseFloat(getComputedStyle(bodyInput).lineHeight) || 24;
    const caretTop = bodyInput.offsetTop + getCaretOffsetTop(bodyInput, bodyInput.selectionEnd);
    const caretBottom = caretTop + lineHeight;
    const viewTop = editorBody.scrollTop;
    const viewBottom = viewTop + editorBody.clientHeight;
    if(caretBottom > viewBottom){
      editorBody.scrollTop = caretBottom - editorBody.clientHeight + 16;
    } else if(caretTop < viewTop){
      editorBody.scrollTop = caretTop - 16;
    }
  }

  // Word / character counter — reflects title + body combined, live, in
  // the translucent metadata bar at the bottom of the editor.
  function updateEditorMeta(){
    const title = titleInput.value;
    const body = bodyInput.value;
    const combined = (title + ' ' + body).trim();
    const words = combined ? combined.split(/\s+/).filter(Boolean).length : 0;
    const chars = title.length + body.length;
    editorWordCount.textContent = words === 1 ? '1 word' : words + ' words';
    editorCharCount.textContent = chars === 1 ? '1 character' : chars + ' characters';
  }

  bodyInput.addEventListener('input', () => {
    autosizeTextarea();
    scrollCaretIntoView();
    updateEditorMeta();
    clearAllMatchesHighlight();
  });
  titleInput.addEventListener('input', updateEditorMeta);
  bodyInput.addEventListener('click', scrollCaretIntoView);
  bodyInput.addEventListener('keyup', (e) => {
    if(e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight'){
      scrollCaretIntoView();
    }
  });

  // Collapses the pushed "note" history entry back down to whatever list
  // screen (Home or a secondary section) sits beneath it. Used by any path
  // that closes the editor WITHOUT going through the back button/popstate,
  // so the history stack never keeps a stale note entry the next back press
  // would otherwise just pop with nothing visibly changing.
  function syncHistoryToListScreen(){
    history.replaceState({ tzApp: true, screen: view === 'home' ? 'home' : 'section' }, '', location.href);
  }

  function closeEditor(save, fromPopState){
    if(save) commitEditor();
    clearAllMatchesHighlight();
    screenEditor.hidden = true;
    screenList.hidden = false;
    editingId = null;
    if(!fromPopState) syncHistoryToListScreen();
    render();
  }

  function commitEditor(){
    const title = titleInput.value.trim();
    const body = bodyInput.value.trim();

    if(editorIsNew){
      if(!title && !body) return; // don't create empty notes
      const ownerUid = currentUid || (auth.currentUser && auth.currentUser.uid);
      const note = {
        id: uid(), title, body,
        pinned: editorPinBtn.classList.contains('is-active'),
        archived: false, trashed: false,
        label: null,
        createdAt: Date.now(), updatedAt: Date.now(),
        uid: ownerUid
      };
      if(!ownerUid){
        showToast("Still connecting — try again in a moment");
        return;
      }
      createNoteDoc(note);
    } else {
      // A note that was only opened/viewed (never switched into Edit mode)
      // must never touch Firestore on close — that's what was pushing
      // merely-viewed notes into "Recently Edited". Only a confirmed,
      // in-progress edit session is allowed to save here.
      if(!isEditing) return;

      const n = findNote(editingId);
      if(!n) return;

      // Edit mode was entered but nothing was actually changed -> skip the
      // write entirely so updatedAt (and therefore Recently Edited) is
      // untouched.
      if(title === originalTitle && body === originalBody) return;

      if(!title && !body){
        // emptied an existing note on exit -> trash it
        patchNoteDoc(editingId, { trashed: true, updatedAt: Date.now() });
        return;
      }
      patchNoteDoc(editingId, {
        title, body,
        pinned: editorPinBtn.classList.contains('is-active'),
        updatedAt: Date.now()
      });
    }
  }

  editorBackBtn.addEventListener('click', () => history.back());

  editorPinBtn.addEventListener('click', () => {
    editorPinBtn.classList.toggle('is-active');
    if(!editorIsNew){
      patchNoteDoc(editingId, { pinned: editorPinBtn.classList.contains('is-active'), updatedAt: Date.now() });
    }
  });

  editorArchiveBtn.addEventListener('click', async () => {
    closeEditorMenu();
    const n = persistNewNoteIfNeeded();
    if(!n) return;
    const idToToggle = n.id;
    const willArchive = !n.archived;
    if(willArchive){
      const ok = await confirmDialog('Move this note to Archive?', 'Archive');
      if(!ok) return;
    } else {
      const ok = await confirmDialog('Unarchive this note?', 'Unarchive');
      if(!ok) return;
    }
    patchNoteDoc(idToToggle, {
      archived: willArchive,
      pinned: willArchive ? false : n.pinned,
      updatedAt: Date.now()
    });
    screenEditor.hidden = true; screenList.hidden = false; editingId = null;
    syncHistoryToListScreen();
    render();
    showToast(willArchive ? 'Note archived' : 'Note unarchived', 'Undo', () => {
      patchNoteDoc(idToToggle, { archived: n.archived, pinned: n.pinned, updatedAt: Date.now() });
    });
  });

  editorDeleteBtn.addEventListener('click', async () => {
    closeEditorMenu();
    if(editorIsNew){ closeEditor(false); return; }
    if(view === 'trash'){
      const ok = await confirmDialog('Permanently delete this note? This action cannot be undone.', 'Delete forever');
      if(ok){
        permanentlyDelete([editingId]);
        screenEditor.hidden = true; screenList.hidden = false; editingId = null;
        syncHistoryToListScreen();
      }
      return;
    }
    const ok = await confirmDialog('Move this note to Trash?', 'Delete');
    if(!ok) return;
    const idToTrash = editingId;
    patchNoteDoc(idToTrash, { trashed: true, archived: false, pinned: false, updatedAt: Date.now() });
    screenEditor.hidden = true; screenList.hidden = false; editingId = null;
    syncHistoryToListScreen();
    render();
    showToast('Note moved to Trash', 'Undo', () => {
      patchNoteDoc(idToTrash, { trashed: false, updatedAt: Date.now() });
    });
  });

  // Android/back-gesture, Escape, and desktop keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;

    if(e.key === 'Escape'){
      if(!searchModalOverlay.hidden) closeSearchModal();
      else if(!screenEditor.hidden) closeEditor(true);
      else if(selectionMode) exitSelectionMode();
      else if(!drawer.hidden) closeDrawer();
      return;
    }

    // Cmd/Ctrl+S — save & exit the editor (blocked everywhere else so the
    // browser's "Save Page" dialog never pops up while using the app).
    if(mod && (e.key === 's' || e.key === 'S')){
      e.preventDefault();
      if(!screenEditor.hidden) history.back();
      return;
    }

    // Cmd/Ctrl+N — create a new note from any list view (never stacks a
    // second editor on top of one that's already open).
    if(mod && (e.key === 'n' || e.key === 'N')){
      if(!screenEditor.hidden || !drawer.hidden) return;
      e.preventDefault();
      openEditor(null);
      return;
    }

    // Cmd/Ctrl+F — focus the search bar (only meaningful where it's shown:
    // Home/Pinned, not inside the Archive/Trash folder banner or editor).
    if(mod && (e.key === 'f' || e.key === 'F')){
      if(!screenEditor.hidden || topbar.hidden) return;
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  });

  /* ============================================================
     Swipe gesture navigation (Home <-> Pinned)
     Hardware-accelerated, rAF-throttled touch tracking for a
     zero-lag / 120fps feel. Guarded against vertical scroll
     and non list-view screens.
     ============================================================ */
  (function initSwipeNav(){
    const SWIPE_THRESHOLD = 28;
    let startX = 0, startY = 0, currentX = 0;
    let dragging = false;
    let axisLocked = null; // 'x' | 'y' | null
    let rafId = null;
    let trackWidth = 0;
    let peekSide = null;   // 'left' | 'right' | null — which edge the peek pane is docked to
    let peekedView = null; // which view is currently painted into the peek pane
    let pendingTransitionCleanup = null; // the transitionend handler currently armed on listBody, if any
    let pendingTransitionTimer = null;   // watchdog fallback timer paired with pendingTransitionCleanup

    // transitionend bubbles up from ANY descendant transition (a pressed
    // note-card easing back, an icon button state, etc.), so a listener on
    // #listBody without a target/property check can fire on the wrong event
    // and resolve the swipe before the pane has actually finished moving.
    // Conversely, on some devices/tab-throttling situations the real event
    // can be dropped entirely, which used to leave #listBody permanently
    // translated off-screen — a black/blank screen that only a manual
    // Home/Pin tap (calling switchView directly) could recover from. Every
    // completion below is now driven through settle(), which (a) only
    // accepts the genuine transform transition on #listBody itself and
    // (b) always has a timed fallback so the view is guaranteed to resolve
    // even if that event never arrives.
    function clearPendingTransition(){
      if(pendingTransitionCleanup){
        listBody.removeEventListener('transitionend', pendingTransitionCleanup);
        pendingTransitionCleanup = null;
      }
      if(pendingTransitionTimer){
        clearTimeout(pendingTransitionTimer);
        pendingTransitionTimer = null;
      }
    }

    // Arms `fn` to run exactly once: either when #listBody's own transform
    // transition genuinely ends, or after `timeoutMs` — whichever happens
    // first. This guarantees the swipe always resolves and #listBody can
    // never be left stranded off-screen.
    function settle(fn, timeoutMs){
      clearPendingTransition();
      let done = false;
      const run = () => {
        if(done) return;
        done = true;
        clearPendingTransition();
        fn();
      };
      const onEnd = (e) => {
        if(e.target !== listBody || e.propertyName !== 'transform') return;
        run();
      };
      pendingTransitionCleanup = onEnd;
      pendingTransitionTimer = setTimeout(run, timeoutMs);
      listBody.addEventListener('transitionend', onEnd);
    }

    // Forces an immediate, transition-free snap back to the resting
    // position (translate3d(0,0,0)) and clears any in-flight drag/peek
    // state. Used whenever a view change happens outside of a normally
    // completed swipe — a nav/drawer tap, or a new touch starting while a
    // previous swipe animation was still settling.
    function settleTransform(){
      clearPendingTransition();
      if(rafId){ cancelAnimationFrame(rafId); rafId = null; }
      dragging = false;
      axisLocked = null;
      currentX = 0;
      listBody.classList.add('is-dragging');
      listBody.style.transform = 'translate3d(0,0,0)';
      listBodyPeek.classList.add('is-dragging');
      listBodyPeek.style.transform = 'translate3d(0,0,0)';
      disarmPeek();
      renderNav();
      requestAnimationFrame(() => requestAnimationFrame(() => {
        listBody.classList.remove('is-dragging');
        listBodyPeek.classList.remove('is-dragging');
      }));
    }
    resetSwipeVisual = settleTransform;

    function canSwipe(){
      return screenEditor.hidden
        && (view === 'home' || view === 'pinned')
        && !drawer.classList.contains('is-open')
        && !selectionMode;
    }

    function otherView(){
      return view === 'home' ? 'pinned' : 'home';
    }

    // Docks the peek pane to the given side and paints the adjacent view
    // into it (only once per drag) so it's ready to be revealed instantly.
    function armPeek(side){
      peekSide = side;
      const target = otherView();
      if(peekedView !== target){
        peekedView = target;
        const wasSuppressed = suppressCardAnim;
        suppressCardAnim = true;
        renderPeekGrid(target);
        suppressCardAnim = wasSuppressed;
      }
      listBodyPeek.classList.add('is-visible');
    }

    function disarmPeek(){
      listBodyPeek.classList.remove('is-visible');
      peekSide = null;
      peekedView = null;
    }

    // Keeps the bottom-nav Home/Pin highlight synced to the live drag
    // position (not just the final switchView() call), so the indicator
    // crosses over in real time alongside the screen instead of lagging
    // behind until the gesture finishes.
    function syncNavToDrag(dx){
      if(view === 'home' && dx < 0){
        const towardPinned = Math.abs(dx) >= SWIPE_THRESHOLD * 0.5;
        navHome.classList.toggle('is-active', !towardPinned);
        navPin.classList.toggle('is-active', towardPinned);
      } else if(view === 'pinned' && dx > 0){
        const towardHome = dx >= SWIPE_THRESHOLD * 0.5;
        navPin.classList.toggle('is-active', !towardHome);
        navHome.classList.toggle('is-active', towardHome);
      } else {
        renderNav();
      }
    }

    function onTouchStart(e){
      if(!canSwipe() || e.touches.length !== 1) return;
      // A previous swipe's snap animation may still be settling (its
      // transitionend hasn't fired yet) — force it to a clean resting
      // state first so this new gesture always starts from a known-good
      // transform instead of racing the old one.
      if(pendingTransitionCleanup) settleTransform();
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      currentX = 0;
      dragging = false;
      axisLocked = null;
      trackWidth = listViewport.clientWidth || 1;
    }

    function onTouchMove(e){
      if(!canSwipe() || e.touches.length !== 1) return;
      if(axisLocked === 'y') return;

      const x = e.touches[0].clientX;
      const y = e.touches[0].clientY;
      const dx = x - startX;
      const dy = y - startY;

      if(axisLocked === null){
        if(Math.abs(dx) > 5 || Math.abs(dy) > 5){
          axisLocked = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        }
        if(axisLocked === null) return;
      }
      if(axisLocked !== 'x') return;

      // Hard boundary lock (no view beyond Home/Pinned): Home cannot be
      // dragged left-to-right and Pinned cannot be dragged right-to-left.
      // Clamping fully to 0 (instead of rubber-banding) keeps the pane
      // pinned exactly in place, so no peek pane arms and no empty gap or
      // structural preview is ever exposed at that edge.
      let clamped = dx;
      if(view === 'home' && dx > 0) clamped = 0;
      if(view === 'pinned' && dx < 0) clamped = 0;

      currentX = clamped;
      dragging = true;
      if(e.cancelable) e.preventDefault();

      if(rafId) return;
      rafId = requestAnimationFrame(() => {
        listBody.classList.add('is-dragging');
        listBody.style.transform = `translate3d(${currentX}px,0,0)`;

        // Reveal the adjacent view docked right against the current pane's
        // trailing edge, moving in lockstep — no gap, real content underneath.
        if(currentX < 0 && view === 'home'){
          armPeek('right');
          listBodyPeek.classList.add('is-dragging');
          listBodyPeek.style.transform = `translate3d(${trackWidth + currentX}px,0,0)`;
        } else if(currentX > 0 && view === 'pinned'){
          armPeek('left');
          listBodyPeek.classList.add('is-dragging');
          listBodyPeek.style.transform = `translate3d(${-trackWidth + currentX}px,0,0)`;
        } else {
          disarmPeek();
        }
        syncNavToDrag(currentX);
        rafId = null;
      });
    }

    function onTouchEnd(){
      if(rafId){ cancelAnimationFrame(rafId); rafId = null; }
      if(!dragging){ axisLocked = null; disarmPeek(); return; }
      dragging = false;
      axisLocked = null;

      const dx = currentX;
      listBody.classList.remove('is-dragging'); // re-enable CSS transition
      listBodyPeek.classList.remove('is-dragging');

      const goPinned = view === 'home' && dx <= -SWIPE_THRESHOLD;
      const goHome = view === 'pinned' && dx >= SWIPE_THRESHOLD;

      if(goPinned || goHome){
        const outX = goPinned ? -trackWidth : trackWidth;
        requestAnimationFrame(() => {
          listBody.style.transform = `translate3d(${outX}px,0,0)`;
          listBodyPeek.style.transform = 'translate3d(0,0,0)';
        });

        const finish = () => {
          suppressCardAnim = true;
          switchView(goPinned ? 'pinned' : 'home');
          suppressCardAnim = false;
          // Snap both panes back to rest instantly (no transition) now that
          // the real content has swapped into #listBody.
          listBody.classList.add('is-dragging');
          listBody.style.transform = 'translate3d(0,0,0)';
          disarmPeek();
          requestAnimationFrame(() => requestAnimationFrame(() => {
            listBody.classList.remove('is-dragging');
          }));
        };
        // Timeout is comfortably longer than the .22s CSS transition so the
        // real event always wins in the normal case; the timer only fires
        // as a guaranteed recovery if that event is ever dropped.
        settle(finish, 400);
      } else {
        const restX = peekSide === 'right' ? trackWidth : -trackWidth;
        requestAnimationFrame(() => {
          listBody.style.transform = 'translate3d(0,0,0)';
          listBodyPeek.style.transform = `translate3d(${restX}px,0,0)`;
        });
        renderNav();
        settle(disarmPeek, 400);
      }
    }

    listBody.addEventListener('touchstart', onTouchStart, { passive: true });
    listBody.addEventListener('touchmove', onTouchMove, { passive: false });
    listBody.addEventListener('touchend', onTouchEnd, { passive: true });
    listBody.addEventListener('touchcancel', onTouchEnd, { passive: true });
  })();

  /* ============================================================
     Pull-to-refresh (Home, Pinned, Archive, Trash — any list view)
     Tracked independently from the horizontal swipe-nav gesture above:
     it only engages on a downward pull while already scrolled to the
     very top of the list, so it never fights horizontal Home<->Pinned
     swipes or normal vertical scrolling further down the list.
     ============================================================ */
  (function initPullToRefresh(){
    const PTR_TRIGGER = 56;   // px of pull needed (post-damping) to trigger a refresh
    const PTR_MAX = 90;       // px cap on how far the indicator is allowed to travel
    const PTR_DAMPING = 0.5;  // rubber-band resistance while pulling

    let startX = 0, startY = 0;
    let pulling = false;
    let armed = false;
    let currentPull = 0;

    function canPull(){
      return screenEditor.hidden
        && !selectionMode
        && !drawer.classList.contains('is-open')
        && listBody.scrollTop <= 0;
    }

    function resetIndicator(){
      ptrIndicator.classList.remove('is-visible', 'is-loading');
      ptrIndicator.style.transform = '';
      currentPull = 0;
      pulling = false;
    }

    function onStart(e){
      if(e.touches.length !== 1 || !canPull()){ armed = false; return; }
      armed = true;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      pulling = false;
      currentPull = 0;
    }

    function onMove(e){
      if(!armed || e.touches.length !== 1) return;
      if(listBody.scrollTop > 0){ if(pulling) resetIndicator(); armed = false; return; }

      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;

      // Vertical-only gesture: cancel on any diagonal drag, a pull that
      // drifts in from a top corner/edge, or a horizontal tab swipe — only
      // a straight-down pull is allowed to trigger a refresh.
      if(Math.abs(dx) > 24 || Math.abs(dx) > Math.abs(dy) * 0.5){
        if(pulling) resetIndicator();
        armed = false;
        return;
      }

      if(dy <= 0){
        if(pulling) resetIndicator();
        return;
      }

      pulling = true;
      currentPull = Math.min(dy * PTR_DAMPING, PTR_MAX);
      ptrIndicator.classList.add('is-visible');
      ptrIndicator.style.transform = `translate(-50%, ${currentPull}px) rotate(${currentPull * 3}deg)`;
    }

    function onEnd(){
      if(!pulling){ armed = false; return; }
      armed = false;
      if(currentPull >= PTR_TRIGGER){
        triggerRefresh();
      } else {
        resetIndicator();
      }
    }

    function triggerRefresh(){
      pulling = false;
      ptrIndicator.classList.add('is-loading');
      ptrIndicator.style.transform = 'translate(-50%, 34px)';
      // Notes already stay perfectly live via Firestore's onSnapshot listener —
      // this simply re-paints the current list and gives clear visual
      // confirmation that a refresh + sync just happened, Google Keep-style.
      setTimeout(() => {
        render();
        resetIndicator();
        showToast('Notes refreshed');
      }, 550);
    }

    listBody.addEventListener('touchstart', onStart, { passive: true });
    listBody.addEventListener('touchmove', onMove, { passive: true });
    listBody.addEventListener('touchend', onEnd, { passive: true });
    listBody.addEventListener('touchcancel', onEnd, { passive: true });
  })();

  /* ============================================================
     Back-button navigation
     A note opens on top of whichever list (Home / Pinned / Archive /
     Trash) it was opened from — back (hardware, browser, or the
     in-app arrow) hides the note and restores that exact list.
     Pinned / Archive / Trash themselves always go straight back to
     Home. At the Home root, the first back press is intercepted with
     a confirmation toast; a second press within the window allows
     the default behavior so the app/page closes.
     ============================================================ */
  (function initBackNavigation(){
    // One extra "guard" entry so the very first back press at the Home root
    // is caught by popstate instead of immediately leaving the page.
    history.pushState({ tzApp: true, screen: 'home' }, '', location.href);

    window.addEventListener('popstate', () => {
      if(!screenEditor.hidden){
        closeEditor(true, true);
        return;
      }
      if(view !== 'home'){
        switchView('home', true);
        return;
      }
      if(!backExitArmed){
        history.pushState({ tzApp: true, screen: 'home' }, '', location.href);
        backExitArmed = true;
        showToast('Press back again to exit');
        clearTimeout(backExitTimer);
        backExitTimer = setTimeout(() => { backExitArmed = false; }, 2000);
        return;
      }
      // Second press within the window: don't re-arm — allow the default
      // back action to proceed so the app/page closes.
      backExitArmed = false;
      clearTimeout(backExitTimer);
    });
  })();

  /* ============================================================
     Firebase: anonymous auth + realtime Firestore sync
     Every device/browser gets a persistent anonymous identity so
     its notes stay private to it (enforced by Firestore rules).
     onSnapshot keeps `notes` live — it fires instantly from the
     local cache (online or offline) and again once a write is
     confirmed by the server, so the UI updates the same way
     whether the device is online or offline.
     ============================================================ */
  function subscribeToNotes(){
    if(unsubscribeNotes) unsubscribeNotes();
    const q = query(notesCol, where('uid', '==', currentUid));
    unsubscribeNotes = onSnapshot(q, (snapshot) => {
      notes = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      notesReady = true;
      // Background syncs (including the local echo of the device's own
      // writes) must patch the grid in place, not replay every card's
      // entrance animation — that's what caused the periodic flicker.
      renderNoAnim();
    }, (err) => {
      console.error('Notes sync error', err);
      showToast('Sync error — check your connection');
    });
  }

  onAuthStateChanged(auth, (user) => {
    if(user){
      currentUid = user.uid;
      subscribeToNotes();
    } else {
      signInAnonymously(auth).catch((err) => {
        console.error('Sign-in failed', err);
        showToast('Could not connect — check your connection');
      });
    }
  });

  /* ============================================================
     Online / offline indicator
     Notes always save locally first (Firestore's offline cache),
     so nothing is blocked while offline — this just lets the
     person know their changes haven't reached the server yet.
     ============================================================ */
  function showSyncPill(text){
    syncPillText.textContent = text;
    syncPill.hidden = false;
    requestAnimationFrame(() => syncPill.classList.add('is-visible'));
  }
  function hideSyncPill(){
    syncPill.classList.remove('is-visible');
    setTimeout(() => { syncPill.hidden = true; }, 300);
  }
  function updateSyncPill(){
    if(navigator.onLine) hideSyncPill();
    else showSyncPill("Offline — notes are saved on this device");
  }
  window.addEventListener('online', () => {
    updateSyncPill();
    showToast('Back online — syncing your notes');
  });
  window.addEventListener('offline', () => {
    updateSyncPill();
    showToast("You're offline — changes will sync when you're back online");
  });

  /* ============================================================
     Recently Edited expiration watchdog
     Notes drop out of the carousel automatically 24h after their edit —
     this repaints the grid periodically so that happens on its own,
     without waiting for another Firestore snapshot or user action.
     ============================================================ */
  setInterval(() => {
    if(!screenEditor.hidden || (view !== 'home' && view !== 'pinned')) return;
    // Same reasoning as the snapshot handler above: this repaint must be
    // silent, not a full re-entrance of every visible card.
    const wasSuppressed = suppressCardAnim;
    suppressCardAnim = true;
    renderGrid();
    suppressCardAnim = wasSuppressed;
  }, 60 * 1000);

  /* ============================================================
     Auto-hide scrollbars
     Adds an `.is-scrolling` class to a scroll container the instant
     an active scroll is detected (wheel, touch drag, trackpad, or
     programmatic scroll), then removes it again after a short idle
     timeout once scrolling stops. The actual show/hide visuals live
     in styles.css.
     ============================================================ */
  (function initAutoHideScrollbars(){
    const SCROLL_IDLE_MS = 650;
    const containers = [listBody, editorBody, ...document.querySelectorAll('.search-modal__body, .label-modal')];
    const timers = new WeakMap();
    containers.forEach(el => {
      if(!el) return;
      el.addEventListener('scroll', () => {
        el.classList.add('is-scrolling');
        clearTimeout(timers.get(el));
        timers.set(el, setTimeout(() => el.classList.remove('is-scrolling'), SCROLL_IDLE_MS));
      }, { passive: true });
    });
  })();

  /* ============================================================
     Init
     ============================================================ */
  updateSyncPill();
  render();
})();
