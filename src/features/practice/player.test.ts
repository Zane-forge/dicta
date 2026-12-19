import { describe, expect, it } from "vitest";
import { type AudioLike, SentencePlayer } from "./player";

class FakeAudio implements AudioLike {
  src = "";
  currentTime = 0;
  playbackRate = 1;
  duration = 4;
  playCount = 0;
  paused = false;
  nextPlay: () => Promise<void> = () => Promise.resolve();
  private listeners = new Map<string, Set<() => void>>();

  play(): Promise<void> {
    this.playCount += 1;
    this.paused = false;
    return this.nextPlay();
  }

  pause(): void {
    this.paused = true;
  }

  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }
}

function deferred(): { promise: Promise<void>; resolve: () => void; reject: (error: Error) => void } {
  let resolve: () => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("SentencePlayer", () => {
  it("进入一句就播放，播完图标状态回到空闲", async () => {
    const created: FakeAudio[] = [];
    const player = new SentencePlayer(() => {
      const audio = new FakeAudio();
      created.push(audio);
      return audio;
    });
    player.load("audio/000.mp3");
    await flush();
    expect(player.phase).toBe("playing");
    expect(created[0]?.playCount).toBe(1);
    created[0]?.emit("ended");
    expect(player.phase).toBe("idle");
  });

  it("页面不在前台时不播放，点开始后才出声", async () => {
    const created: FakeAudio[] = [];
    const player = new SentencePlayer(
      () => {
        const audio = new FakeAudio();
        created.push(audio);
        return audio;
      },
      () => false,
    );
    player.load("audio/000.mp3");
    await flush();
    expect(player.phase).toBe("blocked");
    expect(created[0]?.playCount).toBe(0);
    player.start();
    await flush();
    expect(player.phase).toBe("playing");
    expect(created[0]?.playCount).toBe(1);
  });

  it("浏览器拦截自动播放时停在开始，点一次后可以播放", async () => {
    let allow = false;
    const player = new SentencePlayer(() => {
      const audio = new FakeAudio();
      audio.nextPlay = () =>
        allow ? Promise.resolve() : Promise.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
      return audio;
    });
    player.load("audio/000.mp3");
    await flush();
    expect(player.phase).toBe("blocked");
    allow = true;
    player.start();
    await flush();
    expect(player.phase).toBe("playing");
  });

  it("文件加载失败时不被自动播放拦截盖掉", async () => {
    const created: FakeAudio[] = [];
    let rejectPlay: (error: Error) => void = () => {};
    const player = new SentencePlayer(() => {
      const audio = new FakeAudio();
      audio.nextPlay = () =>
        new Promise((_, reject) => {
          rejectPlay = reject;
        });
      created.push(audio);
      return audio;
    });
    player.load("audio/missing.mp3");
    created[0]?.emit("error");
    rejectPlay(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
    await flush();
    expect(player.phase).toBe("error");
  });

  it("加载失败可以重试", async () => {
    const created: FakeAudio[] = [];
    let fail = true;
    const player = new SentencePlayer(() => {
      const audio = new FakeAudio();
      audio.nextPlay = () => (fail ? new Promise(() => {}) : Promise.resolve());
      created.push(audio);
      return audio;
    });
    player.load("audio/000.mp3");
    created[0]?.emit("error");
    expect(player.phase).toBe("error");
    fail = false;
    player.retry();
    await flush();
    expect(created).toHaveLength(2);
    expect(player.phase).toBe("playing");
  });

  it("重听从句首再播，过期的播放失败不影响当前句", async () => {
    const created: FakeAudio[] = [];
    const gates: ReturnType<typeof deferred>[] = [];
    const player = new SentencePlayer(() => {
      const audio = new FakeAudio();
      audio.nextPlay = () => {
        const gate = deferred();
        gates.push(gate);
        return gate.promise;
      };
      created.push(audio);
      return audio;
    });
    player.load("audio/000.mp3");
    created[0].currentTime = 4;
    player.replay();
    expect(created[0]?.currentTime).toBe(0);
    expect(created[0]?.playCount).toBe(2);
    player.load("audio/001.mp3");
    gates[0]?.reject(Object.assign(new Error("abort"), { name: "AbortError" }));
    gates[1]?.reject(Object.assign(new Error("abort"), { name: "AbortError" }));
    await flush();
    expect(player.phase).not.toBe("error");
    gates[2]?.resolve();
    await flush();
    expect(player.phase).toBe("playing");
    expect(created[1]?.src).toBe("audio/001.mp3");
  });

  it("halt 停播但保留当前句，过期的 play 不会再把状态改回 playing", async () => {
    const gate = deferred();
    const created: FakeAudio[] = [];
    const player = new SentencePlayer(() => {
      const audio = new FakeAudio();
      audio.nextPlay = () => gate.promise;
      created.push(audio);
      return audio;
    });
    player.load("audio/000.mp3");
    player.halt();
    expect(created[0]?.paused).toBe(true);
    expect(player.phase).toBe("idle");
    gate.resolve();
    await flush();
    expect(player.phase).toBe("idle");
  });

  it("暂停停在当前位置，继续接着播", async () => {
    const created: FakeAudio[] = [];
    const player = new SentencePlayer(() => {
      const audio = new FakeAudio();
      created.push(audio);
      return audio;
    });
    player.load("audio/000.mp3");
    await flush();
    created[0].currentTime = 1.2;
    player.pause();
    expect(player.phase).toBe("paused");
    expect(created[0]?.paused).toBe(true);
    expect(created[0]?.currentTime).toBe(1.2);
    player.resume();
    await flush();
    expect(player.phase).toBe("playing");
    expect(created[0]?.currentTime).toBe(1.2);
    expect(created[0]?.playCount).toBe(2);
  });

  it("暂停会让还没结束的 play 失效", async () => {
    const gates: ReturnType<typeof deferred>[] = [];
    const created: FakeAudio[] = [];
    const player = new SentencePlayer(() => {
      const audio = new FakeAudio();
      audio.nextPlay = () => {
        const gate = deferred();
        gates.push(gate);
        return gate.promise;
      };
      created.push(audio);
      return audio;
    });
    player.load("audio/000.mp3");
    gates[0]?.resolve();
    await flush();
    player.replay();
    player.pause();
    gates[1]?.resolve();
    await flush();
    expect(player.phase).toBe("paused");
    expect(created[0]?.currentTime).toBe(0);
  });

  it("播完后再继续会从头播放", async () => {
    const created: FakeAudio[] = [];
    const player = new SentencePlayer(() => {
      const audio = new FakeAudio();
      created.push(audio);
      return audio;
    });
    player.load("audio/000.mp3");
    await flush();
    created[0].currentTime = 4;
    created[0]?.emit("ended");
    expect(player.phase).toBe("idle");
    player.toggle();
    expect(created[0]?.currentTime).toBe(0);
    await flush();
    expect(player.phase).toBe("playing");
    expect(created[0]?.playCount).toBe(2);
  });

  it("倍速记在播放器上，换句仍然用这一档", async () => {
    const created: FakeAudio[] = [];
    const player = new SentencePlayer(() => {
      const audio = new FakeAudio();
      created.push(audio);
      return audio;
    });
    player.setPlaybackRate(1.25);
    player.load("audio/000.mp3");
    expect(created[0]?.playbackRate).toBe(1.25);
    player.load("audio/001.mp3");
    expect(created[1]?.playbackRate).toBe(1.25);
    player.setPlaybackRate(0.75);
    expect(created[1]?.playbackRate).toBe(0.75);
    expect(player.playbackRate).toBe(0.75);
  });
});
