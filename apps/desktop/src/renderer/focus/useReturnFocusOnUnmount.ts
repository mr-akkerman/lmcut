// Hands keyboard focus back to the enclosing focus region (ADR 0041) when a
// transient control (such as a sidebar footer status row) unmounts while
// holding focus, so Tab order never falls to `<body>`.
import { useLayoutEffect, useRef, type RefObject } from "react";
import { regionRootOf } from "./focusRegion";

export function useReturnFocusOnUnmount<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const region = regionRootOf(el);
    return () => {
      if (!el.contains(document.activeElement)) return;
      const target = regionRootOf(el) ?? region;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
  }, []);
  return ref;
}
