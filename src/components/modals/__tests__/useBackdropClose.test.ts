import { describe, expect, it, vi } from 'vitest';
import { handleBackdropClick, handleBackdropPointerDown } from '../useBackdropClose';

describe('useBackdropClose helpers', () => {
  it('closes when both pointerdown and click happen directly on the backdrop', () => {
    const ref = { current: false };
    const backdrop = {};
    const onClose = vi.fn();
    const stopPropagation = vi.fn();

    handleBackdropPointerDown(ref, {
      target: backdrop as EventTarget,
      currentTarget: backdrop as EventTarget & HTMLElement,
      stopPropagation,
    });
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(ref.current).toBe(true);

    handleBackdropClick(
      ref,
      {
        target: backdrop as EventTarget,
        currentTarget: backdrop as EventTarget & HTMLElement,
      },
      onClose,
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(ref.current).toBe(false);
  });

  it('does not close when pointerdown starts inside the modal and click fires on the backdrop', () => {
    const ref = { current: false };
    const backdrop = {};
    const inner = {};
    const onClose = vi.fn();
    const stopPropagation = vi.fn();

    handleBackdropPointerDown(ref, {
      target: inner as EventTarget,
      currentTarget: backdrop as EventTarget & HTMLElement,
      stopPropagation,
    });
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(ref.current).toBe(false);

    handleBackdropClick(
      ref,
      {
        target: backdrop as EventTarget,
        currentTarget: backdrop as EventTarget & HTMLElement,
      },
      onClose,
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('does not close when pointerdown starts on the backdrop and click target is inside', () => {
    const ref = { current: false };
    const backdrop = {};
    const inner = {};
    const onClose = vi.fn();

    handleBackdropPointerDown(ref, {
      target: backdrop as EventTarget,
      currentTarget: backdrop as EventTarget & HTMLElement,
      stopPropagation: vi.fn(),
    });
    handleBackdropClick(
      ref,
      {
        target: inner as EventTarget,
        currentTarget: backdrop as EventTarget & HTMLElement,
      },
      onClose,
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(ref.current).toBe(false);
  });

  it('does not close when enabled is false and still resets the flag', () => {
    const ref = { current: false };
    const backdrop = {};
    const onClose = vi.fn();

    handleBackdropPointerDown(ref, {
      target: backdrop as EventTarget,
      currentTarget: backdrop as EventTarget & HTMLElement,
      stopPropagation: vi.fn(),
    });
    handleBackdropClick(
      ref,
      {
        target: backdrop as EventTarget,
        currentTarget: backdrop as EventTarget & HTMLElement,
      },
      onClose,
      false,
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(ref.current).toBe(false);
  });

  it('does not leak flag state across interactions', () => {
    const ref = { current: false };
    const backdrop = {};
    const onClose = vi.fn();

    handleBackdropPointerDown(ref, {
      target: backdrop as EventTarget,
      currentTarget: backdrop as EventTarget & HTMLElement,
      stopPropagation: vi.fn(),
    });
    handleBackdropClick(
      ref,
      {
        target: backdrop as EventTarget,
        currentTarget: backdrop as EventTarget & HTMLElement,
      },
      onClose,
      false,
    );
    handleBackdropClick(
      ref,
      {
        target: backdrop as EventTarget,
        currentTarget: backdrop as EventTarget & HTMLElement,
      },
      onClose,
      true,
    );
    expect(onClose).not.toHaveBeenCalled();
  });
});
