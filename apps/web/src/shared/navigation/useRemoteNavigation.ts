import { useEffect } from "react";
import {
  isTyping,
  moveFocus,
  moveSection,
  navigationScope,
  ownsArrows,
  type Direction,
} from "./spatial";

const ARROWS: Record<string, Direction> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};
/** Standard gamepad buttons. */
const PAD = {
  a: 0,
  b: 1,
  y: 3,
  lb: 4,
  rb: 5,
  menu: 9,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
};
const FIRST_REPEAT = 400;
const REPEAT = 120;

/** Inside the player its own keys rule (seek, volume, channels). */
const inPlayer = (el: Element | null) => !!el?.closest(".zp");

function back() {
  if (history.length > 1) history.back();
}

/**
 * Arrows move focus to the nearest control, Tab-like jumps go between page
 * sections, Backspace goes back; a gamepad does the same. Pages that handle a
 * key themselves (rows, menus, the player) keep it.
 */
export function useRemoteNavigation(
  enabled: boolean,
  onHelp: () => void,
  onSearch: () => void,
  onSettings: () => void,
) {
  useEffect(() => {
    if (!enabled) return;
    const root = document.documentElement;
    const keys = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = document.activeElement;
      root.dataset.input = "keys";
      if (isTyping(target) || inPlayer(target)) return;
      const direction = ARROWS[e.key];
      if (direction) {
        if (!ownsArrows(target) && moveFocus(direction)) e.preventDefault();
      } else if (e.key === "Backspace") {
        // A dialog or menu stays open: going back would lose it.
        if (
          navigationScope() !== document ||
          target?.closest('[role="menu"],[role="dialog"]')
        )
          return;
        e.preventDefault();
        back();
      } else if (e.key === "?") {
        e.preventDefault();
        onHelp();
      }
    };
    const pointer = () => delete root.dataset.input;
    window.addEventListener("keydown", keys);
    window.addEventListener("pointerdown", pointer, true);

    // Gamepads are polled; a held direction repeats like a keyboard.
    let frame = 0;
    const held = new Map<number, number>();
    const press = (button: number) => {
      root.dataset.input = "pad";
      const el = document.activeElement as HTMLElement | null;
      const send = (key: string, shiftKey = false) =>
        (el ?? document.body).dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            shiftKey,
            bubbles: true,
            cancelable: true,
          }),
        );
      if (button === PAD.up) send("ArrowUp");
      else if (button === PAD.down) send("ArrowDown");
      else if (button === PAD.left) send("ArrowLeft");
      else if (button === PAD.right) send("ArrowRight");
      else if (button === PAD.a) {
        if (el && el !== document.body && !inPlayer(el)) el.click();
        else send("Enter");
      } else if (button === PAD.b) {
        // Escape first closes menus and dialogs; with nothing open, go back.
        if (el && (el.closest('[role="dialog"]') || inPlayer(el)))
          send("Escape");
        else back();
      } else if (button === PAD.rb) moveSection(1);
      else if (button === PAD.lb) moveSection(-1);
      else if (button === PAD.y) onSearch();
      else if (button === PAD.menu) onSettings();
    };
    const poll = (now: number) => {
      for (const pad of navigator.getGamepads?.() ?? []) {
        if (!pad) continue;
        pad.buttons.forEach((b, i) => {
          if (!b.pressed) {
            held.delete(i);
            return;
          }
          const since = held.get(i);
          if (since === undefined) {
            held.set(i, now + FIRST_REPEAT);
            press(i);
          } else if (now >= since && i >= PAD.up) {
            held.set(i, now + REPEAT);
            press(i);
          }
        });
      }
      frame = requestAnimationFrame(poll);
    };
    const start = () => {
      if (!frame) frame = requestAnimationFrame(poll);
    };
    window.addEventListener("gamepadconnected", start);
    if ((navigator.getGamepads?.() ?? []).some(Boolean)) start();
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("gamepadconnected", start);
      cancelAnimationFrame(frame);
      delete root.dataset.input;
    };
  }, [enabled, onHelp, onSearch, onSettings]);
}
