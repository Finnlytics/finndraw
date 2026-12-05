import { describe, expect, it } from 'vitest';
import { leaveToControl } from './editor';

/** A stand-in for a DOM element: closest() matches when the selector names its tag or role. */
const el = (tag: string, role?: string) => ({
  closest: (s: string) => s.split(',').map((x) => x.trim()).some((x) => x === tag || (role && x === `[role="${role}"]`)) || null,
});

describe('keys on a focused control', () => {
  it('leaves Enter, Space, Tab and the arrows to a focused button, so it can be pressed and left', () => {
    for (const key of ['Enter', ' ', 'Tab', 'ArrowDown', 'ArrowLeft']) expect(leaveToControl(el('button'), key), key).toBe(true);
    expect(leaveToControl(el('div', 'menuitem'), 'Enter')).toBe(true);
    expect(leaveToControl(el('a[href]'), 'Enter')).toBe(true);
  });

  it('keeps the plan keys when focus is on the plan or nowhere', () => {
    expect(leaveToControl(el('svg', 'application'), 'Enter')).toBe(false);
    expect(leaveToControl(el('body'), 'Tab')).toBe(false);
    expect(leaveToControl(null, 'ArrowUp')).toBe(false);
  });

  it('still lets tool letters and Delete through from a button', () => {
    expect(leaveToControl(el('button'), 'r')).toBe(false);
    expect(leaveToControl(el('button'), 'Escape')).toBe(false);
  });
});

describe('keys on a focused drop-down list', () => {
  it('leaves letters, Backspace and Delete to it, so they don\'t switch tool or delete the selection', () => {
    const select = el('button', 'combobox');
    for (const key of ['r', 'Backspace', 'Delete', 'ArrowDown']) expect(leaveToControl(select, key), key).toBe(true);
    expect(leaveToControl(select, 'Escape')).toBe(false);
  });
});
