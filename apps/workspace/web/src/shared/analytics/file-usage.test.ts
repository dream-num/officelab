import { describe, expect, it } from "vitest";
import { createActiveTimeTracker, utcDayKey } from "./file-usage";

describe("active time tracker", () => {
  it("accumulates only while visible, focused and not idle", () => {
    let now = 0;
    const tracker = createActiveTimeTracker(() => now);
    now = 5_000;
    tracker.sample();
    expect(tracker.activeMs()).toBe(5_000);

    tracker.setFocused(false);
    now = 15_000;
    tracker.sample();
    expect(tracker.activeMs()).toBe(5_000);

    tracker.setFocused(true);
    now = 20_000;
    tracker.sample();
    expect(tracker.activeMs()).toBe(10_000);

    tracker.setVisible(false);
    now = 30_000;
    tracker.sample();
    expect(tracker.activeMs()).toBe(10_000);
  });

  it("pauses after 60 seconds without activity and resumes on input", () => {
    let now = 0;
    const tracker = createActiveTimeTracker(() => now);
    now = 40_000;
    tracker.sample();
    expect(tracker.activeMs()).toBe(40_000);

    // Visible and focused time counts only until 60 seconds after the last input.
    now = 100_000;
    tracker.sample();
    expect(tracker.activeMs()).toBe(60_000);
    now = 130_000;
    tracker.sample();
    expect(tracker.activeMs()).toBe(60_000);
    expect(tracker.isActive()).toBe(false);

    tracker.noteActivity();
    now = 140_000;
    tracker.sample();
    expect(tracker.activeMs()).toBe(70_000);
  });

  it("computes UTC day keys", () => {
    expect(utcDayKey(Date.UTC(2026, 0, 2, 23, 59))).toBe("2026-01-02");
    expect(utcDayKey(Date.UTC(2026, 0, 3, 0, 0))).toBe("2026-01-03");
  });
});
