import { describe, expect, it } from "vitest";
import {
  addListeningSeconds,
  attachListeningTimeTracker,
  emptyListeningTimeStore,
  loadListeningTimeStore,
  mergeListeningTimeStores,
  parseListeningTimeStore,
} from "./index";

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

class FakeAudio extends EventTarget {
  paused = true;
  ended = false;
}

describe("listeningTime store", () => {
  it("accumulates seconds by Shanghai calendar day and never decreases on merge", () => {
    const storage = createMemoryStorage();
    const t1 = Date.parse("2026-12-23T09:00:00+08:00");
    addListeningSeconds(12, t1, storage);
    addListeningSeconds(8, t1 + 30_000, storage);

    const loaded = loadListeningTimeStore(storage);
    expect(loaded.byDay["2026-12-23"]).toBe(20);

    const merged = mergeListeningTimeStores(loaded, {
      version: 1,
      byDay: {
        "2026-12-22": 45,
        "2026-12-23": 15,
        "2026-12-24": 60,
      },
    });
    expect(merged.byDay).toEqual({
      "2026-12-22": 45,
      "2026-12-23": 20,
      "2026-12-24": 60,
    });
  });

  it("rejects malformed payloads and clamps excessive values", () => {
    expect(parseListeningTimeStore({ version: 2, byDay: {} })).toBeNull();
    const parsed = parseListeningTimeStore({
      version: 1,
      byDay: {
        "2026-12-23": 100000,
        "bad-key": 50,
        "2026-12-24": -5,
      },
    });
    expect(parsed).toEqual({
      version: 1,
      byDay: { "2026-12-23": 86400 },
    });
    expect(emptyListeningTimeStore()).toEqual({ version: 1, byDay: {} });
  });
});

describe("attachListeningTimeTracker", () => {
  it("tracks real playback time, ignores seeking/sleep jumps, and flushes on pause", () => {
    const fake = new FakeAudio();
    let clock = 1000;
    const commits: number[] = [];

    const detach = attachListeningTimeTracker(fake as unknown as HTMLAudioElement, {
      now: () => clock,
      onCommit: (sec) => commits.push(sec),
    });

    // Play for 6 seconds -> flushes 6s (threshold 5s)
    fake.paused = false;
    fake.dispatchEvent(new Event("play"));
    clock += 3000;
    fake.dispatchEvent(new Event("timeupdate"));
    expect(commits).toEqual([]);
    clock += 3200;
    fake.dispatchEvent(new Event("timeupdate"));
    expect(commits).toEqual([6]);

    // Simulate sleep/background jump of 30s -> ignored by MAX_TICK_DELTA_SEC
    clock += 30_000;
    fake.dispatchEvent(new Event("timeupdate"));
    expect(commits).toEqual([6]);

    // Play another 2.1s then pause -> flushes remaining 2.3s -> 2s
    clock += 2100;
    fake.paused = true;
    fake.dispatchEvent(new Event("pause"));
    expect(commits).toEqual([6, 2]);

    // Seeking while paused should not add time
    clock += 5000;
    fake.dispatchEvent(new Event("seeking"));
    fake.dispatchEvent(new Event("seeked"));
    expect(commits).toEqual([6, 2]);

    detach();
  });
});
