import { beforeEach, describe, expect, it } from 'vitest';
import {
  PALETTE_DATA,
  buildDefaultSelectedBlocks,
  buildRememberedBlocks,
} from '../../data/paletteLoader';
import {
  clampFloatingRectPosition,
  computeDockedContextPosition,
  computeFillSliderPointerProgress,
  computeFillSliderProgress,
  resolveFillSliderSnap,
} from '../../components/canvas/FloatingToolbar';
import {
  decomposeBlockCount,
  formatCountNumber,
  formatCountPartsText,
  formatCountTooltip,
  getCountUnitParts,
} from '../../components/palette/formatCounts';
import { en } from '../../i18n/en';
import { ru } from '../../i18n/ru';
import { translate } from '../../i18n/useTranslation';
import type { MapartLayer, PixelOverride } from '../../types/mapart';
import type { MapartTab } from '../../types/store';
import {
  LOCAL_STORAGE_KEY,
  LOCAL_STORAGE_KEY_V2,
  MIGRATED_V1_TAB_ID,
  createDefaultCollapsedSections,
  createDefaultExportPreferences,
  createDefaultFloatingToolbarLayout,
  loadLocalState,
  loadLocalStateV2,
  loadProjectFromIndexedDB,
  sanitizeFloatingToolbarLayout,
  sanitizeSettings,
  saveLocalState,
  saveLocalStateV2,
  saveProjectToIndexedDB,
  type PersistedProjectRecord,
} from '../persistence';
import {
  buildEffectiveBlocks,
  createDefaultSettings,
  initializeStorePersistence,
  resetStorePersistenceForTests,
  useMapartStore,
} from '../useMapartStore';

function resetStoreToInitial(): void {
  const settings = createDefaultSettings();
  const width = settings.mapSizeX * 128;
  const height = settings.mapSizeY * 128;
  const total = width * height;
  const autoColorGroupIds = new Int16Array(total).fill(-1);
  const autoTones = new Uint8Array(total).fill(1);
  const firstGroupId = PALETTE_DATA.colorGroups[0]?.id ?? 1;
  const selectedBlocks = buildDefaultSelectedBlocks();
  const rememberedBlocks = buildRememberedBlocks();
  const overrides = new Map<number, PixelOverride>();
  const initialLayerId = 'layer_test_1';
  const initialLayer: MapartLayer = {
    id: initialLayerId,
    name: 'Слой 1',
    customName: false,
    defaultNameIndex: 1,
    kind: 'paint',
    visible: true,
    pixels: overrides,
  };
  const initialTabId = 'tab_test_1';
  const initialTab: MapartTab = {
    id: initialTabId,
    title: 'Мапарт 1',
    customTitle: false,
    mode: 'new',
    sourceImage: null,
    settings,
    selectedBlocks,
    rememberedBlocks,
    autoWidth: width,
    autoHeight: height,
    autoColorGroupIds,
    autoTones,
    renderProgress: 0,
    isRendering: false,
    lastRenderMs: 0,
    renderError: null,
    layers: [initialLayer],
    activeLayerId: initialLayerId,
    manualEditCount: 0,
    overrides,
    undoStack: [],
    redoStack: [],
    resolvedColorGroupIds: new Int16Array(total).fill(-1),
    resolvedTones: new Uint8Array(total).fill(1),
    resolvedRgba: new Uint8ClampedArray(total * 4),
    materialCounts: {
      byColorGroup: {},
      supportBlocks: 0,
      totalBlocks: 0,
      emptyPixels: total,
    },
    activeColor: { colorGroupId: firstGroupId, tone: 'normal' },
    selection: null,
    floatingPaste: null,
    highlightedColorGroupId: null,
    exportDescription: 'Created with Mappster',
    viewport: null,
    floatingToolbarLayout: createDefaultFloatingToolbarLayout(),
  };

  useMapartStore.setState({
    locale: 'ru',
    theme: 'dark',
    tabs: [initialTab],
    activeTabId: initialTabId,
    activeTabMode: 'new',
    sourceImage: null,
    settings,
    selectedBlocks,
    rememberedBlocks,
    paletteSortField: 'color',
    paletteSortDirection: 'asc',
    paletteSearch: '',
    countDisplayMode: 'items',
    customPresets: [],
    collapsedSettingsSections: createDefaultCollapsedSections(),
    leftSidebarOpen: true,
    rightSidebarOpen: true,
    rightSidebarTab: 'settings',
    exportPreferences: createDefaultExportPreferences(),
    autoWidth: width,
    autoHeight: height,
    autoColorGroupIds,
    autoTones,
    renderProgress: 0,
    isRendering: false,
    lastRenderMs: 0,
    renderError: null,
    layers: [initialLayer],
    activeLayerId: initialLayerId,
    manualEditCount: 0,
    overrides,
    undoStack: [],
    redoStack: [],
    activeTool: 'pencil',
    fillMode: 'contiguous',
    selectionMode: 'replace',
    activeColor: { colorGroupId: firstGroupId, tone: 'normal' },
    brushSize: 1,
    selection: null,
    clipboard: null,
    floatingPaste: null,
    highlightedColorGroupId: null,
    exportDescription: 'Created with Mappster',
    floatingToolbarLayout: createDefaultFloatingToolbarLayout(),
    projectHydrated: true,
    replaceConfirmModalOpen: false,
    cropperModalOpen: false,
    exportModalOpen: false,
    materialsModalOpen: false,
    mobilePanel: 'none',
  });
  useMapartStore.getState().recomputeResolved();
}

