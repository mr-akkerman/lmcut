import { describe, expect, it } from 'vitest';
import {
  isSidebarCollapsed,
  readSidebarCollapsedArgument,
  SHELL_SIDEBAR_ZONE,
  shellDocumentDefaults,
  sidebarCollapsedArgument,
  readSuppressTourArgument,
  suppressTourArgument,
} from './shell';

describe('suppress-tour switch (ADR 0179)', () => {
  it('reaches the renderer only when asked for', () => {
    expect(readSuppressTourArgument(['electron', ...suppressTourArgument(true)])).toBe(true);
    expect(readSuppressTourArgument(['electron', ...suppressTourArgument(false)])).toBe(false);
  });
});

describe('sidebar collapsed shell helpers', () => {
  it('reads expanded by default and collapsed only when shell.sidebar.collapsed is true', () => {
    const defaults = shellDocumentDefaults();
    expect(isSidebarCollapsed(defaults)).toBe(false);
    expect(
      isSidebarCollapsed({
        ...defaults,
        zones: { [SHELL_SIDEBAR_ZONE]: { collapsed: false } },
      }),
    ).toBe(false);
    expect(
      isSidebarCollapsed({
        ...defaults,
        zones: { [SHELL_SIDEBAR_ZONE]: { collapsed: true } },
      }),
    ).toBe(true);
  });

  it('round-trips the launch sidebar-collapsed switch through renderer argv', () => {
    expect(
      readSidebarCollapsedArgument([
        'electron',
        '--type=renderer',
        sidebarCollapsedArgument(true),
      ]),
    ).toBe(true);
    expect(
      readSidebarCollapsedArgument([
        'electron',
        '--type=renderer',
        sidebarCollapsedArgument(false),
      ]),
    ).toBe(false);
  });

  it('returns null when the switch is absent or carries an unknown value', () => {
    expect(readSidebarCollapsedArgument(['electron', '--type=renderer'])).toBeNull();
    expect(readSidebarCollapsedArgument(['--lmcut-sidebar-collapsed=yes'])).toBeNull();
    expect(readSidebarCollapsedArgument(['--lmcut-sidebar-collapsed='])).toBeNull();
  });
});
