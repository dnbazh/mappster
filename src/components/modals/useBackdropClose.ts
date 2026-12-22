import { useRef } from 'react';
import type React from 'react';

export interface BackdropCloseHandlers {
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onClick: (e: React.MouseEvent<HTMLElement>) => void;
}

export function handleBackdropPointerDown(
  ref: { current: boolean },
  e: Pick<React.PointerEvent<HTMLElement>, 'stopPropagation' | 'target' | 'currentTarget'>,
): void {
  e.stopPropagation();
  ref.current = e.target === e.currentTarget;
}

export function handleBackdropClick(
  ref: { current: boolean },
  e: Pick<React.MouseEvent<HTMLElement>, 'target' | 'currentTarget'>,
  onClose: () => void,
  enabled = true,
): void {
  const startedOnBackdrop = ref.current;
  ref.current = false;
  if (enabled && startedOnBackdrop && e.target === e.currentTarget) {
    onClose();
  }
}

export function useBackdropClose(onClose: () => void, enabled = true): BackdropCloseHandlers {
  const pointerDownOnBackdropRef = useRef(false);

  return {
    onPointerDown: (e) => handleBackdropPointerDown(pointerDownOnBackdropRef, e),
    onClick: (e) => handleBackdropClick(pointerDownOnBackdropRef, e, onClose, enabled),
  };
}