describe('useMapartStore', () => {
  beforeEach(() => {
    resetStoreToInitial();
  });

  describe('initial state & staircase tone clamping', () => {
    it('initializes as a blank 1x1 (128x128) canvas with default palette and activeColor', () => {
      const state = useMapartStore.getState();

      expect(state.settings.mapSizeX).toBe(1);
      expect(state.settings.mapSizeY).toBe(1);
      expect(state.autoWidth).toBe(128);
      expect(state.autoHeight).toBe(128);
      expect(state.autoColorGroupIds.length).toBe(128 * 128);
      expect(state.autoColorGroupIds.every((id) => id === -1)).toBe(true);
      expect(state.resolvedColorGroupIds.every((id) => id === -1)).toBe(true);
      expect(state.materialCounts.totalBlocks).toBe(0);
      expect(state.materialCounts.emptyPixels).toBe(128 * 128);

      const defaultSelected = buildDefaultSelectedBlocks();
      expect(state.selectedBlocks).toEqual(defaultSelected);
      expect(state.activeColor).toEqual({
        colorGroupId: PALETTE_DATA.colorGroups[0].id,
        tone: 'normal',
      });
    });

    it('clamps activeColor.tone when staircaseMode changes', () => {
      const store = useMapartStore.getState();
      store.setActiveColor(1, 'light');
      expect(useMapartStore.getState().activeColor.tone).toBe('light');

      store.updateSettings({ staircaseMode: 'OFF' });
      expect(useMapartStore.getState().activeColor.tone).toBe('normal');

      // Setting dark while flat stays clamped to normal
      useMapartStore.getState().setActiveColor(1, 'dark');
      expect(useMapartStore.getState().activeColor.tone).toBe('normal');

      useMapartStore.getState().updateSettings({ staircaseMode: 'FULL_DARK' });
      expect(useMapartStore.getState().activeColor.tone).toBe('dark');

      useMapartStore.getState().updateSettings({ staircaseMode: 'FULL_LIGHT' });
      expect(useMapartStore.getState().activeColor.tone).toBe('light');
    });

    it('switches extra staircaseMode to VALLEY and recomputes when moreStaircaseOptions is turned off', () => {
      const store = useMapartStore.getState();
      const groupId = PALETTE_DATA.colorGroups[0].id;
      const group = PALETTE_DATA.colorGroups[0];

      // Paint one pixel with 'normal' tone so FULL_DARK vs VALLEY changes resolvedRgba
      store.commitPixelStroke([{ index: 0, next: { kind: 'paint', colorGroupId: groupId, tone: 'normal' } }]);

      // Turning off moreStaircaseOptions while FULL_DARK is active -> switches to VALLEY and recomputes
      store.updateSettings({ moreStaircaseOptions: true, staircaseMode: 'FULL_DARK' });
      expect(useMapartStore.getState().settings.staircaseMode).toBe('FULL_DARK');
      expect(useMapartStore.getState().resolvedRgba[0]).toBe(group.tones.dark[0]);

      store.updateSettings({ moreStaircaseOptions: false });
      expect(useMapartStore.getState().settings.moreStaircaseOptions).toBe(false);
      expect(useMapartStore.getState().settings.staircaseMode).toBe('VALLEY');
      expect(useMapartStore.getState().resolvedRgba[0]).toBe(group.tones.normal[0]);

      // Turning off moreStaircaseOptions while FULL_LIGHT is active -> switches to VALLEY
      store.updateSettings({ moreStaircaseOptions: true, staircaseMode: 'FULL_LIGHT' });
      expect(useMapartStore.getState().resolvedRgba[0]).toBe(group.tones.light[0]);
      store.updateSettings({ moreStaircaseOptions: false });
      expect(useMapartStore.getState().settings.staircaseMode).toBe('VALLEY');
      expect(useMapartStore.getState().resolvedRgba[0]).toBe(group.tones.normal[0]);

      // Combined update passing both moreStaircaseOptions: false and an extra mode -> VALLEY
      store.updateSettings({ moreStaircaseOptions: false, staircaseMode: 'FULL_LIGHT' });
      expect(useMapartStore.getState().settings.staircaseMode).toBe('VALLEY');

      // Primary modes remain untouched when turning off moreStaircaseOptions
      for (const primaryMode of ['OFF', 'CLASSIC'] as const) {
        store.updateSettings({ moreStaircaseOptions: true, staircaseMode: primaryMode });
        store.updateSettings({ moreStaircaseOptions: false });
        expect(useMapartStore.getState().settings.staircaseMode).toBe(primaryMode);
      }
    });

    it('initializes red/green/blue preprocessing channels at 100 and clamps updateSettings to [0, 200]', () => {
      const initial = useMapartStore.getState().settings;
      expect(initial.red).toBe(100);
      expect(initial.green).toBe(100);
      expect(initial.blue).toBe(100);

      useMapartStore.getState().updateSettings({ red: -20, green: 300, blue: 145 });
      let next = useMapartStore.getState().settings;
      expect(next.red).toBe(0);
      expect(next.green).toBe(200);
      expect(next.blue).toBe(145);

      useMapartStore.getState().updateSettings({ red: 250, green: -1, blue: Number.NaN });
      next = useMapartStore.getState().settings;
      expect(next.red).toBe(200);
      expect(next.green).toBe(0);
      expect(next.blue).toBe(0);
    });
  });

  describe('palette selection & rememberedBlocks', () => {
    it('preserves rememberedBlocks across toggleColorGroup and disableAll/enableAll', () => {
      const sandGroup = PALETTE_DATA.colorGroups.find((g) => g.blocks.length >= 2);
      expect(sandGroup).toBeDefined();
      const groupId = sandGroup!.id;
      const alternateBlockId = sandGroup!.blocks[1].id;

      useMapartStore.getState().setBlockForColorGroup(groupId, alternateBlockId);
      expect(useMapartStore.getState().selectedBlocks[groupId]).toBe(alternateBlockId);
      expect(useMapartStore.getState().rememberedBlocks[groupId]).toBe(alternateBlockId);

      // Disable group
      useMapartStore.getState().toggleColorGroup(groupId);
      expect(useMapartStore.getState().selectedBlocks[groupId]).toBeNull();
      expect(useMapartStore.getState().rememberedBlocks[groupId]).toBe(alternateBlockId);

      // Re-enable group -> restores remembered alternateBlockId
      useMapartStore.getState().toggleColorGroup(groupId);
      expect(useMapartStore.getState().selectedBlocks[groupId]).toBe(alternateBlockId);

      // Disable all -> enable all -> still preserves alternateBlockId
      useMapartStore.getState().disableAllColorGroups();
      expect(useMapartStore.getState().selectedBlocks[groupId]).toBeNull();
      useMapartStore.getState().enableAllColorGroups();
      expect(useMapartStore.getState().selectedBlocks[groupId]).toBe(alternateBlockId);
    });

    it('ignores invalid block IDs for a color group', () => {
      const before = useMapartStore.getState().selectedBlocks[1];
      useMapartStore.getState().setBlockForColorGroup(1, 'non_existent_block_id');
      expect(useMapartStore.getState().selectedBlocks[1]).toBe(before);
    });

    it('preserves rememberedBlocks in resolved support counts when a color group is disabled', () => {
      // Group 2 (SAND) defaults to 'sand' (supportBlockMandatory=true), while 'birch_planks' is false
      const sandGroupId = 2;
      useMapartStore.getState().setBlockForColorGroup(sandGroupId, 'birch_planks');
      // Paint pixel at (10, 10) (not on row 0, so no noobline support block)
      useMapartStore.getState().commitPixelStroke([
        { index: 10 * 128 + 10, next: { kind: 'paint', colorGroupId: sandGroupId, tone: 'normal' } },
      ]);

      expect(useMapartStore.getState().materialCounts.byColorGroup[sandGroupId]).toBe(1);
      expect(useMapartStore.getState().materialCounts.supportBlocks).toBe(0);

      // Disable SAND color group -> selectedBlocks[2] becomes null, rememberedBlocks[2] stays 'birch_planks'
      useMapartStore.getState().toggleColorGroup(sandGroupId);
      const state = useMapartStore.getState();
      expect(state.selectedBlocks[sandGroupId]).toBeNull();
      expect(state.rememberedBlocks[sandGroupId]).toBe('birch_planks');
      // Support count MUST stay 0 (not jump to 1 via fallback to group.blocks[0] === 'sand')
      expect(state.materialCounts.supportBlocks).toBe(0);
      expect(state.materialCounts.totalBlocks).toBe(1);

      const effective = buildEffectiveBlocks(state.selectedBlocks, state.rememberedBlocks);
      expect(effective[sandGroupId]).toBe('birch_planks');
    });
  });

  describe('commitPixelStroke, undo & redo', () => {
    it('records minimal deltas, skips no-ops, and supports undo/redo accurately', () => {
      const idxA = 5 * 128 + 10;
      const idxB = 5 * 128 + 11;

      useMapartStore.getState().commitPixelStroke([
        { index: idxA, next: { kind: 'paint', colorGroupId: 1, tone: 'dark' } },
        { index: idxB, next: { kind: 'paint', colorGroupId: 2, tone: 'light' } },
        // Duplicate index in same stroke: last write wins
        { index: idxA, next: { kind: 'paint', colorGroupId: 4, tone: 'normal' } },
      ]);

      let state = useMapartStore.getState();
      expect(state.undoStack.length).toBe(1);
      expect(state.undoStack[0].kind).toBe('pixels');
      if (state.undoStack[0].kind === 'pixels') {
        expect(state.undoStack[0].deltas.length).toBe(2);
      }
      expect(state.redoStack.length).toBe(0);
      expect(state.resolvedColorGroupIds[idxA]).toBe(4);
      expect(state.resolvedTones[idxA]).toBe(1);
      expect(state.resolvedColorGroupIds[idxB]).toBe(2);
      expect(state.resolvedTones[idxB]).toBe(2);
      expect(state.materialCounts.byColorGroup[4]).toBe(1);
      expect(state.materialCounts.byColorGroup[2]).toBe(1);
      // Group 2 defaults to sand (supportBlockMandatory=true) under IMPORTANT mode -> 1 support block
      expect(state.materialCounts.supportBlocks).toBe(1);
      expect(state.materialCounts.totalBlocks).toBe(3);

      // No-op stroke must not push onto undoStack
      useMapartStore.getState().commitPixelStroke([
        { index: idxA, next: { kind: 'paint', colorGroupId: 4, tone: 'normal' } },
      ]);
      expect(useMapartStore.getState().undoStack.length).toBe(1);

      // Undo reverts both pixels
      useMapartStore.getState().undo();
      state = useMapartStore.getState();
      expect(state.undoStack.length).toBe(0);
      expect(state.redoStack.length).toBe(1);
      expect(state.overrides.size).toBe(0);
      expect(state.resolvedColorGroupIds[idxA]).toBe(-1);
      expect(state.resolvedColorGroupIds[idxB]).toBe(-1);

      // No-op stroke while redoStack is non-empty must NOT clear redoStack
      useMapartStore.getState().commitPixelStroke([{ index: idxA, next: undefined }]);
      expect(useMapartStore.getState().redoStack.length).toBe(1);

      // Redo restores both pixels
      useMapartStore.getState().redo();
      state = useMapartStore.getState();
      expect(state.undoStack.length).toBe(1);
      expect(state.redoStack.length).toBe(0);
      expect(state.resolvedColorGroupIds[idxA]).toBe(4);
      expect(state.resolvedColorGroupIds[idxB]).toBe(2);

      // Undo then commit a new stroke clears redoStack
      useMapartStore.getState().undo();
      useMapartStore.getState().commitPixelStroke([
        { index: idxA, next: { kind: 'paint', colorGroupId: 1, tone: 'light' } },
      ]);
      state = useMapartStore.getState();
      expect(state.redoStack.length).toBe(0);
      expect(state.resolvedColorGroupIds[idxA]).toBe(1);
      expect(state.resolvedTones[idxA]).toBe(2);
    });

    it('caps undoStack at 100 entries', () => {
      for (let i = 0; i < 105; i++) {
        useMapartStore.getState().commitPixelStroke([
          { index: i, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
        ]);
      }
      expect(useMapartStore.getState().undoStack.length).toBe(100);
    });
  });

  describe('selection: delete vs cut vs copy & interactive paste', () => {
    it('deleteSelection clears to empty WITHOUT modifying clipboard', () => {
      // Paint (0,0) and (2,2)
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 4, tone: 'dark' } },
        { index: 2 * 128 + 2, next: { kind: 'paint', colorGroupId: 2, tone: 'light' } },
      ]);

      // Copy (0,0) to populate clipboard
      useMapartStore.getState().setSelection({ x: 0, y: 0, width: 1, height: 1 });
      useMapartStore.getState().copySelection();
      const savedClipboard = useMapartStore.getState().clipboard;
      expect(savedClipboard).toEqual({
        width: 1,
        height: 1,
        pixels: [{ colorGroupId: 4, tone: 'dark' }],
      });

      // Now select (2,2) and deleteSelection -> clipboard MUST remain untouched
      useMapartStore.getState().setSelection({ x: 2, y: 2, width: 1, height: 1 });
      useMapartStore.getState().deleteSelection();

      const state = useMapartStore.getState();
      expect(state.resolvedColorGroupIds[2 * 128 + 2]).toBe(-1);
      expect(state.overrides.get(2 * 128 + 2)).toBeUndefined();
      expect(state.clipboard).toEqual(savedClipboard);

      // Undo restores deleted pixel
      useMapartStore.getState().undo();
      expect(useMapartStore.getState().resolvedColorGroupIds[2 * 128 + 2]).toBe(2);
    });

    it('cutSelection snapshots into clipboard AND clears pixels to empty', () => {
      // Paint 2x2 patch at (1,1) with bottom-right left empty
      useMapartStore.getState().commitPixelStroke([
        { index: 1 * 128 + 1, next: { kind: 'paint', colorGroupId: 1, tone: 'dark' } },
        { index: 1 * 128 + 2, next: { kind: 'paint', colorGroupId: 2, tone: 'normal' } },
        { index: 2 * 128 + 1, next: { kind: 'paint', colorGroupId: 4, tone: 'light' } },
      ]);

      useMapartStore.getState().setSelection({ x: 1, y: 1, width: 2, height: 2 });
      useMapartStore.getState().cutSelection();

      const state = useMapartStore.getState();
      expect(state.clipboard).toEqual({
        width: 2,
        height: 2,
        pixels: [
          { colorGroupId: 1, tone: 'dark' },
          { colorGroupId: 2, tone: 'normal' },
          { colorGroupId: 4, tone: 'light' },
          null,
        ],
      });
      expect(state.resolvedColorGroupIds[1 * 128 + 1]).toBe(-1);
      expect(state.resolvedColorGroupIds[1 * 128 + 2]).toBe(-1);
      expect(state.resolvedColorGroupIds[2 * 128 + 1]).toBe(-1);
      expect(state.overrides.get(1 * 128 + 1)).toBeUndefined();
    });

    it('copySelection + startPaste + moveFloatingPaste + commitFloatingPaste composites non-null pixels as one undoable stroke', () => {
      // Source 2x2 at (0,0) with (1,1) empty; existing backdrop pixel at (11,11)
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
        { index: 1, next: { kind: 'paint', colorGroupId: 2, tone: 'light' } },
        { index: 128, next: { kind: 'paint', colorGroupId: 4, tone: 'dark' } },
        { index: 11 * 128 + 11, next: { kind: 'paint', colorGroupId: 3, tone: 'normal' } },
      ]);

      const undoBeforeCopy = useMapartStore.getState().undoStack.length;
      useMapartStore.getState().setSelection({ x: 0, y: 0, width: 2, height: 2 });
      useMapartStore.getState().copySelection();
      expect(useMapartStore.getState().undoStack.length).toBe(undoBeforeCopy);

      useMapartStore.getState().startPaste();
      expect(useMapartStore.getState().floatingPaste).toMatchObject({ x: 0, y: 0 });

      useMapartStore.getState().moveFloatingPaste(10, 10);
      expect(useMapartStore.getState().floatingPaste).toMatchObject({ x: 10, y: 10 });

      useMapartStore.getState().commitFloatingPaste();

      const state = useMapartStore.getState();
      expect(state.floatingPaste).toBeNull();
      expect(state.undoStack.length).toBe(undoBeforeCopy + 1);
      expect(state.resolvedColorGroupIds[10 * 128 + 10]).toBe(1);
      expect(state.resolvedColorGroupIds[10 * 128 + 11]).toBe(2);
      expect(state.resolvedColorGroupIds[11 * 128 + 10]).toBe(4);
      // (11,11) corresponds to null in patch -> preserves underlying group 3 pixel!
      expect(state.resolvedColorGroupIds[11 * 128 + 11]).toBe(3);

      // Single undo removes entire pasted sprite while preserving (11,11)
      useMapartStore.getState().undo();
      const afterUndo = useMapartStore.getState();
      expect(afterUndo.resolvedColorGroupIds[10 * 128 + 10]).toBe(-1);
      expect(afterUndo.resolvedColorGroupIds[10 * 128 + 11]).toBe(-1);
      expect(afterUndo.resolvedColorGroupIds[11 * 128 + 10]).toBe(-1);
      expect(afterUndo.resolvedColorGroupIds[11 * 128 + 11]).toBe(3);
    });
  });

  describe('pickColorAtPixel', () => {
    it('returns false on empty or out-of-bounds pixels and picks resolved color+tone on filled pixels', () => {
      const initialActive = useMapartStore.getState().activeColor;
      expect(useMapartStore.getState().pickColorAtPixel(10, 10)).toBe(false);
      expect(useMapartStore.getState().pickColorAtPixel(-1, 0)).toBe(false);
      expect(useMapartStore.getState().pickColorAtPixel(128, 0)).toBe(false);
      expect(useMapartStore.getState().activeColor).toEqual(initialActive);

      useMapartStore.getState().commitPixelStroke([
        { index: 7 * 128 + 9, next: { kind: 'paint', colorGroupId: 4, tone: 'light' } },
      ]);

      expect(useMapartStore.getState().pickColorAtPixel(9, 7)).toBe(true);
      expect(useMapartStore.getState().activeColor).toEqual({
        colorGroupId: 4,
        tone: 'light',
      });
    });
  });

  describe('applyCropperConfig', () => {
    it('preserves overrides when dimensions stay the same and clearOverrides is false', () => {
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 4, tone: 'dark' } },
      ]);
      useMapartStore.getState().setSelection({ x: 0, y: 0, width: 4, height: 4 });

      useMapartStore.getState().applyCropperConfig({
        mapSizeX: 1,
        mapSizeY: 1,
        crop: { mode: 'FILL', zoom: 1.5, offsetX: 0.2, offsetY: -0.1 },
        backgroundFill: { kind: 'palette', colorGroupId: 1, tone: 'normal' },
        clearOverrides: false,
      });

      const state = useMapartStore.getState();
      expect(state.overrides.size).toBe(1);
      expect(state.undoStack.length).toBe(1);
      expect(state.selection?.bounds).toEqual({ x: 0, y: 0, width: 4, height: 4 });
      expect(state.settings.crop.mode).toBe('FILL');
      expect(state.resolvedColorGroupIds[0]).toBe(4);
      // Unpainted pixel picks up palette backgroundFill
      expect(state.resolvedColorGroupIds[1]).toBe(1);
    });

    it('clears overrides when clearOverrides is true with same dimensions', () => {
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 4, tone: 'dark' } },
      ]);

      useMapartStore.getState().applyCropperConfig({
        mapSizeX: 1,
        mapSizeY: 1,
        crop: { mode: 'FIT', zoom: 1, offsetX: 0, offsetY: 0 },
        backgroundFill: { kind: 'transparent' },
        clearOverrides: true,
      });

      const state = useMapartStore.getState();
      expect(state.overrides.size).toBe(0);
      expect(state.undoStack.length).toBe(0);
      expect(state.resolvedColorGroupIds[0]).toBe(-1);
    });

    it('resizes auto buffers and forces clearing overrides when map dimensions change', () => {
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 4, tone: 'dark' } },
      ]);
      useMapartStore.getState().setSelection({ x: 0, y: 0, width: 10, height: 10 });

      useMapartStore.getState().applyCropperConfig({
        mapSizeX: 2,
        mapSizeY: 1,
        crop: { mode: 'STRETCH', zoom: 1, offsetX: 0, offsetY: 0 },
        backgroundFill: { kind: 'transparent' },
        clearOverrides: false,
      });

      const state = useMapartStore.getState();
      expect(state.settings.mapSizeX).toBe(2);
      expect(state.settings.mapSizeY).toBe(1);
      expect(state.autoWidth).toBe(256);
      expect(state.autoHeight).toBe(128);
      expect(state.autoColorGroupIds.length).toBe(256 * 128);
      expect(state.resolvedColorGroupIds.length).toBe(256 * 128);
      expect(state.overrides.size).toBe(0);
      expect(state.undoStack.length).toBe(0);
      expect(state.selection).toBeNull();
    });

    it('allows crop.zoom up to 10 in updateSettings and applyCropperConfig', () => {
      useMapartStore.getState().applyCropperConfig({
        mapSizeX: 1,
        mapSizeY: 1,
        crop: { mode: 'MANUAL', zoom: 8.5, offsetX: 0, offsetY: 0 },
        backgroundFill: { kind: 'transparent' },
        clearOverrides: false,
      });
      expect(useMapartStore.getState().settings.crop.zoom).toBe(8.5);

      useMapartStore.getState().updateSettings({
        crop: { mode: 'MANUAL', zoom: 14, offsetX: 0, offsetY: 0 },
      });
      expect(useMapartStore.getState().settings.crop.zoom).toBe(10);
    });
  });

  describe('presets CRUD & JSON import/export', () => {
    it('exports and imports preset JSON with strict validation', () => {
      useMapartStore.getState().disableAllColorGroups();
      useMapartStore.getState().setBlockForColorGroup(1, 'grass_block');
      useMapartStore.getState().setBlockForColorGroup(2, 'birch_planks');

      const json = useMapartStore.getState().exportCurrentPresetJson('My Survival');
      const importResult = useMapartStore.getState().importCustomPresetJson(json);
      expect(importResult).toEqual({ ok: true });

      const presets = useMapartStore.getState().customPresets;
      expect(presets.length).toBe(1);
      expect(presets[0].name).toBe('My Survival');
      expect(presets[0].blocks[1]).toBe('grass_block');
      expect(presets[0].blocks[2]).toBe('birch_planks');
      expect(presets[0].blocks[3]).toBeNull();

      // Re-enable all, then apply imported preset
      useMapartStore.getState().enableAllColorGroups();
      useMapartStore.getState().applyPreset(presets[0]);
      expect(useMapartStore.getState().selectedBlocks[1]).toBe('grass_block');
      expect(useMapartStore.getState().selectedBlocks[2]).toBe('birch_planks');
      expect(useMapartStore.getState().selectedBlocks[3]).toBeNull();

      // Delete preset
      useMapartStore.getState().deleteCustomPreset(presets[0].id);
      expect(useMapartStore.getState().customPresets.length).toBe(0);
    });

    it('rejects malformed or invalid preset JSON', () => {
      const store = useMapartStore.getState();

      expect(store.importCustomPresetJson('{not valid json').ok).toBe(false);
      expect(store.importCustomPresetJson('[]').ok).toBe(false);
      expect(store.importCustomPresetJson(JSON.stringify({ name: '', blocks: { 1: 'grass_block' } })).ok).toBe(false);
      expect(store.importCustomPresetJson(JSON.stringify({ name: 'Empty', blocks: {} })).ok).toBe(false);
      expect(
        store.importCustomPresetJson(JSON.stringify({ name: 'BadGroup', blocks: { 9999: 'stone' } })).ok,
      ).toBe(false);
      expect(
        store.importCustomPresetJson(JSON.stringify({ name: 'WrongBlock', blocks: { 1: 'sand' } })).ok,
      ).toBe(false);
      expect(useMapartStore.getState().customPresets.length).toBe(0);
    });
  });

  describe('i18n & persistence safety', () => {
    it('maintains 100% key parity between EN and RU dictionaries and interpolates variables', () => {
      const enKeys = Object.keys(en).sort();
      const ruKeys = Object.keys(ru).sort();
      expect(ruKeys).toEqual(enKeys);

      for (const key of enKeys as Array<keyof typeof en>) {
        expect(en[key].trim().length).toBeGreaterThan(0);
        expect(ru[key].trim().length).toBeGreaterThan(0);
      }

      expect(translate('en', 'topBar.rendering', { percent: 42 })).toBe('Rendering 42%');
      expect(translate('ru', 'topBar.rendering', { percent: 42 })).toBe('Рендер 42%');
      expect(translate('en', 'cropper.totalDimensions', { w: 256, h: 128, blocks: '32,768' })).toBe(
        '256×128 px • up to 32,768 blocks',
      );
    });

    it('no-ops gracefully in Node/Vitest environments without browser storage', async () => {
      const defaults = createDefaultSettings();
      expect(loadLocalState(defaults, buildDefaultSelectedBlocks(), buildRememberedBlocks())).toBeNull();
      expect(() =>
        saveLocalState({
          locale: 'en',
          theme: 'dark',
          settings: defaults,
          selectedBlocks: buildDefaultSelectedBlocks(),
          rememberedBlocks: buildRememberedBlocks(),
          customPresets: [],
        }),
      ).not.toThrow();

      expect(await loadProjectFromIndexedDB()).toBeNull();
      await expect(saveProjectToIndexedDB({ image: null, overrides: [] })).resolves.toBeUndefined();
    });
  });

  describe('auto render result, override preservation & palette sort', () => {
    it('preserves manual overrides across applyAutoRenderResult and reverts cleanly on resetManualOverrides', () => {
      const total = 128 * 128;
      const autoIds = new Int16Array(total).fill(1);
      const autoTones = new Uint8Array(total).fill(1);
      const updatedAutoIds = new Int16Array(total).fill(2);

      // Load a source image so the tab has a live 'auto' layer, and render initial auto pixels
      useMapartStore.getState().setSourceImage(
        {
          name: 'base.png',
          width: 2,
          height: 2,
          previewUrl: 'data:image/png;base64,base',
          rgba: new Uint8ClampedArray(16),
        },
        false,
      );
      useMapartStore.getState().applyAutoRenderResult(128, 128, autoIds, autoTones, 12);

      // Paint a manual override at pixel 0 and erase pixel 1 on the 'auto' layer
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 4, tone: 'light' } },
        { index: 1, next: { kind: 'empty' } },
      ]);

      useMapartStore.getState().applyAutoRenderResult(128, 128, updatedAutoIds, autoTones, 18);
      const state = useMapartStore.getState();
      expect(state.lastRenderMs).toBe(18);
      expect(state.resolvedColorGroupIds[0]).toBe(4);
      expect(state.resolvedTones[0]).toBe(2);
      expect(state.resolvedColorGroupIds[1]).toBe(-1);
      expect(state.resolvedColorGroupIds[2]).toBe(2);

      // Stale render result with wrong dimensions is ignored safely
      useMapartStore
        .getState()
        .applyAutoRenderResult(256, 128, new Int16Array(256 * 128).fill(3), new Uint8Array(256 * 128), 99);
      expect(useMapartStore.getState().autoWidth).toBe(128);
      expect(useMapartStore.getState().lastRenderMs).toBe(18);

      // Resetting manual overrides restores underlying auto-rendered pixels
      useMapartStore.getState().resetManualOverrides();
      const afterReset = useMapartStore.getState();
      expect(afterReset.overrides.size).toBe(0);
      expect(afterReset.manualEditCount).toBe(0);
      expect(afterReset.resolvedColorGroupIds[0]).toBe(2);
      expect(afterReset.resolvedColorGroupIds[1]).toBe(2);
    });

    it('clears manual overrides, history, selection and floating paste when loading a new image while preserving clipboard', () => {
      const makeSourceImage = (name: string) => ({
        name,
        width: 2,
        height: 2,
        previewUrl: `data:image/png;base64,${name}`,
        rgba: new Uint8ClampedArray(2 * 2 * 4),
      });

      const total = 128 * 128;
      const autoIds = new Int16Array(total).fill(1);
      const autoTones = new Uint8Array(total).fill(1);

      // Load initial image and render base map
      useMapartStore.getState().setSourceImage(makeSourceImage('first.png'), false);
      useMapartStore.getState().applyAutoRenderResult(128, 128, autoIds, autoTones, 12);

      // Apply 2 manual strokes, undo 1 so both undoStack and redoStack are populated
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 4, tone: 'light' } },
      ]);
      useMapartStore.getState().commitPixelStroke([
        { index: 1, next: { kind: 'empty' } },
      ]);
      useMapartStore.getState().undo();

      // Create selection, copy to clipboard, and open floatingPaste
      useMapartStore.getState().setSelection({ x: 0, y: 0, width: 2, height: 2 });
      useMapartStore.getState().copySelection();
      const savedClipboard = useMapartStore.getState().clipboard;
      useMapartStore.getState().startPaste();

      const beforeLoad = useMapartStore.getState();
      expect(beforeLoad.overrides.size).toBe(1);
      expect(beforeLoad.undoStack.length).toBe(1);
      expect(beforeLoad.redoStack.length).toBe(1);
      expect(beforeLoad.selection).not.toBeNull();
      expect(beforeLoad.floatingPaste).not.toBeNull();
      expect(beforeLoad.resolvedColorGroupIds[0]).toBe(4);
      expect(beforeLoad.materialCounts.byColorGroup[4]).toBe(1);

      // Loading a new image must clear overrides and editing state immediately
      const secondImage = makeSourceImage('second.png');
      useMapartStore.getState().setSourceImage(secondImage, true);

      const afterLoad = useMapartStore.getState();
      expect(afterLoad.sourceImage).toBe(secondImage);
      expect(afterLoad.activeTabMode).toBe('canvas');
      expect(afterLoad.cropperModalOpen).toBe(true);
      expect(afterLoad.renderError).toBeNull();
      expect(afterLoad.overrides.size).toBe(0);
      expect(afterLoad.undoStack.length).toBe(0);
      expect(afterLoad.redoStack.length).toBe(0);
      expect(afterLoad.selection).toBeNull();
      expect(afterLoad.floatingPaste).toBeNull();
      expect(afterLoad.clipboard).toEqual(savedClipboard);
      // Resolved pixels & material counts immediately drop stale manual overrides
      expect(afterLoad.resolvedColorGroupIds[0]).toBe(1);
      expect(afterLoad.materialCounts.byColorGroup[4] ?? 0).toBe(0);

      // Undo/redo cannot resurrect overrides from the previous image
      useMapartStore.getState().undo();
      useMapartStore.getState().redo();
      expect(useMapartStore.getState().overrides.size).toBe(0);
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(1);
    });

    it('clears blank-canvas overrides and redo history on new image load, and resets layers cleanly on setSourceImage(null)', () => {
      const makeSourceImage = (name: string) => ({
        name,
        width: 2,
        height: 2,
        previewUrl: `data:image/png;base64,${name}`,
        rgba: new Uint8ClampedArray(2 * 2 * 4),
      });

      // Blank canvas with manual edits -> loading an image clears overrides and creates 1 'auto' layer
      useMapartStore.getState().commitPixelStroke([
        { index: 10, next: { kind: 'paint', colorGroupId: 2, tone: 'normal' } },
      ]);
      expect(useMapartStore.getState().materialCounts.totalBlocks).toBeGreaterThan(0);

      useMapartStore.getState().setSourceImage(makeSourceImage('from-blank.png'), true);
      let state = useMapartStore.getState();
      expect(state.layers).toHaveLength(1);
      expect(state.layers[0].kind).toBe('auto');
      expect(state.overrides.size).toBe(0);
      expect(state.resolvedColorGroupIds[10]).toBe(-1);
      expect(state.materialCounts.totalBlocks).toBe(0);
      expect(state.cropperModalOpen).toBe(true);

      // Painted then undone (overrides.size === 0, redoStack non-empty) -> new image still clears redoStack
      useMapartStore.getState().setCropperModalOpen(false);
      useMapartStore.getState().commitPixelStroke([
        { index: 11, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
      ]);
      useMapartStore.getState().undo();
      expect(useMapartStore.getState().overrides.size).toBe(0);
      expect(useMapartStore.getState().redoStack.length).toBe(1);

      const prevOverridesRef = useMapartStore.getState().overrides;
      useMapartStore.getState().setSourceImage(makeSourceImage('after-undo.png'), false);
      state = useMapartStore.getState();
      expect(state.overrides).not.toBe(prevOverridesRef);
      expect(state.redoStack.length).toBe(0);
      expect(state.cropperModalOpen).toBe(false);
      useMapartStore.getState().redo();
      expect(useMapartStore.getState().overrides.size).toBe(0);

      // setSourceImage(null) resets tab to 1 clean 'paint' layer and clears editing history/selection
      useMapartStore.getState().commitPixelStroke([
        { index: 12, next: { kind: 'paint', colorGroupId: 4, tone: 'dark' } },
      ]);
      useMapartStore.getState().setSelection({ x: 0, y: 0, width: 4, height: 4 });
      useMapartStore.getState().setSourceImage(null);
      state = useMapartStore.getState();
      expect(state.sourceImage).toBeNull();
      expect(state.layers).toHaveLength(1);
      expect(state.layers[0].kind).toBe('paint');
      expect(state.overrides.size).toBe(0);
      expect(state.manualEditCount).toBe(0);
      expect(state.undoStack).toHaveLength(0);
      expect(state.redoStack).toHaveLength(0);
      expect(state.selection).toBeNull();
      expect(state.resolvedColorGroupIds[12]).toBe(-1);
    });

    it('toggles palette sort direction sensibly when switching or repeating sort fields', () => {
      useMapartStore.getState().setPaletteSort('count');
      expect(useMapartStore.getState().paletteSortField).toBe('count');
      expect(useMapartStore.getState().paletteSortDirection).toBe('desc');

      useMapartStore.getState().setPaletteSort('count');
      expect(useMapartStore.getState().paletteSortDirection).toBe('asc');

      useMapartStore.getState().setPaletteSort('block');
      expect(useMapartStore.getState().paletteSortField).toBe('block');
      expect(useMapartStore.getState().paletteSortDirection).toBe('asc');
    });
  });

  describe('collapsible islands, version selection, count units & localStorage persistence', () => {
    it('toggles collapsible settings sections, sidebars, count mode, export prefs, and cropper versionId', () => {
      const store = useMapartStore.getState();

      expect(store.collapsedSettingsSections.staircase).toBe(false);
      store.toggleSettingsSection('staircase');
      expect(useMapartStore.getState().collapsedSettingsSections.staircase).toBe(true);
      store.setSettingsSectionCollapsed('raster', true);
      expect(useMapartStore.getState().collapsedSettingsSections.raster).toBe(true);
      store.toggleSettingsSection('staircase');
      expect(useMapartStore.getState().collapsedSettingsSections.staircase).toBe(false);

      store.setLeftSidebarOpen(false);
      store.setRightSidebarOpen(false);
      expect(useMapartStore.getState().leftSidebarOpen).toBe(false);
      expect(useMapartStore.getState().rightSidebarOpen).toBe(false);

      store.setCountDisplayMode('stacks');
      expect(useMapartStore.getState().countDisplayMode).toBe('stacks');

      store.updateExportPreferences({ format: 'nbt', layout: 'split_zip', author: 'Builder' });
      expect(useMapartStore.getState().exportPreferences).toEqual({
        format: 'nbt',
        layout: 'split_zip',
        author: 'Builder',
      });

      // Valid versionId applied via applyCropperConfig
      store.applyCropperConfig({
        mapSizeX: 1,
        mapSizeY: 1,
        crop: { mode: 'FIT', zoom: 1, offsetX: 0, offsetY: 0 },
        backgroundFill: { kind: 'transparent' },
        clearOverrides: false,
        versionId: '26.3',
      });
      expect(useMapartStore.getState().settings.versionId).toBe('26.3');

      // Invalid versionId is safely ignored
      store.applyCropperConfig({
        mapSizeX: 1,
        mapSizeY: 1,
        crop: { mode: 'FIT', zoom: 1, offsetX: 0, offsetY: 0 },
        backgroundFill: { kind: 'transparent' },
        clearOverrides: false,
        versionId: 'invalid-version',
      });
      expect(useMapartStore.getState().settings.versionId).toBe('26.3');
    });

    it('round-trips UI collapsed states, sort, count mode, and export preferences through localStorage', () => {
      const map = new Map<string, string>();
      const mockStorage = {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
          map.set(k, v);
        },
        removeItem: (k: string) => {
          map.delete(k);
        },
        clear: () => map.clear(),
        key: (i: number) => Array.from(map.keys())[i] ?? null,
        get length() {
          return map.size;
        },
      } as Storage;

      const prevWindow = (globalThis as { window?: unknown }).window;
      (globalThis as { window?: unknown }).window = { localStorage: mockStorage };
      try {
        const defaults = createDefaultSettings();
        const defSel = buildDefaultSelectedBlocks();
        const defRem = buildRememberedBlocks();

        saveLocalState({
          locale: 'en',
          theme: 'light',
          settings: { ...defaults, versionId: '26.3', red: 135, green: 80, blue: 190 },
          selectedBlocks: defSel,
          rememberedBlocks: defRem,
          customPresets: [],
          paletteSortField: 'count',
          paletteSortDirection: 'desc',
          countDisplayMode: 'shulkers',
          collapsedSettingsSections: {
            ...createDefaultCollapsedSections(),
            grid: true,
            support: true,
            preprocessing: true,
          },
          leftSidebarOpen: false,
          rightSidebarOpen: true,
          exportPreferences: {
            format: 'nbt',
            layout: 'split_zip',
            author: 'Steve',
          },
        });

        const loaded = loadLocalState(defaults, defSel, defRem);
        expect(loaded).not.toBeNull();
        expect(loaded?.settings?.versionId).toBe('26.3');
        expect(loaded?.settings?.red).toBe(135);
        expect(loaded?.settings?.green).toBe(80);
        expect(loaded?.settings?.blue).toBe(190);
        expect(loaded?.paletteSortField).toBe('count');
        expect(loaded?.paletteSortDirection).toBe('desc');
        expect(loaded?.countDisplayMode).toBe('shulkers');
        expect(loaded?.collapsedSettingsSections).toEqual({
          canvas: false,
          grid: true,
          staircase: false,
          support: true,
          raster: false,
          preprocessing: true,
        });
        expect(loaded?.leftSidebarOpen).toBe(false);
        expect(loaded?.rightSidebarOpen).toBe(true);
        expect(loaded?.exportPreferences).toEqual({
          format: 'nbt',
          layout: 'split_zip',
          author: 'Steve',
        });

        // Legacy v1 payload without new optional UI fields or red/green/blue settings still loads cleanly
        const legacySettings: Record<string, unknown> = { ...defaults };
        delete legacySettings.red;
        delete legacySettings.green;
        delete legacySettings.blue;
        mockStorage.setItem(
          LOCAL_STORAGE_KEY,
          JSON.stringify({
            version: 1,
            locale: 'ru',
            theme: 'dark',
            settings: legacySettings,
            selectedBlocks: defSel,
            rememberedBlocks: defRem,
            customPresets: [],
          }),
        );
        const legacyLoaded = loadLocalState(defaults, defSel, defRem);
        expect(legacyLoaded?.locale).toBe('ru');
        expect(legacyLoaded?.collapsedSettingsSections).toBeUndefined();
        expect(legacyLoaded?.countDisplayMode).toBeUndefined();
        expect(legacyLoaded?.settings?.red).toBe(100);
        expect(legacyLoaded?.settings?.green).toBe(100);
        expect(legacyLoaded?.settings?.blue).toBe(100);

        // Legacy persisted countDisplayMode='full' migrates cleanly to 'items'
        mockStorage.setItem(
          LOCAL_STORAGE_KEY,
          JSON.stringify({
            version: 1,
            locale: 'ru',
            theme: 'dark',
            settings: defaults,
            selectedBlocks: defSel,
            rememberedBlocks: defRem,
            customPresets: [],
            countDisplayMode: 'full',
          }),
        );
        const migratedCountMode = loadLocalState(defaults, defSel, defRem);
        expect(migratedCountMode?.countDisplayMode).toBe('items');

        // Out-of-range persisted RGB values clamp cleanly to [0, 200] and invalid values fall back to 100
        mockStorage.setItem(
          LOCAL_STORAGE_KEY,
          JSON.stringify({
            version: 1,
            locale: 'en',
            theme: 'dark',
            settings: { ...defaults, red: -40, green: 999, blue: 'invalid' },
            selectedBlocks: defSel,
            rememberedBlocks: defRem,
            customPresets: [],
            countDisplayMode: 'unknown-mode',
          }),
        );
        const clampedLoaded = loadLocalState(defaults, defSel, defRem);
        expect(clampedLoaded?.settings?.red).toBe(0);
        expect(clampedLoaded?.settings?.green).toBe(200);
        expect(clampedLoaded?.settings?.blue).toBe(100);
        expect(clampedLoaded?.countDisplayMode).toBeUndefined();

        // Stale persisted extra staircase modes normalize to VALLEY when moreStaircaseOptions is false
        for (const extraMode of ['FULL_DARK', 'FULL_LIGHT'] as const) {
          mockStorage.setItem(
            LOCAL_STORAGE_KEY,
            JSON.stringify({
              version: 1,
              locale: 'ru',
              theme: 'dark',
              settings: { ...defaults, moreStaircaseOptions: false, staircaseMode: extraMode },
              selectedBlocks: defSel,
              rememberedBlocks: defRem,
              customPresets: [],
            }),
          );
          const normalized = loadLocalState(defaults, defSel, defRem);
          expect(normalized?.settings?.staircaseMode).toBe('VALLEY');
          expect(normalized?.settings?.moreStaircaseOptions).toBe(false);

          // Preserved when moreStaircaseOptions is true
          mockStorage.setItem(
            LOCAL_STORAGE_KEY,
            JSON.stringify({
              version: 1,
              locale: 'ru',
              theme: 'dark',
              settings: { ...defaults, moreStaircaseOptions: true, staircaseMode: extraMode },
              selectedBlocks: defSel,
              rememberedBlocks: defRem,
              customPresets: [],
            }),
          );
          const preserved = loadLocalState(defaults, defSel, defRem);
          expect(preserved?.settings?.staircaseMode).toBe(extraMode);
          expect(preserved?.settings?.moreStaircaseOptions).toBe(true);
        }

        // Primary modes preserved when moreStaircaseOptions is false
        for (const primaryMode of ['OFF', 'CLASSIC'] as const) {
          mockStorage.setItem(
            LOCAL_STORAGE_KEY,
            JSON.stringify({
              version: 1,
              locale: 'ru',
              theme: 'dark',
              settings: { ...defaults, moreStaircaseOptions: false, staircaseMode: primaryMode },
              selectedBlocks: defSel,
              rememberedBlocks: defRem,
              customPresets: [],
            }),
          );
          const kept = loadLocalState(defaults, defSel, defRem);
          expect(kept?.settings?.staircaseMode).toBe(primaryMode);
        }
      } finally {
        if (prevWindow === undefined) {
          delete (globalThis as { window?: unknown }).window;
        } else {
          (globalThis as { window?: unknown }).window = prevWindow;
        }
      }
    });

    it('decomposes block counts cleanly into exact non-fractional shulkers, stacks, and pieces (RU & EN)', () => {
      for (const badOrZero of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(getCountUnitParts(badOrZero, 'items', 'ru')).toEqual([]);
        expect(getCountUnitParts(badOrZero, 'stacks', 'en')).toEqual([]);
        expect(getCountUnitParts(badOrZero, 'shulkers', 'ru')).toEqual([]);
        expect(formatCountTooltip(badOrZero, 'ru')).toBe('0');
        expect(formatCountTooltip(badOrZero, 'en')).toBe('0');
      }
      expect(formatCountNumber(Number.NaN, 'en')).toBe('0');
      expect(formatCountNumber(Number.POSITIVE_INFINITY, 'ru')).toBe('0');
      expect(formatCountPartsText([], 'ru')).toBe('0');

      // Sub-stack count (42) shows only pieces in all 3 modes
      expect(getCountUnitParts(42, 'items', 'ru')).toEqual([
        { unit: 'item', value: 42, formattedValue: '42' },
      ]);
      expect(getCountUnitParts(42, 'stacks', 'ru')).toEqual([
        { unit: 'item', value: 42, formattedValue: '42' },
      ]);
      expect(getCountUnitParts(42, 'shulkers', 'en')).toEqual([
        { unit: 'item', value: 42, formattedValue: '42' },
      ]);
      expect(formatCountTooltip(42, 'ru')).toBe('42 шт.');
      expect(formatCountTooltip(42, 'en')).toBe('42 pcs');

      // Exact stack (64) & stack + remainder (65, 146)
      expect(getCountUnitParts(64, 'stacks', 'ru')).toEqual([
        { unit: 'stack', value: 1, formattedValue: '1' },
      ]);
      expect(getCountUnitParts(65, 'stacks', 'en')).toEqual([
        { unit: 'stack', value: 1, formattedValue: '1' },
        { unit: 'item', value: 1, formattedValue: '1' },
      ]);
      expect(getCountUnitParts(146, 'stacks', 'ru')).toEqual([
        { unit: 'stack', value: 2, formattedValue: '2' },
        { unit: 'item', value: 18, formattedValue: '18' },
      ]);
      expect(getCountUnitParts(146, 'shulkers', 'en')).toEqual([
        { unit: 'stack', value: 2, formattedValue: '2' },
        { unit: 'item', value: 18, formattedValue: '18' },
      ]);
      expect(formatCountTooltip(146, 'ru')).toBe('146 шт. • 2 ст. 18 шт.');
      expect(formatCountTooltip(146, 'en')).toBe('146 pcs • 2 st 18 pcs');

      // Shulker boundary (1727, 1728, 1729 — omitting zero middle stacks!)
      expect(getCountUnitParts(1727, 'shulkers', 'ru')).toEqual([
        { unit: 'stack', value: 26, formattedValue: '26' },
        { unit: 'item', value: 63, formattedValue: '63' },
      ]);
      expect(getCountUnitParts(1728, 'shulkers', 'ru')).toEqual([
        { unit: 'shulker', value: 1, formattedValue: '1' },
      ]);
      expect(getCountUnitParts(1729, 'shulkers', 'ru')).toEqual([
        { unit: 'shulker', value: 1, formattedValue: '1' },
        { unit: 'item', value: 1, formattedValue: '1' },
      ]);
      expect(formatCountPartsText(getCountUnitParts(1729, 'shulkers', 'ru'), 'ru')).toBe(
        '1 шк. 1 шт.',
      );

      // 10 shulkers + 2 stacks + 1 item = 17,409 blocks
      const sample = 10 * 1728 + 2 * 64 + 1;
      expect(decomposeBlockCount(sample)).toEqual({
        items: 17409,
        totalStacks: 272,
        stacksRemainder: 1,
        shulkers: 10,
        shulkerStacks: 2,
        shulkerItems: 1,
      });
      expect(getCountUnitParts(sample, 'shulkers', 'ru')).toEqual([
        { unit: 'shulker', value: 10, formattedValue: '10' },
        { unit: 'stack', value: 2, formattedValue: '2' },
        { unit: 'item', value: 1, formattedValue: '1' },
      ]);
      expect(formatCountPartsText(getCountUnitParts(sample, 'shulkers', 'ru'), 'ru')).toBe(
        '10 шк. 2 ст. 1 шт.',
      );
      expect(formatCountPartsText(getCountUnitParts(sample, 'shulkers', 'en'), 'en')).toBe(
        '10 sb 2 st 1 pcs',
      );
      expect(formatCountTooltip(sample, 'en')).toBe('17,409 pcs • 272 st 1 pcs • 10 sb 2 st 1 pcs');

      // 10 shulkers + 2 stacks + 0 items (omits zero pieces)
      expect(getCountUnitParts(10 * 1728 + 2 * 64, 'shulkers', 'en')).toEqual([
        { unit: 'shulker', value: 10, formattedValue: '10' },
        { unit: 'stack', value: 2, formattedValue: '2' },
      ]);

      // Large 16x16 map count (4,194,304 = 2427 shulkers + 7 stacks + 0 items)
      expect(getCountUnitParts(4194304, 'shulkers', 'en')).toEqual([
        { unit: 'shulker', value: 2427, formattedValue: '2,427' },
        { unit: 'stack', value: 7, formattedValue: '7' },
      ]);
    });

    it('tracks tab modes, modal flags, and project hydration cleanly without StartupModal', () => {
      expect(useMapartStore.getState().activeTabMode).toBe('new');

      // Starting blank switches active tab from 'new' to 'canvas'
      useMapartStore.getState().startBlankInActiveTab();
      expect(useMapartStore.getState().activeTabMode).toBe('canvas');
      expect(useMapartStore.getState().tabs[0].mode).toBe('canvas');

      // Replace confirmation and materials modal flags toggle cleanly
      expect(useMapartStore.getState().replaceConfirmModalOpen).toBe(false);
      useMapartStore.getState().setReplaceConfirmModalOpen(true);
      expect(useMapartStore.getState().replaceConfirmModalOpen).toBe(true);
      useMapartStore.getState().setReplaceConfirmModalOpen(false);
      expect(useMapartStore.getState().replaceConfirmModalOpen).toBe(false);

      expect(useMapartStore.getState().materialsModalOpen).toBe(false);
      useMapartStore.getState().setMaterialsModalOpen(true);
      expect(useMapartStore.getState().materialsModalOpen).toBe(true);
      useMapartStore.getState().setMaterialsModalOpen(false);
      expect(useMapartStore.getState().materialsModalOpen).toBe(false);
    });

    it('clamps author to 64 chars consistently and rejects whitespace-only sliced author', () => {
      const longAuthor = 'A'.repeat(90);
      useMapartStore.getState().updateExportPreferences({ author: longAuthor });
      expect(useMapartStore.getState().exportPreferences.author).toHaveLength(64);

      const map = new Map<string, string>();
      const mockStorage = {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
          map.set(k, v);
        },
        removeItem: (k: string) => {
          map.delete(k);
        },
        clear: () => map.clear(),
        key: (i: number) => Array.from(map.keys())[i] ?? null,
        get length() {
          return map.size;
        },
      } as Storage;

      const prevWindow = (globalThis as { window?: unknown }).window;
      (globalThis as { window?: unknown }).window = { localStorage: mockStorage };
      try {
        const defaults = createDefaultSettings();
        const defSel = buildDefaultSelectedBlocks();
        const defRem = buildRememberedBlocks();
        mockStorage.setItem(
          LOCAL_STORAGE_KEY,
          JSON.stringify({
            version: 1,
            locale: 'ru',
            theme: 'dark',
            settings: defaults,
            selectedBlocks: defSel,
            rememberedBlocks: defRem,
            customPresets: [],
            exportPreferences: {
              format: 'litematic',
              layout: 'single',
              author: ' '.repeat(64) + 'hidden',
            },
          }),
        );
        const loaded = loadLocalState(defaults, defSel, defRem);
        expect(loaded?.exportPreferences?.author).toBe('Mappster');
      } finally {
        if (prevWindow === undefined) {
          delete (globalThis as { window?: unknown }).window;
        } else {
          (globalThis as { window?: unknown }).window = prevWindow;
        }
      }
    });

    it('attaches subscribe and pagehide flush before IndexedDB resolves so early UI toggles persist', async () => {
      const map = new Map<string, string>();
      const listeners = new Map<string, Set<() => void>>();
      const mockStorage = {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
          map.set(k, v);
        },
        removeItem: (k: string) => {
          map.delete(k);
        },
        clear: () => map.clear(),
        key: (i: number) => Array.from(map.keys())[i] ?? null,
        get length() {
          return map.size;
        },
      } as Storage;

      const mockWindow = {
        localStorage: mockStorage,
        addEventListener: (evt: string, fn: () => void) => {
          if (!listeners.has(evt)) listeners.set(evt, new Set());
          listeners.get(evt)?.add(fn);
        },
        removeEventListener: (evt: string, fn: () => void) => {
          listeners.get(evt)?.delete(fn);
        },
      };

      const prevWindow = (globalThis as { window?: unknown }).window;
      (globalThis as { window?: unknown }).window = mockWindow;
      resetStorePersistenceForTests();

      try {
        // Start persistence initialization (do NOT await yet — simulates user interacting before IDB resolves)
        const initPromise = initializeStorePersistence();

        // Immediate user interaction before IDB microtask finishes
        useMapartStore.getState().toggleSettingsSection('grid');
        useMapartStore.getState().setCountDisplayMode('stacks');

        // Trigger pagehide BEFORE the 120ms debounce expires
        for (const fn of listeners.get('pagehide') ?? []) {
          fn();
        }

        const raw = map.get(LOCAL_STORAGE_KEY_V2);
        expect(raw).toBeDefined();
        const parsed = JSON.parse(raw as string);
        expect(parsed.version).toBe(2);
        expect(parsed.collapsedSettingsSections.grid).toBe(true);
        expect(parsed.countDisplayMode).toBe('stacks');

        await initPromise;
        expect(useMapartStore.getState().projectHydrated).toBe(true);
      } finally {
        resetStorePersistenceForTests();
        if (prevWindow === undefined) {
          delete (globalThis as { window?: unknown }).window;
        } else {
          (globalThis as { window?: unknown }).window = prevWindow;
        }
      }
    });
  });

  describe('multi-tab workspace, flood fill, rare trim, highlight & v2 migration', () => {
    const makeImg = (name: string) => ({
      name,
      width: 2,
      height: 2,
      previewUrl: `data:image/png;base64,${name}`,
      rgba: new Uint8ClampedArray(2 * 2 * 4).fill(255),
    });

    it('isolates settings, palette, overrides, and undo history per tab while sharing clipboard', () => {
      const tab1Id = useMapartStore.getState().activeTabId;
      useMapartStore.getState().startBlankInActiveTab();
      useMapartStore.getState().updateSettings({ staircaseMode: 'OFF', versionId: '26.3' });
      useMapartStore.getState().toggleColorGroup(1);
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 4, tone: 'normal' } },
      ]);
      useMapartStore.getState().setSelection({ x: 0, y: 0, width: 1, height: 1 });
      useMapartStore.getState().copySelection();

      const tab2Id = useMapartStore.getState().createTab({ mode: 'canvas', title: 'Second Art' });
      expect(useMapartStore.getState().activeTabId).toBe(tab2Id);
      expect(useMapartStore.getState().tabs).toHaveLength(2);
      expect(useMapartStore.getState().settings.staircaseMode).toBe('VALLEY');
      expect(useMapartStore.getState().selectedBlocks[1]).not.toBeNull();
      expect(useMapartStore.getState().overrides.size).toBe(0);
      expect(useMapartStore.getState().undoStack.length).toBe(0);
      // Clipboard is shared across tabs!
      expect(useMapartStore.getState().clipboard).toEqual({
        width: 1,
        height: 1,
        pixels: [{ colorGroupId: 4, tone: 'normal' }],
      });

      // Switch back to tab 1 -> full isolated state restored
      useMapartStore.getState().switchTab(tab1Id);
      expect(useMapartStore.getState().settings.staircaseMode).toBe('OFF');
      expect(useMapartStore.getState().settings.versionId).toBe('26.3');
      expect(useMapartStore.getState().selectedBlocks[1]).toBeNull();
      expect(useMapartStore.getState().overrides.size).toBe(1);
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(4);
    });

    it('preserves customTitle on renameTab and maintains tabs.length >= 1 when closing last tab', () => {
      const tab1Id = useMapartStore.getState().activeTabId;
      useMapartStore.getState().renameTab(tab1Id, 'My Custom Mural');
      expect(useMapartStore.getState().tabs[0].title).toBe('My Custom Mural');
      expect(useMapartStore.getState().tabs[0].customTitle).toBe(true);

      // Loading an image does not overwrite user's custom title
      useMapartStore.getState().setSourceImage(makeImg('sunset.png'), false);
      expect(useMapartStore.getState().tabs[0].title).toBe('My Custom Mural');

      // Closing the only tab spawns a fresh empty 'new' tab
      useMapartStore.getState().closeTab(tab1Id);
      const state = useMapartStore.getState();
      expect(state.tabs).toHaveLength(1);
      expect(state.activeTabId).not.toBe(tab1Id);
      expect(state.activeTabMode).toBe('new');
      expect(state.sourceImage).toBeNull();
    });

    it('handles openMultipleSources for empty vs occupied tabs and tab-scoped render results', () => {
      const img1 = makeImg('alpha.png');
      const img2 = makeImg('beta.png');

      // Empty active tab receives first image, second opens in new tab without stacking Cropper
      useMapartStore.getState().openMultipleSources([img1, img2]);
      let state = useMapartStore.getState();
      expect(state.tabs).toHaveLength(2);
      expect(state.tabs[0].sourceImage).toBe(img1);
      expect(state.tabs[0].title).toBe('alpha');
      expect(state.tabs[1].sourceImage).toBe(img2);
      expect(state.tabs[1].title).toBe('beta');
      expect(state.cropperModalOpen).toBe(false);

      // Render result targeted at background tab 0 must NOT overwrite active tab 1
      const tab0Id = state.tabs[0].id;
      const tab1Id = state.tabs[1].id;
      useMapartStore.getState().switchTab(tab1Id);
      const total = 128 * 128;
      useMapartStore
        .getState()
        .applyAutoRenderResult(128, 128, new Int16Array(total).fill(4), new Uint8Array(total).fill(1), 22, tab0Id);

      state = useMapartStore.getState();
      expect(state.activeTabId).toBe(tab1Id);
      expect(state.resolvedColorGroupIds[0]).toBe(-1);
      expect(state.tabs[0].resolvedColorGroupIds[0]).toBe(4);
      expect(state.tabs[0].lastRenderMs).toBe(22);

      // Single image on occupied tab opens in new tab WITH Cropper
      const img3 = makeImg('gamma.png');
      useMapartStore.getState().openMultipleSources([img3]);
      state = useMapartStore.getState();
      expect(state.tabs).toHaveLength(3);
      expect(state.sourceImage).toBe(img3);
      expect(state.cropperModalOpen).toBe(true);
    });

    it('executes floodFillAt (contiguous & globalReplace) as a single undoable stroke', () => {
      useMapartStore.getState().startBlankInActiveTab();
      // Paint a 2x2 square of group 1 at (0,0) and an isolated pixel of group 1 at (10,10)
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
        { index: 1, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
        { index: 128, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
        { index: 129, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
        { index: 10 * 128 + 10, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
      ]);

      useMapartStore.getState().setActiveColor(4, 'light');
      const changed = useMapartStore.getState().floodFillAt(0, 0, false);
      expect(changed).toBe(true);
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(4);
      expect(useMapartStore.getState().resolvedColorGroupIds[129]).toBe(4);
      // Isolated pixel untouched in contiguous mode
      expect(useMapartStore.getState().resolvedColorGroupIds[10 * 128 + 10]).toBe(1);

      // Undo reverts entire fill in one step
      useMapartStore.getState().undo();
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(1);
      expect(useMapartStore.getState().resolvedColorGroupIds[129]).toBe(1);

      // Global replace replaces BOTH the 2x2 square and the isolated pixel
      expect(useMapartStore.getState().floodFillAt(0, 0, true)).toBe(true);
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(4);
      expect(useMapartStore.getState().resolvedColorGroupIds[10 * 128 + 10]).toBe(4);
    });

    it('respects fillMode when floodFillAt omits explicit globalReplace and preserves fillMode across tab switches', () => {
      useMapartStore.getState().startBlankInActiveTab();
      useMapartStore.getState().updateSettings({ staircaseMode: 'CLASSIC' });
      // Paint two disconnected islands of (group=1, tone=normal) plus a different tone (group=1, tone=dark)
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
        { index: 1, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
        { index: 10 * 128 + 10, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
        { index: 20 * 128 + 20, next: { kind: 'paint', colorGroupId: 1, tone: 'dark' } },
      ]);

      expect(useMapartStore.getState().fillMode).toBe('contiguous');
      useMapartStore.getState().setActiveColor(4, 'light');

      // Default fillMode ('contiguous') without 3rd arg fills only connected region
      expect(useMapartStore.getState().floodFillAt(0, 0)).toBe(true);
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(4);
      expect(useMapartStore.getState().resolvedColorGroupIds[1]).toBe(4);
      expect(useMapartStore.getState().resolvedColorGroupIds[10 * 128 + 10]).toBe(1);
      expect(useMapartStore.getState().resolvedColorGroupIds[20 * 128 + 20]).toBe(1);

      useMapartStore.getState().undo();
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(1);

      // Switching fillMode to 'global' replaces all matching color+tone pixels across the art (leaving other tones intact)
      useMapartStore.getState().setFillMode('global');
      expect(useMapartStore.getState().fillMode).toBe('global');
      expect(useMapartStore.getState().floodFillAt(0, 0)).toBe(true);
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(4);
      expect(useMapartStore.getState().resolvedColorGroupIds[1]).toBe(4);
      expect(useMapartStore.getState().resolvedColorGroupIds[10 * 128 + 10]).toBe(4);
      // Different tone (dark) of the same color group must remain untouched
      expect(useMapartStore.getState().resolvedColorGroupIds[20 * 128 + 20]).toBe(1);

      // Atomic undo reverts global fill in one step
      useMapartStore.getState().undo();
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(1);
      expect(useMapartStore.getState().resolvedColorGroupIds[10 * 128 + 10]).toBe(1);

      // Explicit globalReplace=false overrides fillMode='global' (Shift+Click invert scenario)
      expect(useMapartStore.getState().floodFillAt(0, 0, false)).toBe(true);
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(4);
      expect(useMapartStore.getState().resolvedColorGroupIds[10 * 128 + 10]).toBe(1);

      // fillMode is a global tool preference preserved across tab switches
      const tab2Id = useMapartStore.getState().createTab({ mode: 'canvas', activate: true });
      expect(useMapartStore.getState().activeTabId).toBe(tab2Id);
      expect(useMapartStore.getState().fillMode).toBe('global');
    });

    it('disables rare color groups with safeguard never to disable every enabled color', () => {
      useMapartStore.getState().disableAllColorGroups();
      useMapartStore.getState().toggleColorGroup(1);
      useMapartStore.getState().toggleColorGroup(2);
      useMapartStore.getState().toggleColorGroup(4);

      // Group 1: 2 px, Group 2: 5 px, Group 4: 12 px
      const changes: Array<{ index: number; next: PixelOverride }> = [];
      for (let i = 0; i < 2; i++) changes.push({ index: i, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } });
      for (let i = 0; i < 5; i++) changes.push({ index: 10 + i, next: { kind: 'paint', colorGroupId: 2, tone: 'normal' } });
      for (let i = 0; i < 12; i++) changes.push({ index: 30 + i, next: { kind: 'paint', colorGroupId: 4, tone: 'normal' } });
      useMapartStore.getState().commitPixelStroke(changes);

      const res1 = useMapartStore.getState().disableRareColorGroups(6);
      expect(res1).toEqual({ disabledCount: 2, skippedLast: false });
      expect(useMapartStore.getState().selectedBlocks[1]).toBeNull();
      expect(useMapartStore.getState().selectedBlocks[2]).toBeNull();
      expect(useMapartStore.getState().selectedBlocks[4]).not.toBeNull();

      // Now only Group 4 (12 px) is enabled; trying to disable < 100 keeps Group 4 enabled!
      const res2 = useMapartStore.getState().disableRareColorGroups(100);
      expect(res2).toEqual({ disabledCount: 0, skippedLast: true });
      expect(useMapartStore.getState().selectedBlocks[4]).not.toBeNull();
    });

    it('manages highlightedColorGroupId and clears highlight when loading another source image', () => {
      useMapartStore.getState().setSourceImage(makeImg('photo.png'), false);

      useMapartStore.getState().setHighlightedColorGroup(4);
      expect(useMapartStore.getState().highlightedColorGroupId).toBe(4);
      // Loading another source image clears active highlight
      useMapartStore.getState().setSourceImage(makeImg('photo2.png'), false);
      expect(useMapartStore.getState().highlightedColorGroupId).toBeNull();
    });

    it('computes and snaps draggable fill-mode slider progress cleanly within [0, 1]', () => {
      // Dragging right from 'contiguous' (trackWidth=200 => travel=100)
      expect(computeFillSliderProgress('contiguous', 0, 200)).toBe(0);
      expect(computeFillSliderProgress('contiguous', 40, 200)).toBeCloseTo(0.4);
      expect(resolveFillSliderSnap(0.4)).toBe('contiguous');
      expect(computeFillSliderProgress('contiguous', 50, 200)).toBeCloseTo(0.5);
      expect(resolveFillSliderSnap(0.5)).toBe('global');
      expect(computeFillSliderProgress('contiguous', 250, 200)).toBe(1);
      expect(computeFillSliderProgress('contiguous', -80, 200)).toBe(0);

      // Dragging left from 'global'
      expect(computeFillSliderProgress('global', 0, 200)).toBe(1);
      expect(computeFillSliderProgress('global', -60, 200)).toBeCloseTo(0.4);
      expect(resolveFillSliderSnap(0.4)).toBe('contiguous');
      expect(computeFillSliderProgress('global', -300, 200)).toBe(0);
      expect(computeFillSliderProgress('global', 50, 200)).toBe(1);

      // Invalid/zero track width safely returns resting progress
      expect(computeFillSliderProgress('contiguous', 50, 0)).toBe(0);
      expect(computeFillSliderProgress('global', -50, Number.NaN)).toBe(1);

      // Direct pointer X mapping (for dragging starting from inactive half)
      expect(computeFillSliderPointerProgress(0, 200)).toBe(0);
      expect(computeFillSliderPointerProgress(100, 200)).toBeCloseTo(0.5);
      expect(computeFillSliderPointerProgress(150, 200)).toBe(1);
      expect(computeFillSliderPointerProgress(240, 200)).toBe(1);
      expect(computeFillSliderPointerProgress(50, 0)).toBe(0);
    });

    it('clamps floating toolbar coordinates and computes docked contextual bar placement', () => {
      // In-bounds position stays unchanged
      expect(clampFloatingRectPosition(120, 240, 200, 46, 1000, 800, 10)).toEqual({
        x: 120,
        y: 240,
      });

      // Negative coordinates clamp to margin
      expect(clampFloatingRectPosition(-40, -15, 200, 46, 1000, 800, 10)).toEqual({
        x: 10,
        y: 10,
      });

      // Overflowing right/bottom clamps to workspace - box - margin
      expect(clampFloatingRectPosition(950, 790, 200, 46, 1000, 800, 10)).toEqual({
        x: 790,
        y: 744,
      });

      // Narrow workspace where box exceeds workspace width/height pins cleanly to margin
      expect(clampFloatingRectPosition(80, 60, 320, 90, 200, 70, 10)).toEqual({
        x: 10,
        y: 10,
      });

      // Invalid/non-finite inputs fall back safely without producing NaN
      expect(clampFloatingRectPosition(Number.NaN, 50, 200, 46, 1000, 800, 10)).toEqual({
        x: 10,
        y: 50,
      });
      expect(clampFloatingRectPosition(40, 60, 200, 46, 0, 0, 10)).toEqual({
        x: 40,
        y: 60,
      });

      // Docked above main pill when openUpwards = true (centered horizontally, 6px gap)
      expect(
        computeDockedContextPosition({
          mainPos: { x: 250, y: 700 },
          mainWidth: 500,
          mainHeight: 52,
          contextWidth: 260,
          contextHeight: 46,
          workspaceWidth: 1000,
          workspaceHeight: 800,
          openUpwards: true,
        }),
      ).toEqual({ x: 370, y: 648 });

      // Docked below main pill when openUpwards = false
      expect(
        computeDockedContextPosition({
          mainPos: { x: 250, y: 40 },
          mainWidth: 500,
          mainHeight: 52,
          contextWidth: 260,
          contextHeight: 46,
          workspaceWidth: 1000,
          workspaceHeight: 800,
          openUpwards: false,
        }),
      ).toEqual({ x: 370, y: 98 });

      // Clamps horizontally & vertically near workspace edges when context bar is wider than main pill
      expect(
        computeDockedContextPosition({
          mainPos: { x: 10, y: 20 },
          mainWidth: 200,
          mainHeight: 52,
          contextWidth: 300,
          contextHeight: 46,
          workspaceWidth: 1000,
          workspaceHeight: 800,
          openUpwards: true,
        }),
      ).toEqual({ x: 10, y: 10 });

      expect(
        computeDockedContextPosition({
          mainPos: { x: 790, y: 740 },
          mainWidth: 200,
          mainHeight: 52,
          contextWidth: 300,
          contextHeight: 46,
          workspaceWidth: 1000,
          workspaceHeight: 800,
          openUpwards: false,
        }),
      ).toEqual({ x: 690, y: 744 });
    });

    it('migrates localStorage v1 to v2 and round-trips multi-tab v2 state', () => {
      const map = new Map<string, string>();
      const mockStorage = {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
          map.set(k, v);
        },
        removeItem: (k: string) => {
          map.delete(k);
        },
        clear: () => map.clear(),
        key: (i: number) => Array.from(map.keys())[i] ?? null,
        get length() {
          return map.size;
        },
      } as Storage;

      const prevWindow = (globalThis as { window?: unknown }).window;
      (globalThis as { window?: unknown }).window = { localStorage: mockStorage };
      try {
        const defaults = createDefaultSettings();
        const defSel = buildDefaultSelectedBlocks();
        const defRem = buildRememberedBlocks();

        // v1 state migrates seamlessly via loadLocalStateV2
        saveLocalState({
          locale: 'en',
          theme: 'light',
          settings: { ...defaults, versionId: '26.3', mapSizeX: 2 },
          selectedBlocks: defSel,
          rememberedBlocks: defRem,
          customPresets: [],
        });

        const migrated = loadLocalStateV2(defaults, defSel, defRem);
        expect(migrated).not.toBeNull();
        expect(migrated?.migratedFromV1).toBe(true);
        expect(migrated?.tabs).toHaveLength(1);
        expect(migrated?.tabs?.[0].id).toBe(MIGRATED_V1_TAB_ID);
        expect(migrated?.tabs?.[0].settings.versionId).toBe('26.3');
        expect(migrated?.tabs?.[0].settings.mapSizeX).toBe(2);

        // Save v2 multi-tab payload and verify round-trip
        saveLocalStateV2({
          locale: 'ru',
          theme: 'dark',
          activeTabId: 'tab_b',
          tabs: [
            {
              id: 'tab_a',
              title: 'Alpha',
              customTitle: true,
              mode: 'canvas',
              settings: { ...defaults, mapSizeX: 2 },
              selectedBlocks: defSel,
              rememberedBlocks: defRem,
              exportDescription: 'Desc A',
            },
            {
              id: 'tab_b',
              title: 'Beta',
              customTitle: false,
              mode: 'new',
              settings: { ...defaults, mapSizeY: 3 },
              selectedBlocks: defSel,
              rememberedBlocks: defRem,
              exportDescription: 'Desc B',
            },
          ],
          customPresets: [],
          paletteSortField: 'count',
          paletteSortDirection: 'desc',
          countDisplayMode: 'shulkers',
          collapsedSettingsSections: createDefaultCollapsedSections(),
          leftSidebarOpen: true,
          rightSidebarOpen: false,
          exportPreferences: createDefaultExportPreferences(),
        });

        const loadedV2 = loadLocalStateV2(defaults, defSel, defRem);
        expect(loadedV2?.migratedFromV1).toBe(false);
        expect(loadedV2?.activeTabId).toBe('tab_b');
        expect(loadedV2?.tabs).toHaveLength(2);
        expect(loadedV2?.tabs?.[0].title).toBe('Alpha');
        expect(loadedV2?.tabs?.[0].settings.mapSizeX).toBe(2);
        expect(loadedV2?.tabs?.[1].settings.mapSizeY).toBe(3);
      } finally {
        if (prevWindow === undefined) {
          delete (globalThis as { window?: unknown }).window;
        } else {
          (globalThis as { window?: unknown }).window = prevWindow;
        }
      }
    });
  });

  describe('selection masks & localized editing', () => {
    it('supports replace, add, subtract, 1x1 add/subtract, full erase to null, and global selectionMode across tabs', () => {
      const store = useMapartStore.getState();
      expect(store.selectionMode).toBe('replace');

      // Initial replace selection (2x2 at 10,10)
      store.applySelectionRect({ x: 10, y: 10, width: 2, height: 2 }, 'replace');
      let sel = useMapartStore.getState().selection;
      expect(sel).not.toBeNull();
      expect(sel?.bounds).toEqual({ x: 10, y: 10, width: 2, height: 2 });
      expect(sel?.pixelCount).toBe(4);
      expect(sel?.isRectangular).toBe(true);

      // Add a 1x1 pixel at (12, 10) -> non-rectangular 5-pixel shape
      useMapartStore.getState().setSelectionMode('add');
      useMapartStore.getState().applySelectionRect({ x: 12, y: 10, width: 1, height: 1 });
      sel = useMapartStore.getState().selection;
      expect(sel?.bounds).toEqual({ x: 10, y: 10, width: 3, height: 2 });
      expect(sel?.pixelCount).toBe(5);
      expect(sel?.isRectangular).toBe(false);

      // Subtract a 1x1 pixel at (10, 10)
      useMapartStore.getState().applySelectionRect({ x: 10, y: 10, width: 1, height: 1 }, 'subtract');
      sel = useMapartStore.getState().selection;
      expect(sel?.pixelCount).toBe(4);
      expect(sel?.mask[10 * 128 + 10]).toBe(0);
      expect(sel?.mask[10 * 128 + 11]).toBe(1);
      expect(sel?.mask[10 * 128 + 12]).toBe(1);

      // Subtract covering entire bounds -> selection becomes null
      useMapartStore.getState().applySelectionRect({ x: 9, y: 9, width: 10, height: 10 }, 'subtract');
      expect(useMapartStore.getState().selection).toBeNull();

      // selectionMode is global across tab switches
      const tab2Id = useMapartStore.getState().createTab({ mode: 'canvas', activate: true });
      expect(useMapartStore.getState().activeTabId).toBe(tab2Id);
      expect(useMapartStore.getState().selectionMode).toBe('add');
    });

    it('clips pencil/eraser strokes and contiguous/global floodFill to selection while floatingPaste is NOT clipped', () => {
      const store = useMapartStore.getState();
      // Paint a 4x4 block of group 1 at (0..3, 0..3) plus an isolated pixel at (10,10)
      const initialChanges: Array<{ index: number; next: PixelOverride }> = [];
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          initialChanges.push({
            index: y * 128 + x,
            next: { kind: 'paint', colorGroupId: 1, tone: 'normal' },
          });
        }
      }
      initialChanges.push({
        index: 10 * 128 + 10,
        next: { kind: 'paint', colorGroupId: 1, tone: 'normal' },
      });
      store.commitPixelStroke(initialChanges);

      // Select only (1..2, 1..2)
      useMapartStore.getState().setSelection({ x: 1, y: 1, width: 2, height: 2 });

      // Stroke with respectSelection: true clips outside pixels (0,0) and applies inside (1,1)
      useMapartStore.getState().commitPixelStroke(
        [
          { index: 0, next: { kind: 'paint', colorGroupId: 4, tone: 'light' } },
          { index: 1 * 128 + 1, next: { kind: 'paint', colorGroupId: 4, tone: 'light' } },
        ],
        { respectSelection: true },
      );
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(1);
      expect(useMapartStore.getState().resolvedColorGroupIds[1 * 128 + 1]).toBe(4);

      // Stroke completely outside selection is a no-op and preserves redoStack
      useMapartStore.getState().undo();
      expect(useMapartStore.getState().redoStack).toHaveLength(1);
      const undoBefore = useMapartStore.getState().undoStack.length;
      useMapartStore.getState().commitPixelStroke(
        [{ index: 0, next: { kind: 'paint', colorGroupId: 4, tone: 'light' } }],
        { respectSelection: true },
      );
      expect(useMapartStore.getState().undoStack.length).toBe(undoBefore);
      expect(useMapartStore.getState().redoStack).toHaveLength(1);

      // Eraser with respectSelection: true only erases inside selection
      useMapartStore.getState().commitPixelStroke(
        [
          { index: 0, next: { kind: 'empty' } },
          { index: 1 * 128 + 1, next: { kind: 'empty' } },
        ],
        { respectSelection: true },
      );
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(1);
      expect(useMapartStore.getState().resolvedColorGroupIds[1 * 128 + 1]).toBe(-1);

      // Flood fill outside selection returns false (no-op)
      useMapartStore.getState().setActiveColor(2, 'dark');
      expect(useMapartStore.getState().floodFillAt(0, 0, false)).toBe(false);
      expect(useMapartStore.getState().floodFillAt(0, 0, true)).toBe(false);

      // Contiguous flood fill inside selection (at 2,1 which is group 1) stays within selection
      expect(useMapartStore.getState().floodFillAt(2, 1, false)).toBe(true);
      expect(useMapartStore.getState().resolvedColorGroupIds[1 * 128 + 2]).toBe(2);
      expect(useMapartStore.getState().resolvedColorGroupIds[2 * 128 + 2]).toBe(2);
      expect(useMapartStore.getState().resolvedColorGroupIds[2 * 128 + 1]).toBe(2);
      // Outside selection remains group 1
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(1);
      expect(useMapartStore.getState().resolvedColorGroupIds[1 * 128 + 3]).toBe(1);

      // Global flood fill inside selection also clips to selection (isolated 10,10 untouched)
      useMapartStore.getState().undo();
      expect(useMapartStore.getState().floodFillAt(2, 1, true)).toBe(true);
      expect(useMapartStore.getState().resolvedColorGroupIds[1 * 128 + 2]).toBe(2);
      expect(useMapartStore.getState().resolvedColorGroupIds[10 * 128 + 10]).toBe(1);
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(1);

      // Floating paste MUST NOT be clipped by active selection
      useMapartStore.getState().copySelection();
      useMapartStore.getState().startPaste();
      useMapartStore.getState().moveFloatingPaste(20, 20);
      useMapartStore.getState().commitFloatingPaste();
      // Selection is still at (1..2, 1..2), yet paste landed cleanly at (20..21, 20..21)!
      expect(useMapartStore.getState().resolvedColorGroupIds[20 * 128 + 21]).toBe(2);
      expect(useMapartStore.getState().resolvedColorGroupIds[21 * 128 + 20]).toBe(2);
      expect(useMapartStore.getState().resolvedColorGroupIds[21 * 128 + 21]).toBe(2);
    });

    it('masked copy/cut/delete on L-shaped selection leaves unselected bounding-box pixels untouched', () => {
      // Paint 2x2 square at (5..6, 5..6) with distinct color groups
      useMapartStore.getState().commitPixelStroke([
        { index: 5 * 128 + 5, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
        { index: 5 * 128 + 6, next: { kind: 'paint', colorGroupId: 2, tone: 'normal' } },
        { index: 6 * 128 + 5, next: { kind: 'paint', colorGroupId: 3, tone: 'normal' } },
        { index: 6 * 128 + 6, next: { kind: 'paint', colorGroupId: 4, tone: 'normal' } },
      ]);

      // Create L-shaped selection covering (5,5), (6,5), (5,6) — EXCLUDING (6,6)!
      useMapartStore.getState().applySelectionRect({ x: 5, y: 5, width: 2, height: 2 }, 'replace');
      useMapartStore.getState().applySelectionRect({ x: 6, y: 6, width: 1, height: 1 }, 'subtract');

      const sel = useMapartStore.getState().selection!;
      expect(sel.bounds).toEqual({ x: 5, y: 5, width: 2, height: 2 });
      expect(sel.pixelCount).toBe(3);
      expect(sel.isRectangular).toBe(false);

      // Copy -> ClipboardPatch is 2x2 with null at unselected (6,6)
      useMapartStore.getState().copySelection();
      expect(useMapartStore.getState().clipboard).toEqual({
        width: 2,
        height: 2,
        pixels: [
          { colorGroupId: 1, tone: 'normal' },
          { colorGroupId: 2, tone: 'normal' },
          { colorGroupId: 3, tone: 'normal' },
          null,
        ],
      });

      // startPaste anchors at selection.bounds.x, selection.bounds.y
      useMapartStore.getState().startPaste();
      expect(useMapartStore.getState().floatingPaste).toMatchObject({ x: 5, y: 5 });
      useMapartStore.getState().cancelFloatingPaste();

      // Cut -> clears ONLY the 3 selected pixels; unselected (6,6) stays group 4!
      useMapartStore.getState().cutSelection();
      expect(useMapartStore.getState().resolvedColorGroupIds[5 * 128 + 5]).toBe(-1);
      expect(useMapartStore.getState().resolvedColorGroupIds[5 * 128 + 6]).toBe(-1);
      expect(useMapartStore.getState().resolvedColorGroupIds[6 * 128 + 5]).toBe(-1);
      expect(useMapartStore.getState().resolvedColorGroupIds[6 * 128 + 6]).toBe(4);

      // Undo and test deleteSelection -> same masking behavior without touching clipboard
      useMapartStore.getState().undo();
      useMapartStore.getState().deleteSelection();
      expect(useMapartStore.getState().resolvedColorGroupIds[5 * 128 + 5]).toBe(-1);
      expect(useMapartStore.getState().resolvedColorGroupIds[6 * 128 + 6]).toBe(4);
    });
  });

  describe('multi-layer stack, visibility guard, strict active-layer tools & unified undo/redo', () => {
    const makeImg = (name: string) => ({
      name,
      width: 2,
      height: 2,
      previewUrl: `data:image/png;base64,${name}`,
      rgba: new Uint8ClampedArray(2 * 2 * 4).fill(255),
    });

    it('re-translates non-custom layer names on setLocale while preserving custom names', () => {
      // Blank tab starts with 'Слой 1' in 'ru'
      expect(useMapartStore.getState().layers[0].name).toBe('Слой 1');
      const l2Id = useMapartStore.getState().createLayer();
      expect(useMapartStore.getState().layers[1].name).toBe('Слой 2');
      const customId = useMapartStore.getState().createLayer({ name: 'Foreground' });
      expect(useMapartStore.getState().layers[2].name).toBe('Foreground');
      expect(useMapartStore.getState().layers[2].customName).toBe(true);

      // Also open a source tab with default 'Исходник'
      useMapartStore.getState().openSourceInNewTab(makeImg('scene.png'), false);
      expect(useMapartStore.getState().layers[0].name).toBe('Исходник');
      expect(useMapartStore.getState().layers[0].kind).toBe('auto');

      // Switch locale to 'en'
      useMapartStore.getState().setLocale('en');
      expect(useMapartStore.getState().layers[0].name).toBe('Source');
      const firstTab = useMapartStore.getState().tabs[0];
      expect(firstTab.layers[0].name).toBe('Layer 1');
      expect(firstTab.layers.find((l) => l.id === l2Id)?.name).toBe('Layer 2');
      expect(firstTab.layers.find((l) => l.id === customId)?.name).toBe('Foreground');

      // Switch back to 'ru'
      useMapartStore.getState().setLocale('ru');
      expect(useMapartStore.getState().layers[0].name).toBe('Исходник');
      expect(useMapartStore.getState().tabs[0].layers[0].name).toBe('Слой 1');
    });

    it('supports full layer lifecycle: create, delete, hide/show (with MaterialCounts), rename, reorder/move', () => {
      const baseId = useMapartStore.getState().activeLayerId;
      // Paint group 2 (sand -> mandatory support block) on base layer at (10,10)
      useMapartStore.getState().commitPixelStroke([
        { index: 10 * 128 + 10, next: { kind: 'paint', colorGroupId: 2, tone: 'normal' } },
      ]);

      // Cannot delete last layer
      expect(useMapartStore.getState().deleteLayer(baseId)).toBe(false);
      expect(useMapartStore.getState().layers).toHaveLength(1);

      // Create Layer 2 above base, paint group 4 at same (10,10) and group 1 at (11,10)
      const layer2Id = useMapartStore.getState().createLayer();
      expect(useMapartStore.getState().layers.map((l) => l.id)).toEqual([baseId, layer2Id]);
      expect(useMapartStore.getState().activeLayerId).toBe(layer2Id);

      useMapartStore.getState().commitPixelStroke([
        { index: 10 * 128 + 10, next: { kind: 'paint', colorGroupId: 4, tone: 'light' } },
        { index: 10 * 128 + 11, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
      ]);
      // Top layer overrides (10,10) to group 4; manualEditCount sums both layers (1 + 2 = 3)
      expect(useMapartStore.getState().resolvedColorGroupIds[10 * 128 + 10]).toBe(4);
      expect(useMapartStore.getState().manualEditCount).toBe(3);
      expect(useMapartStore.getState().materialCounts.byColorGroup[4]).toBe(1);
      expect(useMapartStore.getState().materialCounts.byColorGroup[2]).toBeUndefined();

      // Create Layer 3 inserted directly above active layer (base -> create inserts at index 1!)
      useMapartStore.getState().setActiveLayer(baseId);
      const layer3Id = useMapartStore.getState().createLayer({ name: 'Middle' });
      expect(useMapartStore.getState().layers.map((l) => l.id)).toEqual([baseId, layer3Id, layer2Id]);
      expect(useMapartStore.getState().activeLayerId).toBe(layer3Id);

      // Hide top layer (layer2Id) -> base layer's group 2 (with support block) reappears in resolved & MaterialCounts!
      useMapartStore.getState().toggleLayerVisibility(layer2Id);
      let state = useMapartStore.getState();
      expect(state.resolvedColorGroupIds[10 * 128 + 10]).toBe(2);
      expect(state.resolvedColorGroupIds[10 * 128 + 11]).toBe(-1);
      expect(state.materialCounts.byColorGroup[4]).toBeUndefined();
      expect(state.materialCounts.byColorGroup[2]).toBe(1);
      expect(state.materialCounts.supportBlocks).toBe(1);

      // Idempotent setLayerVisibility does not push undo entry
      const undoBeforeNoop = useMapartStore.getState().undoStack.length;
      useMapartStore.getState().setLayerVisibility(layer2Id, false);
      expect(useMapartStore.getState().undoStack.length).toBe(undoBeforeNoop);

      // Show layer2Id again
      useMapartStore.getState().setLayerVisibility(layer2Id, true);
      expect(useMapartStore.getState().resolvedColorGroupIds[10 * 128 + 10]).toBe(4);

      // Reorder: move baseId above layer2Id -> group 2 now covers group 4!
      useMapartStore.getState().moveLayerUp(baseId); // idx 0 -> 1
      useMapartStore.getState().moveLayerUp(baseId); // idx 1 -> 2 (top)
      expect(useMapartStore.getState().layers.map((l) => l.id)).toEqual([layer3Id, layer2Id, baseId]);
      expect(useMapartStore.getState().resolvedColorGroupIds[10 * 128 + 10]).toBe(2);

      // Move down & out-of-bounds reorder no-op
      const undoBeforeOob = useMapartStore.getState().undoStack.length;
      useMapartStore.getState().reorderLayer(-1, 1);
      useMapartStore.getState().reorderLayer(1, 99);
      useMapartStore.getState().reorderLayer(1, 1);
      expect(useMapartStore.getState().undoStack.length).toBe(undoBeforeOob);

      useMapartStore.getState().moveLayerDown(baseId); // idx 2 -> 1
      expect(useMapartStore.getState().layers.map((l) => l.id)).toEqual([layer3Id, baseId, layer2Id]);
      expect(useMapartStore.getState().resolvedColorGroupIds[10 * 128 + 10]).toBe(4);

      // Rename layer trims, sets customName, ignores empty & unchanged
      const undoBeforeRename = useMapartStore.getState().undoStack.length;
      useMapartStore.getState().renameLayer(layer3Id, '   ');
      useMapartStore.getState().renameLayer(layer3Id, 'Middle');
      expect(useMapartStore.getState().undoStack.length).toBe(undoBeforeRename);

      useMapartStore.getState().renameLayer(layer3Id, '  Highlights  ');
      expect(useMapartStore.getState().layers[0].name).toBe('Highlights');
      expect(useMapartStore.getState().layers[0].customName).toBe(true);

      // Delete top active layer -> activates index idx - 1
      useMapartStore.getState().setActiveLayer(layer2Id);
      expect(useMapartStore.getState().deleteLayer(layer2Id)).toBe(true);
      expect(useMapartStore.getState().layers.map((l) => l.id)).toEqual([layer3Id, baseId]);
      expect(useMapartStore.getState().activeLayerId).toBe(baseId);
      expect(useMapartStore.getState().resolvedColorGroupIds[10 * 128 + 10]).toBe(2);
    });

    it('blocks all editing and pixel-reading actions when active layer is hidden', () => {
      const layerId = useMapartStore.getState().activeLayerId;
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 4, tone: 'light' } },
        { index: 1, next: { kind: 'paint', colorGroupId: 2, tone: 'normal' } },
      ]);
      // Populate clipboard & floatingPaste while visible
      useMapartStore.getState().setSelection({ x: 0, y: 0, width: 1, height: 1 });
      useMapartStore.getState().copySelection();
      const savedClipboard = useMapartStore.getState().clipboard;
      useMapartStore.getState().startPaste();
      useMapartStore.getState().moveFloatingPaste(5, 5);
      useMapartStore.getState().setSelection({ x: 1, y: 0, width: 1, height: 1 });
      useMapartStore.getState().setActiveColor(1, 'normal');

      // Hide active layer
      useMapartStore.getState().setLayerVisibility(layerId, false);
      const undoBefore = useMapartStore.getState().undoStack.length;

      // 1. commitPixelStroke -> no-op
      useMapartStore.getState().commitPixelStroke([
        { index: 2, next: { kind: 'paint', colorGroupId: 3, tone: 'normal' } },
      ]);
      // 2. floodFillAt -> false
      expect(useMapartStore.getState().floodFillAt(0, 0, false)).toBe(false);
      // 3. deleteSelection -> no-op
      useMapartStore.getState().deleteSelection();
      // 4. cutSelection -> no-op (does not overwrite clipboard or clear pixel)
      useMapartStore.getState().cutSelection();
      // 5. copySelection -> no-op (does not overwrite clipboard)
      useMapartStore.getState().copySelection();
      // 6. commitFloatingPaste -> no-op (keeps floatingPaste open, paints nothing)
      useMapartStore.getState().commitFloatingPaste();
      // 7. pickColorAtPixel -> false (does not change activeColor)
      expect(useMapartStore.getState().pickColorAtPixel(0, 0)).toBe(false);

      const state = useMapartStore.getState();
      expect(state.undoStack.length).toBe(undoBefore);
      expect(state.overrides.get(0)).toEqual({ kind: 'paint', colorGroupId: 4, tone: 'light' });
      expect(state.overrides.get(1)).toEqual({ kind: 'paint', colorGroupId: 2, tone: 'normal' });
      expect(state.overrides.get(2)).toBeUndefined();
      expect(state.overrides.get(5 * 128 + 5)).toBeUndefined();
      expect(state.clipboard).toEqual(savedClipboard);
      expect(state.floatingPaste).not.toBeNull();
      expect(state.activeColor).toEqual({ colorGroupId: 1, tone: 'normal' });
    });

    it('duplicates paint layers independently and bakes auto layers into paint layers (max 1 auto layer)', () => {
      const total = 128 * 128;
      const autoIds = new Int16Array(total).fill(-1);
      autoIds[0] = 1;
      autoIds[1] = 2;
      const autoTones = new Uint8Array(total).fill(1);
      autoTones[1] = 2; // light

      useMapartStore.getState().setSourceImage(makeImg('photo.png'), false);
      useMapartStore.getState().applyAutoRenderResult(128, 128, autoIds, autoTones, 10);
      const autoLayerId = useMapartStore.getState().activeLayerId;

      // Duplicate 'auto' layer -> baked 'paint' layer with Russian copy suffix
      const dupAutoId = useMapartStore.getState().duplicateLayer(autoLayerId);
      expect(dupAutoId).not.toBeNull();
      let state = useMapartStore.getState();
      expect(state.layers).toHaveLength(2);
      expect(state.layers[0].kind).toBe('auto');
      expect(state.layers[1].id).toBe(dupAutoId);
      expect(state.layers[1].kind).toBe('paint');
      expect(state.layers[1].name).toBe('Исходник (копия)');
      expect(state.layers[1].customName).toBe(true);
      expect(state.layers[1].pixels.size).toBe(2);
      expect(state.layers[1].pixels.get(0)).toEqual({ kind: 'paint', colorGroupId: 1, tone: 'normal' });
      expect(state.layers[1].pixels.get(1)).toEqual({ kind: 'paint', colorGroupId: 2, tone: 'light' });

      // Subsequent auto re-render updates only the original 'auto' layer, NOT the baked copy
      const newAutoIds = new Int16Array(total).fill(-1);
      newAutoIds[0] = 4;
      useMapartStore.getState().applyAutoRenderResult(128, 128, newAutoIds, autoTones, 12);
      expect(useMapartStore.getState().layers[1].pixels.get(0)).toEqual({
        kind: 'paint',
        colorGroupId: 1,
        tone: 'normal',
      });

      // Duplicate 'paint' layer in English locale -> independent clone
      useMapartStore.getState().setLocale('en');
      const dupPaintId = useMapartStore.getState().duplicateLayer(dupAutoId!);
      expect(dupPaintId).not.toBeNull();
      state = useMapartStore.getState();
      expect(state.layers[2].name).toBe('Исходник (копия) (copy)');
      // Editing top duplicate does not mutate source paint layer
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 3, tone: 'dark' } },
      ]);
      expect(useMapartStore.getState().layers[1].pixels.get(0)?.kind).toBe('paint');
      expect(useMapartStore.getState().layers[1].pixels.get(0)).toEqual({
        kind: 'paint',
        colorGroupId: 1,
        tone: 'normal',
      });
      expect(useMapartStore.getState().layers[2].pixels.get(0)).toEqual({
        kind: 'paint',
        colorGroupId: 3,
        tone: 'dark',
      });
    });

    it('merges layers down cleanly for paint->paint, paint->auto, and auto->paint', () => {
      // 1. paint -> paint
      const p1Id = useMapartStore.getState().activeLayerId;
      expect(useMapartStore.getState().mergeLayerDown(p1Id)).toBe(false); // bottom layer cannot merge down
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
        { index: 1, next: { kind: 'paint', colorGroupId: 2, tone: 'normal' } },
      ]);
      const p2Id = useMapartStore.getState().createLayer();
      useMapartStore.getState().commitPixelStroke([
        { index: 1, next: { kind: 'paint', colorGroupId: 4, tone: 'light' } },
        { index: 2, next: { kind: 'paint', colorGroupId: 3, tone: 'dark' } },
      ]);
      expect(useMapartStore.getState().mergeLayerDown(p2Id)).toBe(true);
      let state = useMapartStore.getState();
      expect(state.layers).toHaveLength(1);
      expect(state.activeLayerId).toBe(p1Id);
      expect(state.layers[0].pixels.get(0)).toEqual({ kind: 'paint', colorGroupId: 1, tone: 'normal' });
      expect(state.layers[0].pixels.get(1)).toEqual({ kind: 'paint', colorGroupId: 4, tone: 'light' });
      expect(state.layers[0].pixels.get(2)).toEqual({ kind: 'paint', colorGroupId: 3, tone: 'dark' });

      // 2. paint -> auto (preserves 'auto' kind and live auto updates where top was transparent)
      const total = 128 * 128;
      const autoIds = new Int16Array(total).fill(-1);
      autoIds[0] = 1;
      autoIds[1] = 2;
      const autoTones = new Uint8Array(total).fill(1);
      useMapartStore.getState().setSourceImage(makeImg('a.png'), false);
      useMapartStore.getState().applyAutoRenderResult(128, 128, autoIds, autoTones, 8);
      const autoId = useMapartStore.getState().activeLayerId;
      const topPaintId = useMapartStore.getState().createLayer();
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 4, tone: 'dark' } },
      ]);
      expect(useMapartStore.getState().mergeLayerDown(topPaintId)).toBe(true);
      state = useMapartStore.getState();
      expect(state.layers).toHaveLength(1);
      expect(state.layers[0].id).toBe(autoId);
      expect(state.layers[0].kind).toBe('auto');
      expect(state.resolvedColorGroupIds[0]).toBe(4);
      expect(state.resolvedColorGroupIds[1]).toBe(2);
      // Live auto update still updates transparent pixel 1!
      const autoIds2 = new Int16Array(total).fill(-1);
      autoIds2[0] = 3;
      autoIds2[1] = 3;
      useMapartStore.getState().applyAutoRenderResult(128, 128, autoIds2, autoTones, 9);
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(4);
      expect(useMapartStore.getState().resolvedColorGroupIds[1]).toBe(3);

      // 3. auto -> paint (bakes non-empty auto pixels onto lower paint, lets paint show through auto holes)
      // Erase pixel 1 on auto layer so lower paint shows through
      useMapartStore.getState().commitPixelStroke([{ index: 1, next: { kind: 'empty' } }]);
      const lowerPaintId = useMapartStore.getState().createLayer();
      useMapartStore.getState().commitPixelStroke([
        { index: 1, next: { kind: 'paint', colorGroupId: 2, tone: 'light' } },
        { index: 5, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
      ]);
      // Move lowerPaint below auto so stack is [lowerPaint, auto]
      useMapartStore.getState().moveLayerDown(lowerPaintId);
      expect(useMapartStore.getState().layers.map((l) => l.id)).toEqual([lowerPaintId, autoId]);

      expect(useMapartStore.getState().mergeLayerDown(autoId)).toBe(true);
      state = useMapartStore.getState();
      expect(state.layers).toHaveLength(1);
      expect(state.layers[0].id).toBe(lowerPaintId);
      expect(state.layers[0].kind).toBe('paint');
      expect(state.resolvedColorGroupIds[0]).toBe(4); // baked from auto override
      expect(state.resolvedColorGroupIds[1]).toBe(2); // lower paint survived auto empty hole!
      expect(state.resolvedColorGroupIds[5]).toBe(1); // lower paint survived transparent auto pixel!
      // Subsequent auto render must NOT resurface removed auto layer
      const autoIds3 = new Int16Array(total).fill(4);
      useMapartStore.getState().applyAutoRenderResult(128, 128, autoIds3, autoTones, 11);
      expect(useMapartStore.getState().resolvedColorGroupIds[10]).toBe(-1);
    });

    it('enforces strict active-layer isolation for floodFillAt and pickColorAtPixel across stacked layers', () => {
      // Bottom layer has group 1 at (0,0) and (1,0)
      const bottomId = useMapartStore.getState().activeLayerId;
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
        { index: 1, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
      ]);

      // Set a palette backgroundFill to prove pickColorAtPixel / floodFill ignore backgroundFill too
      useMapartStore.getState().updateSettings({
        backgroundFill: { kind: 'palette', colorGroupId: 2, tone: 'normal' },
      });

      // Top layer is completely transparent except group 4 at (2,0)
      const topId = useMapartStore.getState().createLayer();
      useMapartStore.getState().commitPixelStroke([
        { index: 2, next: { kind: 'paint', colorGroupId: 4, tone: 'light' } },
      ]);

      // Eyedropper on top layer at (0,0) MUST return false (pixel is only on bottom layer!)
      expect(useMapartStore.getState().pickColorAtPixel(0, 0)).toBe(false);
      // Eyedropper on top layer at (5,5) (backgroundFill only) MUST return false
      expect(useMapartStore.getState().pickColorAtPixel(5, 5)).toBe(false);
      // Eyedropper on top layer at (2,0) succeeds
      expect(useMapartStore.getState().pickColorAtPixel(2, 0)).toBe(true);
      expect(useMapartStore.getState().activeColor).toEqual({ colorGroupId: 4, tone: 'light' });

      // Switch to bottom layer -> eyedropper at (0,0) picks group 1, at (2,0) returns false
      useMapartStore.getState().setActiveLayer(bottomId);
      expect(useMapartStore.getState().pickColorAtPixel(2, 0)).toBe(false);
      expect(useMapartStore.getState().pickColorAtPixel(0, 0)).toBe(true);
      expect(useMapartStore.getState().activeColor).toEqual({ colorGroupId: 1, tone: 'normal' });

      // Flood fill on bottom layer at (0,0) with group 3 fills (0,0) and (1,0) and does NOT touch top layer
      useMapartStore.getState().setActiveColor(3, 'dark');
      expect(useMapartStore.getState().floodFillAt(0, 0, false)).toBe(true);
      expect(useMapartStore.getState().layers.find((l) => l.id === bottomId)?.pixels.get(0)).toEqual({
        kind: 'paint',
        colorGroupId: 3,
        tone: 'dark',
      });
      expect(useMapartStore.getState().layers.find((l) => l.id === topId)?.pixels.size).toBe(1);
    });

    it('supports unified interleaved Undo/Redo across pixel edits and layer structural operations, plus resetManualOverrides across all layers', () => {
      const l1Id = useMapartStore.getState().activeLayerId;

      // Step 1: paint pixel 0 on L1
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
      ]);
      // Step 2: create L2
      const l2Id = useMapartStore.getState().createLayer({ name: 'Overlay' });
      // Step 3: paint pixel 0 on L2 (covers L1)
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 4, tone: 'light' } },
      ]);
      // Step 4: hide L2
      useMapartStore.getState().toggleLayerVisibility(l2Id);
      // Step 5: switch active layer to L1 (non-undoable) and paint pixel 1 on L1
      useMapartStore.getState().setActiveLayer(l1Id);
      useMapartStore.getState().commitPixelStroke([
        { index: 1, next: { kind: 'paint', colorGroupId: 2, tone: 'dark' } },
      ]);
      // Switch active layer back to L2 (non-undoable) BEFORE undoing L1's stroke!
      useMapartStore.getState().setActiveLayer(l2Id);

      expect(useMapartStore.getState().undoStack).toHaveLength(5);
      expect(useMapartStore.getState().manualEditCount).toBe(3);

      // Undo Step 5 (pixel edit on L1 even though L2 is currently active!)
      useMapartStore.getState().undo();
      expect(useMapartStore.getState().activeLayerId).toBe(l2Id);
      expect(useMapartStore.getState().resolvedColorGroupIds[1]).toBe(-1);
      expect(useMapartStore.getState().manualEditCount).toBe(2);

      // Undo Step 4 (unhides L2)
      useMapartStore.getState().undo();
      expect(useMapartStore.getState().layers.find((l) => l.id === l2Id)?.visible).toBe(true);
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(4);

      // Undo Step 3 (removes pixel 0 from L2 -> reveals L1's group 1)
      useMapartStore.getState().undo();
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(1);
      expect(useMapartStore.getState().manualEditCount).toBe(1);

      // Undo Step 2 (removes L2 -> back to single layer L1)
      useMapartStore.getState().undo();
      expect(useMapartStore.getState().layers).toHaveLength(1);
      expect(useMapartStore.getState().activeLayerId).toBe(l1Id);

      // Undo Step 1 (clears pixel 0 on L1)
      useMapartStore.getState().undo();
      expect(useMapartStore.getState().manualEditCount).toBe(0);
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(-1);

      // Redo all 5 steps back to exact state!
      for (let i = 0; i < 5; i++) {
        useMapartStore.getState().redo();
      }
      expect(useMapartStore.getState().layers).toHaveLength(2);
      expect(useMapartStore.getState().layers[1].visible).toBe(false);
      expect(useMapartStore.getState().manualEditCount).toBe(3);
      expect(useMapartStore.getState().resolvedColorGroupIds[0]).toBe(1);
      expect(useMapartStore.getState().resolvedColorGroupIds[1]).toBe(2);

      // resetManualOverrides clears pixels across ALL layers while preserving layer stack structure
      useMapartStore.getState().resetManualOverrides();
      const afterReset = useMapartStore.getState();
      expect(afterReset.layers).toHaveLength(2);
      expect(afterReset.layers[0].pixels.size).toBe(0);
      expect(afterReset.layers[1].pixels.size).toBe(0);
      expect(afterReset.manualEditCount).toBe(0);
      expect(afterReset.overrides.size).toBe(0);
      expect(afterReset.undoStack).toHaveLength(0);
      expect(afterReset.redoStack).toHaveLength(0);
    });

    it('persists rightSidebarTab in localStorage v2 and migrates legacy importProjectTabs & IndexedDB records', async () => {
      const defaults = createDefaultSettings();
      const defSel = buildDefaultSelectedBlocks();
      const defRem = buildRememberedBlocks();

      // 1. importProjectTabs legacy migration (overrides only, no layers)
      useMapartStore.getState().importProjectTabs(
        [
          {
            title: 'Legacy Blank',
            customTitle: true,
            mode: 'canvas',
            sourceImage: null,
            settings: defaults,
            selectedBlocks: defSel,
            rememberedBlocks: defRem,
            overrides: [
              [3, { kind: 'paint', colorGroupId: 4, tone: 'light' }],
              [4, { kind: 'empty' }],
            ],
          },
          {
            title: 'Legacy Image',
            customTitle: true,
            mode: 'canvas',
            sourceImage: makeImg('legacy.png'),
            settings: defaults,
            selectedBlocks: defSel,
            rememberedBlocks: defRem,
            overrides: [
              [0, { kind: 'paint', colorGroupId: 1, tone: 'normal' }],
              [1, { kind: 'empty' }],
            ],
          },
        ],
        { replaceWorkspace: true },
      );

      let state = useMapartStore.getState();
      expect(state.tabs).toHaveLength(2);
      // Tab 0 (blank): 1 'paint' layer with empty tombstone stripped
      expect(state.tabs[0].layers).toHaveLength(1);
      expect(state.tabs[0].layers[0].kind).toBe('paint');
      expect(state.tabs[0].layers[0].pixels.size).toBe(1);
      expect(state.tabs[0].layers[0].pixels.get(3)).toEqual({
        kind: 'paint',
        colorGroupId: 4,
        tone: 'light',
      });
      // Tab 1 (image): 1 'auto' layer keeping both paint & empty overrides
      expect(state.tabs[1].layers).toHaveLength(1);
      expect(state.tabs[1].layers[0].kind).toBe('auto');
      expect(state.tabs[1].layers[0].pixels.size).toBe(2);
      expect(state.tabs[1].layers[0].pixels.get(1)).toEqual({ kind: 'empty' });

      // 2. rightSidebarTab persistence + IndexedDB legacy & multi-layer hydration
      const localMap = new Map<string, string>();
      const mockStorage = {
        getItem: (k: string) => localMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          localMap.set(k, v);
        },
        removeItem: (k: string) => {
          localMap.delete(k);
        },
        clear: () => localMap.clear(),
        key: (i: number) => Array.from(localMap.keys())[i] ?? null,
        get length() {
          return localMap.size;
        },
      } as Storage;

      const idbStore = new Map<string, unknown>();
      idbStore.set('tab:tab_legacy_idb', {
        version: 1,
        updatedAt: Date.now(),
        image: null,
        overrides: [[7, { kind: 'paint', colorGroupId: 2, tone: 'dark' }]],
      } satisfies PersistedProjectRecord);
      idbStore.set('tab:tab_multi_idb', {
        version: 1,
        updatedAt: Date.now(),
        image: null,
        overrides: [],
        layers: [
          {
            id: 'l_bottom',
            name: 'Base',
            customName: true,
            kind: 'paint',
            visible: true,
            pixels: [[0, { kind: 'paint', colorGroupId: 1, tone: 'normal' }]],
          },
          {
            id: 'l_top',
            name: 'Top',
            customName: true,
            kind: 'paint',
            visible: false,
            pixels: [[1, { kind: 'paint', colorGroupId: 4, tone: 'light' }]],
          },
        ],
        activeLayerId: 'l_bottom',
      } satisfies PersistedProjectRecord);

      const mockIndexedDB = {
        open: () => {
          const req: Record<string, unknown> = {};
          queueMicrotask(() => {
            const db = {
              objectStoreNames: { contains: () => true },
              createObjectStore: () => ({}),
              close: () => {},
              transaction: () => {
                const tx: Record<string, unknown> = {};
                return {
                  objectStore: () => ({
                    get: (key: string) => {
                      const getReq: Record<string, unknown> = {};
                      queueMicrotask(() => {
                        getReq.result = idbStore.get(key);
                        (getReq.onsuccess as (() => void) | undefined)?.();
                        (tx.oncomplete as (() => void) | undefined)?.();
                      });
                      return getReq;
                    },
                    put: (val: unknown, key: string) => {
                      idbStore.set(key, val);
                      queueMicrotask(() => {
                        (tx.oncomplete as (() => void) | undefined)?.();
                      });
                    },
                    delete: (key: string) => {
                      idbStore.delete(key);
                      queueMicrotask(() => {
                        (tx.oncomplete as (() => void) | undefined)?.();
                      });
                    },
                  }),
                  set oncomplete(fn: () => void) {
                    tx.oncomplete = fn;
                  },
                  set onerror(fn: () => void) {
                    tx.onerror = fn;
                  },
                  set onabort(fn: () => void) {
                    tx.onabort = fn;
                  },
                };
              },
            };
            req.result = db;
            (req.onsuccess as (() => void) | undefined)?.();
          });
          return req;
        },
      };

      const prevWindow = (globalThis as { window?: unknown }).window;
      const prevIdb = (globalThis as { indexedDB?: unknown }).indexedDB;
      (globalThis as { window?: unknown }).window = { localStorage: mockStorage };
      (globalThis as { indexedDB?: unknown }).indexedDB = mockIndexedDB;
      resetStorePersistenceForTests();

      try {
        saveLocalStateV2({
          locale: 'en',
          theme: 'dark',
          activeTabId: 'tab_multi_idb',
          rightSidebarTab: 'layers',
          tabs: [
            {
              id: 'tab_legacy_idb',
              title: 'Legacy IDB',
              customTitle: true,
              mode: 'canvas',
              settings: defaults,
              selectedBlocks: defSel,
              rememberedBlocks: defRem,
              exportDescription: '',
            },
            {
              id: 'tab_multi_idb',
              title: 'Multi IDB',
              customTitle: true,
              mode: 'canvas',
              settings: defaults,
              selectedBlocks: defSel,
              rememberedBlocks: defRem,
              exportDescription: '',
            },
          ],
          customPresets: [],
        });

        await initializeStorePersistence();

        state = useMapartStore.getState();
        expect(state.rightSidebarTab).toBe('layers');
        expect(state.tabs).toHaveLength(2);

        // Legacy IDB tab migrated to 1 'paint' layer with pixel 7
        const legacyTab = state.tabs.find((t) => t.id === 'tab_legacy_idb')!;
        expect(legacyTab.layers).toHaveLength(1);
        expect(legacyTab.layers[0].kind).toBe('paint');
        expect(legacyTab.layers[0].name).toBe('Layer 1');
        expect(legacyTab.layers[0].pixels.get(7)).toEqual({
          kind: 'paint',
          colorGroupId: 2,
          tone: 'dark',
        });
        expect(legacyTab.resolvedColorGroupIds[7]).toBe(2);

        // Multi-layer IDB tab restored both layers, visibility, pixels, activeLayerId, and resolved output
        const multiTab = state.tabs.find((t) => t.id === 'tab_multi_idb')!;
        expect(multiTab.layers).toHaveLength(2);
        expect(multiTab.activeLayerId).toBe('l_bottom');
        expect(multiTab.layers[0].name).toBe('Base');
        expect(multiTab.layers[1].name).toBe('Top');
        expect(multiTab.layers[1].visible).toBe(false);
        expect(multiTab.manualEditCount).toBe(2);
        expect(multiTab.resolvedColorGroupIds[0]).toBe(1);
        // Pixel 1 is on hidden top layer -> excluded from resolved!
        expect(multiTab.resolvedColorGroupIds[1]).toBe(-1);
      } finally {
        resetStorePersistenceForTests();
        if (prevWindow === undefined) {
          delete (globalThis as { window?: unknown }).window;
        } else {
          (globalThis as { window?: unknown }).window = prevWindow;
        }
        if (prevIdb === undefined) {
          delete (globalThis as { indexedDB?: unknown }).indexedDB;
        } else {
          (globalThis as { indexedDB?: unknown }).indexedDB = prevIdb;
        }
      }
    });

    it('shares immutable pixel Maps in O(layers.length) history snapshots and never mutates snapshots on subsequent strokes', () => {
      const baseId = useMapartStore.getState().activeLayerId;
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
      ]);
      const originalMapRef = useMapartStore.getState().layers[0].pixels;

      // Layer metadata operations share the exact ReadonlyMap reference in undoStack
      useMapartStore.getState().toggleLayerVisibility(baseId);
      let entry = useMapartStore.getState().undoStack.at(-1);
      expect(entry?.kind).toBe('layers');
      if (entry?.kind === 'layers') {
        expect(entry.prevLayers[0].pixels).toBe(originalMapRef);
        expect(entry.nextLayers[0].pixels).toBe(originalMapRef);
      }

      useMapartStore.getState().toggleLayerVisibility(baseId);
      useMapartStore.getState().renameLayer(baseId, 'Base Renamed');
      entry = useMapartStore.getState().undoStack.at(-1);
      expect(entry?.kind).toBe('layers');
      if (entry?.kind === 'layers') {
        expect(entry.prevLayers[0].pixels).toBe(originalMapRef);
        expect(entry.nextLayers[0].pixels).toBe(originalMapRef);
      }

      const secondId = useMapartStore.getState().createLayer({ name: 'Top' });
      useMapartStore.getState().reorderLayer(0, 1);
      entry = useMapartStore.getState().undoStack.at(-1);
      expect(entry?.kind).toBe('layers');
      if (entry?.kind === 'layers') {
        expect(entry.prevLayers[0].pixels).toBe(originalMapRef);
        expect(entry.nextLayers[1].pixels).toBe(originalMapRef);
      }

      // Subsequent commitPixelStroke creates a brand-new Map and does NOT mutate originalMapRef
      useMapartStore.getState().setActiveLayer(baseId);
      useMapartStore.getState().commitPixelStroke([
        { index: 1, next: { kind: 'paint', colorGroupId: 4, tone: 'light' } },
      ]);
      const updatedLayer = useMapartStore.getState().layers.find((l) => l.id === baseId)!;
      expect(updatedLayer.pixels).not.toBe(originalMapRef);
      expect(updatedLayer.pixels.size).toBe(2);
      expect(originalMapRef.size).toBe(1);
      expect(originalMapRef.get(1)).toBeUndefined();

      // Undoing stroke + reorder restores the shared originalMapRef directly
      useMapartStore.getState().undo(); // undo stroke
      useMapartStore.getState().undo(); // undo reorder
      expect(useMapartStore.getState().layers.find((l) => l.id === baseId)?.pixels).toBe(
        originalMapRef,
      );
      expect(useMapartStore.getState().layers.some((l) => l.id === secondId)).toBe(true);
    });

    it('blocks startPaste when active layer is hidden', () => {
      const layerId = useMapartStore.getState().activeLayerId;
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 2, tone: 'normal' } },
      ]);
      useMapartStore.getState().setSelection({ x: 0, y: 0, width: 1, height: 1 });
      useMapartStore.getState().copySelection();
      expect(useMapartStore.getState().clipboard).not.toBeNull();
      expect(useMapartStore.getState().floatingPaste).toBeNull();

      // Hide active layer -> startPaste must be a strict no-op
      useMapartStore.getState().setLayerVisibility(layerId, false);
      useMapartStore.getState().startPaste();
      expect(useMapartStore.getState().floatingPaste).toBeNull();

      // Unhide active layer -> startPaste succeeds
      useMapartStore.getState().setLayerVisibility(layerId, true);
      useMapartStore.getState().startPaste();
      expect(useMapartStore.getState().floatingPaste).not.toBeNull();
    });

    it('re-localizes default layer names when undoing/redoing layer operations after a locale switch', () => {
      // Start in Russian: 'Слой 1', create 'Слой 2', hide 'Слой 2'
      expect(useMapartStore.getState().locale).toBe('ru');
      const l2Id = useMapartStore.getState().createLayer();
      expect(useMapartStore.getState().layers.map((l) => l.name)).toEqual(['Слой 1', 'Слой 2']);
      useMapartStore.getState().toggleLayerVisibility(l2Id);

      // Switch locale to English
      useMapartStore.getState().setLocale('en');
      expect(useMapartStore.getState().layers.map((l) => l.name)).toEqual(['Layer 1', 'Layer 2']);

      // Undo visibility toggle -> restored snapshot must stay localized in English!
      useMapartStore.getState().undo();
      expect(useMapartStore.getState().layers.map((l) => l.name)).toEqual(['Layer 1', 'Layer 2']);
      expect(useMapartStore.getState().layers[1].visible).toBe(true);

      // Undo createLayer -> single layer must stay 'Layer 1'
      useMapartStore.getState().undo();
      expect(useMapartStore.getState().layers.map((l) => l.name)).toEqual(['Layer 1']);

      // Redo createLayer -> both layers must stay localized in English!
      useMapartStore.getState().redo();
      expect(useMapartStore.getState().layers.map((l) => l.name)).toEqual(['Layer 1', 'Layer 2']);

      // Switch back to Russian and redo visibility toggle -> stays in Russian!
      useMapartStore.getState().setLocale('ru');
      useMapartStore.getState().redo();
      expect(useMapartStore.getState().layers.map((l) => l.name)).toEqual(['Слой 1', 'Слой 2']);
      expect(useMapartStore.getState().layers[1].visible).toBe(false);
    });

    it('clamps duplicated layer names to MAX_LAYER_NAME_LENGTH (64) across repeated duplicates', () => {
      let currentId = useMapartStore.getState().activeLayerId;
      useMapartStore.getState().renameLayer(currentId, 'A'.repeat(58));

      // Repeat in Russian
      for (let i = 0; i < 6; i++) {
        const nextId = useMapartStore.getState().duplicateLayer(currentId);
        expect(nextId).not.toBeNull();
        currentId = nextId!;
        const dup = useMapartStore.getState().layers.find((l) => l.id === currentId)!;
        expect(dup.name.length).toBeLessThanOrEqual(64);
        expect(dup.name.endsWith(' (копия)')).toBe(true);
      }

      // Repeat in English
      useMapartStore.getState().setLocale('en');
      for (let i = 0; i < 6; i++) {
        const nextId = useMapartStore.getState().duplicateLayer(currentId);
        expect(nextId).not.toBeNull();
        currentId = nextId!;
        const dup = useMapartStore.getState().layers.find((l) => l.id === currentId)!;
        expect(dup.name.length).toBeLessThanOrEqual(64);
        expect(dup.name.endsWith(' (copy)')).toBe(true);
      }
    });
  });

  describe('floating toolbar layout persistence & 3D preview modal state', () => {
    it('sanitizes and persists per-tab floatingToolbarLayout in localStorage v2 without root fallback', () => {
      expect(sanitizeFloatingToolbarLayout(null)).toEqual(createDefaultFloatingToolbarLayout());
      expect(
        sanitizeFloatingToolbarLayout({
          main: { x: 120.4, y: 88.6 },
          context: { x: Number.NaN, y: 10 },
        }),
      ).toEqual({
        main: { x: 120, y: 89 },
        context: null,
      });

      const map = new Map<string, string>();
      const mockStorage = {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
          map.set(k, v);
        },
        removeItem: (k: string) => {
          map.delete(k);
        },
        clear: () => map.clear(),
        key: (i: number) => Array.from(map.keys())[i] ?? null,
        get length() {
          return map.size;
        },
      } as Storage;

      const prevWindow = (globalThis as { window?: unknown }).window;
      (globalThis as { window?: unknown }).window = { localStorage: mockStorage };
      try {
        const defaults = createDefaultSettings();
        const defSel = buildDefaultSelectedBlocks();
        const defRem = buildRememberedBlocks();

        saveLocalStateV2({
          locale: 'ru',
          theme: 'dark',
          activeTabId: 'tab_1',
          tabs: [
            {
              id: 'tab_1',
              title: 'Мапарт 1',
              customTitle: false,
              mode: 'canvas',
              settings: defaults,
              selectedBlocks: defSel,
              rememberedBlocks: defRem,
              exportDescription: '',
              floatingToolbarLayout: {
                main: { x: 42, y: 120 },
                context: { x: 250, y: 40 },
              },
            },
            {
              id: 'tab_2',
              title: 'Мапарт 2',
              customTitle: false,
              mode: 'canvas',
              settings: defaults,
              selectedBlocks: defSel,
              rememberedBlocks: defRem,
              exportDescription: '',
            },
          ],
          customPresets: [],
        });

        const loaded = loadLocalStateV2(defaults, defSel, defRem);
        expect(loaded?.tabs?.[0]?.floatingToolbarLayout).toEqual({
          main: { x: 42, y: 120 },
          context: { x: 250, y: 40 },
        });
        expect(loaded?.tabs?.[1]?.floatingToolbarLayout).toEqual({
          main: null,
          context: null,
        });

        // Legacy root floatingToolbarLayout must NOT be used as fallback for tabs without their own layout
        mockStorage.setItem(
          LOCAL_STORAGE_KEY_V2,
          JSON.stringify({
            version: 2,
            locale: 'ru',
            theme: 'dark',
            activeTabId: 'tab_legacy',
            floatingToolbarLayout: {
              main: { x: 99, y: 88 },
              context: { x: 77, y: 66 },
            },
            tabs: [
              {
                id: 'tab_legacy',
                title: 'Legacy',
                customTitle: false,
                mode: 'canvas',
                settings: defaults,
                selectedBlocks: defSel,
                rememberedBlocks: defRem,
                exportDescription: '',
              },
            ],
            customPresets: [],
          }),
        );
        const loadedLegacy = loadLocalStateV2(defaults, defSel, defRem);
        expect(loadedLegacy?.tabs?.[0]?.floatingToolbarLayout).toEqual({
          main: null,
          context: null,
        });
      } finally {
        if (prevWindow === undefined) {
          delete (globalThis as { window?: unknown }).window;
        } else {
          (globalThis as { window?: unknown }).window = prevWindow;
        }
      }
    });

    it('keeps floatingToolbarLayout isolated per tab and updates preview3dModalOpen in store', () => {
      const store = useMapartStore.getState();
      const tab1Id = store.activeTabId;
      expect(store.floatingToolbarLayout).toEqual({ main: null, context: null });
      expect(store.preview3dModalOpen).toBe(false);

      store.setFloatingToolbarLayout({ main: { x: 300, y: 200 } });
      expect(useMapartStore.getState().floatingToolbarLayout).toEqual({
        main: { x: 300, y: 200 },
        context: null,
      });

      store.setFloatingToolbarLayout({ context: { x: 50, y: 60 } });
      expect(useMapartStore.getState().floatingToolbarLayout).toEqual({
        main: { x: 300, y: 200 },
        context: { x: 50, y: 60 },
      });

      // Creating and switching to a second tab starts with default layout
      const tab2Id = useMapartStore.getState().createTab({ mode: 'canvas', activate: true });
      expect(useMapartStore.getState().floatingToolbarLayout).toEqual({
        main: null,
        context: null,
      });

      useMapartStore.getState().setFloatingToolbarLayout({ main: { x: 10, y: 20 } });
      expect(useMapartStore.getState().floatingToolbarLayout).toEqual({
        main: { x: 10, y: 20 },
        context: null,
      });

      // Switching back restores tab 1's independent layout
      useMapartStore.getState().switchTab(tab1Id);
      expect(useMapartStore.getState().floatingToolbarLayout).toEqual({
        main: { x: 300, y: 200 },
        context: { x: 50, y: 60 },
      });

      useMapartStore.getState().setFloatingToolbarLayout({ main: null });
      expect(useMapartStore.getState().floatingToolbarLayout).toEqual({
        main: null,
        context: { x: 50, y: 60 },
      });

      // Tab 2 layout remains untouched
      useMapartStore.getState().switchTab(tab2Id);
      expect(useMapartStore.getState().floatingToolbarLayout).toEqual({
        main: { x: 10, y: 20 },
        context: null,
      });

      store.setPreview3dModalOpen(true);
      expect(useMapartStore.getState().preview3dModalOpen).toBe(true);
      store.setPreview3dModalOpen(false);
      expect(useMapartStore.getState().preview3dModalOpen).toBe(false);
    });

    it('flushes floatingToolbarLayout to localStorage immediately without waiting for debounce', async () => {
      const map = new Map<string, string>();
      const mockStorage = {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
          map.set(k, v);
        },
        removeItem: (k: string) => {
          map.delete(k);
        },
        clear: () => map.clear(),
        key: (i: number) => Array.from(map.keys())[i] ?? null,
        get length() {
          return map.size;
        },
      } as Storage;

      const prevWindow = (globalThis as { window?: unknown }).window;
      (globalThis as { window?: unknown }).window = { localStorage: mockStorage };
      try {
        resetStorePersistenceForTests();
        await initializeStorePersistence();

        useMapartStore.getState().setFloatingToolbarLayout({
          main: { x: 123, y: 456 },
          context: { x: 78, y: 90 },
        });

        const raw = mockStorage.getItem(LOCAL_STORAGE_KEY_V2);
        expect(raw).not.toBeNull();
        const parsed = JSON.parse(raw!) as {
          floatingToolbarLayout?: unknown;
          tabs: Array<{ id: string; floatingToolbarLayout?: unknown }>;
        };
        expect(parsed.floatingToolbarLayout).toBeUndefined();
        expect(parsed.tabs[0]?.floatingToolbarLayout).toEqual({
          main: { x: 123, y: 456 },
          context: { x: 78, y: 90 },
        });
      } finally {
        resetStorePersistenceForTests();
        if (prevWindow === undefined) {
          delete (globalThis as { window?: unknown }).window;
        } else {
          (globalThis as { window?: unknown }).window = prevWindow;
        }
      }
    });

    it('rejects synthetic horizontal variant IDs as supportBlockId while accepting base Minecraft block IDs', () => {
      const defaults = createDefaultSettings();
      const withSynthetic = sanitizeSettings(
        { ...defaults, supportBlockId: 'oak_log_horizontal' },
        defaults,
      );
      expect(withSynthetic.supportBlockId).toBe(defaults.supportBlockId);

      const withBaseLog = sanitizeSettings(
        { ...defaults, supportBlockId: 'oak_log' },
        defaults,
      );
      expect(withBaseLog.supportBlockId).toBe('oak_log');
    });
  });
});
