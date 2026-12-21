import { beforeEach, describe, expect, it } from 'vitest';
import {
  PALETTE_DATA,
  buildDefaultSelectedBlocks,
  buildRememberedBlocks,
} from '../../data/paletteLoader';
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
import type { PixelOverride } from '../../types/mapart';
import {
  LOCAL_STORAGE_KEY,
  createDefaultCollapsedSections,
  createDefaultExportPreferences,
  loadLocalState,
  loadProjectFromIndexedDB,
  saveLocalState,
  saveProjectToIndexedDB,
} from '../persistence';
import {
  buildEffectiveBlocks,
  createDefaultSettings,
  initializeStorePersistence,
  isStartupModalVisible,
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

  useMapartStore.setState({
    locale: 'ru',
    theme: 'dark',
    sourceImage: null,
    settings,
    selectedBlocks: buildDefaultSelectedBlocks(),
    rememberedBlocks: buildRememberedBlocks(),
    paletteSortField: 'color',
    paletteSortDirection: 'asc',
    paletteSearch: '',
    countDisplayMode: 'items',
    customPresets: [],
    collapsedSettingsSections: createDefaultCollapsedSections(),
    leftSidebarOpen: true,
    rightSidebarOpen: true,
    exportPreferences: createDefaultExportPreferences(),
    autoWidth: width,
    autoHeight: height,
    autoColorGroupIds,
    autoTones,
    renderProgress: 0,
    isRendering: false,
    lastRenderMs: 0,
    renderError: null,
    overrides: new Map<number, PixelOverride>(),
    undoStack: [],
    redoStack: [],
    activeTool: 'pencil',
    activeColor: { colorGroupId: firstGroupId, tone: 'normal' },
    brushSize: 1,
    selection: null,
    clipboard: null,
    floatingPaste: null,
    projectHydrated: true,
    startupDismissed: false,
    replaceConfirmModalOpen: false,
    cropperModalOpen: false,
    exportModalOpen: false,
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
      expect(state.undoStack[0].length).toBe(2);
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
      expect(state.overrides.get(2 * 128 + 2)).toEqual({ kind: 'empty' });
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
      expect(state.overrides.get(1 * 128 + 1)).toEqual({ kind: 'empty' });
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
      expect(state.selection).toEqual({ x: 0, y: 0, width: 4, height: 4 });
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

      // Paint a manual override at pixel 0 and erase pixel 1
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 4, tone: 'light' } },
        { index: 1, next: { kind: 'empty' } },
      ]);

      useMapartStore.getState().applyAutoRenderResult(128, 128, autoIds, autoTones, 18);
      const state = useMapartStore.getState();
      expect(state.lastRenderMs).toBe(18);
      expect(state.resolvedColorGroupIds[0]).toBe(4);
      expect(state.resolvedTones[0]).toBe(2);
      expect(state.resolvedColorGroupIds[1]).toBe(-1);
      expect(state.resolvedColorGroupIds[2]).toBe(1);

      // Stale render result with wrong dimensions is ignored safely
      useMapartStore
        .getState()
        .applyAutoRenderResult(256, 128, new Int16Array(256 * 128).fill(2), new Uint8Array(256 * 128), 99);
      expect(useMapartStore.getState().autoWidth).toBe(128);
      expect(useMapartStore.getState().lastRenderMs).toBe(18);

      // Resetting manual overrides restores underlying auto-rendered pixels
      useMapartStore.getState().resetManualOverrides();
      const afterReset = useMapartStore.getState();
      expect(afterReset.overrides.size).toBe(0);
      expect(afterReset.resolvedColorGroupIds[0]).toBe(1);
      expect(afterReset.resolvedColorGroupIds[1]).toBe(1);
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
      expect(afterLoad.cropperModalOpen).toBe(true);
      expect(afterLoad.startupDismissed).toBe(true);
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

    it('clears blank-canvas overrides and redo history on new image load, while setSourceImage(null) keeps overrides', () => {
      const makeSourceImage = (name: string) => ({
        name,
        width: 2,
        height: 2,
        previewUrl: `data:image/png;base64,${name}`,
        rgba: new Uint8ClampedArray(2 * 2 * 4),
      });

      // Blank canvas with manual edits -> loading an image clears overrides and recomputes resolved output
      useMapartStore.getState().commitPixelStroke([
        { index: 10, next: { kind: 'paint', colorGroupId: 2, tone: 'normal' } },
      ]);
      expect(useMapartStore.getState().materialCounts.totalBlocks).toBeGreaterThan(0);

      useMapartStore.getState().setSourceImage(makeSourceImage('from-blank.png'), true);
      let state = useMapartStore.getState();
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

      // setSourceImage(null) preserves existing manual overrides
      useMapartStore.getState().commitPixelStroke([
        { index: 12, next: { kind: 'paint', colorGroupId: 4, tone: 'dark' } },
      ]);
      useMapartStore.getState().setSourceImage(null);
      state = useMapartStore.getState();
      expect(state.sourceImage).toBeNull();
      expect(state.overrides.size).toBe(1);
      expect(state.resolvedColorGroupIds[12]).toBe(4);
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

    it('tracks startup modal visibility, replace confirmation state, and project hydration', () => {
      // Hidden until IndexedDB hydration finishes
      useMapartStore.setState({ projectHydrated: false, startupDismissed: false });
      expect(isStartupModalVisible(useMapartStore.getState())).toBe(false);

      // Visible once hydrated on blank canvas with no overrides
      useMapartStore.setState({ projectHydrated: true });
      expect(isStartupModalVisible(useMapartStore.getState())).toBe(true);

      // Never stacks over CropperModal or ExportModal
      useMapartStore.getState().setCropperModalOpen(true);
      expect(isStartupModalVisible(useMapartStore.getState())).toBe(false);
      useMapartStore.getState().setCropperModalOpen(false);
      useMapartStore.getState().setExportModalOpen(true);
      expect(isStartupModalVisible(useMapartStore.getState())).toBe(false);
      useMapartStore.getState().setExportModalOpen(false);
      expect(isStartupModalVisible(useMapartStore.getState())).toBe(true);

      // Dismissing startup modal hides it
      useMapartStore.getState().dismissStartupModal();
      expect(isStartupModalVisible(useMapartStore.getState())).toBe(false);

      // Painting a pixel marks startupDismissed so resetting edits later does not re-open startup modal
      useMapartStore.setState({ startupDismissed: false });
      expect(isStartupModalVisible(useMapartStore.getState())).toBe(true);
      useMapartStore.getState().commitPixelStroke([
        { index: 0, next: { kind: 'paint', colorGroupId: 1, tone: 'normal' } },
      ]);
      expect(isStartupModalVisible(useMapartStore.getState())).toBe(false);
      useMapartStore.getState().resetManualOverrides();
      expect(useMapartStore.getState().overrides.size).toBe(0);
      expect(isStartupModalVisible(useMapartStore.getState())).toBe(false);

      // Replace confirmation modal flag toggles cleanly
      expect(useMapartStore.getState().replaceConfirmModalOpen).toBe(false);
      useMapartStore.getState().setReplaceConfirmModalOpen(true);
      expect(useMapartStore.getState().replaceConfirmModalOpen).toBe(true);
      useMapartStore.getState().setReplaceConfirmModalOpen(false);
      expect(useMapartStore.getState().replaceConfirmModalOpen).toBe(false);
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

        const raw = map.get(LOCAL_STORAGE_KEY);
        expect(raw).toBeDefined();
        const parsed = JSON.parse(raw as string);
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
});
