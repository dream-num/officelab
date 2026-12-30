import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type PropsWithChildren,
} from "react";
import { captureOfficelab, fileSourceOf, newAnalyticsId } from "./analytics";

const IDLE_MS = 60_000;
const ACTIVE_THRESHOLD_MS = 10_000;

export interface ActiveTimeState {
  readonly visible: boolean;
  readonly focused: boolean;
  readonly lastActivityAt: number;
}

export interface ActiveTimeTracker {
  setVisible(visible: boolean): void;
  setFocused(focused: boolean): void;
  noteActivity(): void;
  sample(): void;
  activeMs(): number;
  isActive(): boolean;
}

/**
 * Accumulates foreground time: only while the page is visible, the window is focused, and the
 * user was active in the last 60 seconds. Paused intervals never count.
 */
export function createActiveTimeTracker(now: () => number = Date.now): ActiveTimeTracker {
  let state: ActiveTimeState = { visible: true, focused: true, lastActivityAt: now() };
  let lastSample = now();
  let active = 0;

  function sample() {
    const current = now();
    if (state.visible && state.focused) {
      // Foreground time stops counting once the idle window ends, even if no event reported the pause.
      const activeUntil = Math.min(current, state.lastActivityAt + IDLE_MS);
      active += Math.max(0, activeUntil - lastSample);
    }
    lastSample = current;
  }

  const tracker: ActiveTimeTracker = {
    setVisible(visible) {
      sample();
      state = { ...state, visible };
    },
    setFocused(focused) {
      sample();
      state = { ...state, focused };
    },
    noteActivity() {
      sample();
      state = { ...state, lastActivityAt: now() };
    },
    sample,
    activeMs: () => active,
    isActive: () => {
      const current = now();
      return state.visible && state.focused && current - state.lastActivityAt < IDLE_MS;
    },
  };
  return tracker;
}

/** A UTC calendar day key, used to emit the 10-second active event once per file per day. */
export function utcDayKey(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

const ACTIVE_KEY_PREFIX = "officelab_active_10s:";

function reachedActiveThreshold(resourceId: string, day: string): boolean {
  try {
    const key = `${ACTIVE_KEY_PREFIX}${day}:${resourceId}`;
    if (window.localStorage.getItem(key) === "1") return true;
    window.localStorage.setItem(key, "1");
    return false;
  } catch {
    return false;
  }
}

export interface FileUsage {
  readonly resourceId: string | undefined;
  readonly fileType: string;
  readonly source: "created" | "uploaded" | "unknown";
  readonly enabled: boolean;
  markEdited(): void;
  markSaved(): void;
}

const FileUsageContext = createContext<FileUsage | null>(null);

export function useFileUsage(): FileUsage | null {
  return useContext(FileUsageContext);
}

/**
 * Tracks one editor session for a Resource: emits `officelab_file_active_10s` after 10 seconds of
 * accumulated foreground time in a UTC day, and `officelab_file_usage_session` when it ends.
 */
export function FileUsageProvider(
  props: PropsWithChildren<{
    readonly resourceId: string | undefined;
    readonly fileType: string;
    readonly enabled: boolean;
  }>,
) {
  const { resourceId, fileType, enabled } = props;
  const source = useMemo(() => fileSourceOf(resourceId), [resourceId]);
  const sessionRef = useRef<{
    tracker: ActiveTimeTracker;
    sessionId: string;
    edited: boolean;
    saved: boolean;
    startedAt: number;
    tenSecondsSent: Set<string>;
    timer: ReturnType<typeof setInterval> | undefined;
  } | null>(null);
  const savedRef = useRef(false);

  useEffect(() => {
    if (!enabled || !resourceId || typeof window === "undefined" || typeof document === "undefined")
      return;
    const startedAt = Date.now();
    const tracker = createActiveTimeTracker();
    const sessionId = newAnalyticsId("fs");
    const session = {
      tracker,
      sessionId,
      edited: false,
      saved: false,
      startedAt,
      tenSecondsSent: new Set<string>(),
      timer: undefined as ReturnType<typeof setInterval> | undefined,
    };
    sessionRef.current = session;
    savedRef.current = false;
    tracker.setVisible(!document.hidden);
    tracker.setFocused(document.hasFocus());

    const onVisibility = () => tracker.setVisible(!document.hidden);
    const onFocus = () => {
      tracker.setFocused(true);
      tracker.noteActivity();
    };
    const onBlur = () => tracker.setFocused(false);
    const onActivity = () => tracker.noteActivity();
    const onPageHide = () => {
      flush("pagehide");
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    window.addEventListener("pointerdown", onActivity, { passive: true });
    window.addEventListener("keydown", onActivity, { passive: true });
    window.addEventListener("wheel", onActivity, { passive: true });
    window.addEventListener("touchstart", onActivity, { passive: true });
    window.addEventListener("pagehide", onPageHide);

    session.timer = setInterval(() => {
      tracker.sample();
      if (tracker.activeMs() >= ACTIVE_THRESHOLD_MS) {
        const day = utcDayKey(Date.now());
        if (!session.tenSecondsSent.has(day) && !reachedActiveThreshold(resourceId, day)) {
          session.tenSecondsSent.add(day);
          captureOfficelab("officelab_file_active_10s", {
            resource_id: resourceId,
            file_type: fileType,
            source,
            active_ms: Math.round(tracker.activeMs()),
          });
        }
      }
    }, 1_000);

    function flush(reason: string) {
      const current = sessionRef.current;
      if (!current) return;
      current.tracker.sample();
      if (current.timer) {
        clearInterval(current.timer);
        current.timer = undefined;
      }
      captureOfficelab("officelab_file_usage_session", {
        resource_id: resourceId,
        file_type: fileType,
        source,
        session_id: current.sessionId,
        active_ms: Math.round(current.tracker.activeMs()),
        opened: true,
        edited: current.edited,
        saved: current.saved,
        end_reason: reason,
      });
      sessionRef.current = null;
    }

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("keydown", onActivity);
      window.removeEventListener("wheel", onActivity);
      window.removeEventListener("touchstart", onActivity);
      window.removeEventListener("pagehide", onPageHide);
      if (session.timer) clearInterval(session.timer);
      flush("unmount");
    };
    // resourceId and fileType define the session; source is derived from resourceId.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, resourceId, fileType]);

  const value = useMemo<FileUsage>(
    () => ({
      resourceId,
      fileType,
      source,
      enabled: enabled && resourceId !== undefined,
      markEdited() {
        const session = sessionRef.current;
        if (session) session.edited = true;
      },
      markSaved() {
        const session = sessionRef.current;
        if (!session || !session.edited || savedRef.current) return;
        savedRef.current = true;
        session.saved = true;
        captureOfficelab("officelab_file_saved", {
          resource_id: resourceId,
          file_type: fileType,
          save_source: "univer_collaboration",
          save_result: "success",
        });
      },
    }),
    [enabled, resourceId, fileType, source],
  );

  return <FileUsageContext.Provider value={value}>{props.children}</FileUsageContext.Provider>;
}
