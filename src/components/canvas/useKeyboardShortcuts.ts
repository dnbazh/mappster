import { useEffect, useState } from 'react';
import { useMapartStore } from '../../store/useMapartStore';
import { BRUSH_SIZES, isAltEyedropperActive } from './useCanvasGestures';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

interface UseKeyboardShortcutsOptions {
  onFitToView: () => void;
}

export function useKeyboardShortcuts({ onFitToView }: UseKeyboardShortcutsOptions) {
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [altHeld, setAltHeld] = useState(false);
  const [shiftHeld, setShiftHeld] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const state = useMapartStore.getState();

      // Disable canvas hotkeys before hydration, on welcome tab, when a modal/mobile drawer is open, or while typing
      if (
        !state.projectHydrated ||
        state.activeTabMode === 'new' ||
        state.replaceConfirmModalOpen ||
        state.cropperModalOpen ||
        state.exportModalOpen ||
        state.materialsModalOpen ||
        state.preview3dModalOpen ||
        state.mobilePanel !== 'none' ||
        isEditableTarget(e.target) ||
        (typeof document !== 'undefined' && Boolean(document.querySelector('[aria-modal="true"]')))
      ) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;

      if (e.code === 'Space' && !mod && !e.altKey) {
        e.preventDefault();
        setSpaceHeld(true);
        return;
      }

      const isAltKey = e.key === 'Alt' || e.code === 'AltLeft' || e.code === 'AltRight';
      const isShiftKey = e.key === 'Shift' || e.code === 'ShiftLeft' || e.code === 'ShiftRight';

      if (isAltKey) {
        if (isAltEyedropperActive(state.activeTool, true)) {
          e.preventDefault();
        }
        setAltHeld(true);
        if (e.shiftKey) setShiftHeld(true);
        return;
      }

      if (isShiftKey) {
        setShiftHeld(true);
        if (e.altKey) setAltHeld(true);
        return;
      }

      // Ctrl/Cmd combos
      if (mod) {
        switch (e.code) {
          case 'KeyZ':
            e.preventDefault();
            if (e.shiftKey) {
              state.redo();
            } else {
              state.undo();
            }
            return;
          case 'KeyY':
            e.preventDefault();
            state.redo();
            return;
          case 'KeyX':
            if (state.selection) {
              e.preventDefault();
              state.cutSelection();
            }
            return;
          case 'KeyC':
            if (state.selection) {
              e.preventDefault();
              state.copySelection();
            }
            return;
          case 'KeyV':
            if (state.clipboard) {
              e.preventDefault();
              state.startPaste();
            }
            return;
          case 'KeyD':
            e.preventDefault();
            state.setSelection(null);
            return;
          case 'Digit0':
            e.preventDefault();
            onFitToView();
            return;
          default:
            return;
        }
      }

      if (e.altKey) return;

      // Single-key Aseprite tools & editing shortcuts (layout-independent via e.code)
      switch (e.code) {
        case 'KeyB':
          e.preventDefault();
          state.setActiveTool('pencil');
          return;
        case 'KeyE':
          e.preventDefault();
          state.setActiveTool('eraser');
          return;
        case 'KeyG':
          e.preventDefault();
          state.setActiveTool('fill');
          return;
        case 'KeyM':
          e.preventDefault();
          state.setActiveTool('select');
          return;
        case 'KeyI':
          e.preventDefault();
          state.setActiveTool('eyedropper');
          return;
        case 'KeyH':
          e.preventDefault();
          state.setActiveTool('hand');
          return;
        case 'BracketLeft': {
          e.preventDefault();
          const idx = BRUSH_SIZES.indexOf(state.brushSize as (typeof BRUSH_SIZES)[number]);
          const nextIdx = idx > 0 ? idx - 1 : 0;
          state.setBrushSize(BRUSH_SIZES[nextIdx]);
          return;
        }
        case 'BracketRight': {
          e.preventDefault();
          const idx = BRUSH_SIZES.indexOf(state.brushSize as (typeof BRUSH_SIZES)[number]);
          const nextIdx =
            idx === -1 ? 0 : Math.min(BRUSH_SIZES.length - 1, idx + 1);
          state.setBrushSize(BRUSH_SIZES[nextIdx]);
          return;
        }
        case 'Delete':
        case 'Backspace':
          if (state.selection) {
            e.preventDefault();
            state.deleteSelection();
          }
          return;
        case 'Escape':
          if (state.floatingPaste) {
            e.preventDefault();
            state.cancelFloatingPaste();
          } else if (state.selection) {
            e.preventDefault();
            state.setSelection(null);
          } else if (state.highlightedColorGroupId !== null) {
            e.preventDefault();
            state.setHighlightedColorGroup(null);
          }
          return;
        case 'Enter':
          if (state.floatingPaste) {
            e.preventDefault();
            state.commitFloatingPaste();
          }
          return;
        default:
          return;
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const isAltKey = e.key === 'Alt' || e.code === 'AltLeft' || e.code === 'AltRight';
      const isShiftKey = e.key === 'Shift' || e.code === 'ShiftLeft' || e.code === 'ShiftRight';

      if (e.code === 'Space') {
        setSpaceHeld(false);
      }
      if (isAltKey || !e.altKey) {
        setAltHeld(false);
      }
      if (isShiftKey || !e.shiftKey) {
        setShiftHeld(false);
      }
    };

    const handleBlur = () => {
      setSpaceHeld(false);
      setAltHeld(false);
      setShiftHeld(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [onFitToView]);

  return { spaceHeld, altHeld, shiftHeld };
}
