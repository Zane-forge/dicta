"""Persistent local Kokoro-82M ONNX TTS daemon communicating over stdio JSON lines."""
import hashlib
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from kokoro_onnx import Kokoro

RATE = 24000


def emit(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def encode_and_verify(samples: np.ndarray, output: Path) -> np.ndarray:
    audio_format = ["-f", "f32le", "-ar", str(RATE), "-ac", "1"]
    ffmpeg = ["ffmpeg", "-v", "error", "-nostdin", "-y"]
    output.parent.mkdir(parents=True, exist_ok=True)
    temp = output.with_suffix(".partial.mp3")
    try:
        subprocess.run(
            ffmpeg + audio_format + ["-i", "pipe:0", "-c:a", "libmp3lame", "-b:a", "64k", str(temp)],
            check=True,
            input=samples.astype("<f4").tobytes(),
        )
        decoded = subprocess.check_output(ffmpeg + ["-i", str(temp)] + audio_format + ["pipe:1"])
        pcm = np.frombuffer(decoded, dtype="<f4")
        if abs(len(pcm) - len(samples)) > RATE * 0.04 or not len(pcm) or not np.isfinite(pcm).all():
            raise ValueError(f"Duration or decode verification failed: {output.name}")
        if float(np.max(np.abs(pcm))) < 0.005:
            raise ValueError(f"Silent output after MP3 encode: {output.name}")
        temp.replace(output)
        return pcm
    finally:
        temp.unlink(missing_ok=True)


def render_sentences(kokoro: Kokoro, sentences: list[dict], voice: dict, speed: float):
    offsets: list[tuple[int, int]] = []
    chunks: list[np.ndarray] = []
    cursor = 0
    for i, item in enumerate(sentences):
        if i:
            pause = 0.24 if sentences[i - 1]["turn"] != item["turn"] else 0.12
            silence = np.zeros(round(RATE * pause), dtype=np.float32)
            chunks.append(silence)
            cursor += len(silence)
        speaker = item["speaker"]
        voice_id = voice[speaker]
        data, rate = kokoro.create(item["text"], voice=voice_id, speed=speed, lang=voice["lang"])
        if rate != RATE or not len(data) or not np.isfinite(data).all() or float(np.max(np.abs(data))) < 0.01:
            raise ValueError(f"Silent or invalid Kokoro synthesis on sentence {i}")
        offsets.append((cursor, cursor + len(data)))
        chunks.append(data.astype(np.float32, copy=False))
        cursor += len(data)
    return np.concatenate(chunks), offsets


def fit_duration(
    pcm: np.ndarray,
    offsets: list[tuple[int, int]],
    target_min: float,
    target_max: float,
    hard_min: float,
    hard_max: float,
):
    seconds = len(pcm) / RATE
    if target_min <= seconds <= target_max:
        return pcm, offsets, 1.0
    gap = sum(a - offsets[i - 1][1] for i, (a, _) in enumerate(offsets) if i)
    desired = (target_min + 1.0) if seconds < target_min else (target_max - 1.0)
    raw_factor = (len(pcm) - gap) / max(1.0, (RATE * desired - gap))
    factor = max(0.86, min(1.14, raw_factor))
    if abs(factor - 1.0) < 0.005:
        if not (hard_min <= seconds <= hard_max):
            raise ValueError(f"Duration {seconds:.2f}s outside allowed {hard_min}-{hard_max}s")
        return pcm, offsets, 1.0

    chunks: list[np.ndarray] = []
    adjusted: list[tuple[int, int]] = []
    cursor = 0
    fmt = ["-f", "f32le", "-ar", str(RATE), "-ac", "1"]
    for i, (a, b) in enumerate(offsets):
        if i:
            silence = pcm[offsets[i - 1][1]:a]
            chunks.append(silence)
            cursor += len(silence)
        raw = subprocess.check_output(
            ["ffmpeg", "-v", "error", "-nostdin", *fmt, "-i", "pipe:0", "-af", f"atempo={factor:.6f}", *fmt, "pipe:1"],
            input=pcm[a:b].astype("<f4").tobytes(),
        )
        chunk = np.frombuffer(raw, dtype="<f4")
        chunks.append(chunk)
        adjusted.append((cursor, cursor + len(chunk)))
        cursor += len(chunk)
    out = np.concatenate(chunks)
    final_sec = len(out) / RATE
    if not (hard_min <= final_sec <= hard_max):
        raise ValueError(f"Adjusted duration {final_sec:.2f}s outside allowed {hard_min}-{hard_max}s")
    return out, adjusted, round(factor, 5)


def handle_request(kokoro: Kokoro, req: dict) -> dict:
    t0 = time.monotonic()
    out_dir = Path(req["outDir"])
    out_dir.mkdir(parents=True, exist_ok=True)
    part_no = int(req["partNo"])
    voice = req["voice"]
    speed = float(req.get("speed", 0.85))
    target_min = float(req.get("targetMinSec", 45.0))
    target_max = float(req.get("targetMaxSec", 55.0))
    hard_min = float(req.get("minDurationSec", 40.0))
    hard_max = float(req.get("maxDurationSec", 60.0))
    sentences = req["sentences"]

    pcm, offsets = render_sentences(kokoro, sentences, voice, speed)
    raw_sec = len(pcm) / RATE
    inference_ms = round((time.monotonic() - t0) * 1000, 1)

    pcm, offsets, tempo = fit_duration(pcm, offsets, target_min, target_max, hard_min, hard_max)
    peak = float(np.max(np.abs(pcm)))
    if peak <= 0:
        raise ValueError("Silent combined waveform")
    pcm = pcm * (0.93 / peak)

    t_enc = time.monotonic()
    full_name = f"part-{part_no}.mp3"
    full_path = out_dir / full_name
    decoded = encode_and_verify(pcm, full_path)

    clip_dir = out_dir / "clips"
    clip_dir.mkdir(parents=True, exist_ok=True)
    out_sentences = []
    for i, (item, (a, b)) in enumerate(zip(sentences, offsets, strict=True)):
        if float(np.max(np.abs(decoded[a:b]))) < 0.005:
            raise ValueError(f"Silent interval in full MP3 for sentence {i}")
        clip_rel = f"clips/part-{part_no}-{i:02d}.mp3"
        encode_and_verify(pcm[a:b], out_dir / clip_rel)
        out_sentences.append(
            {
                "index": int(item.get("index", i)),
                "audio": clip_rel,
                "start": round(a / RATE, 6),
                "end": round(b / RATE, 6),
            }
        )

    sha256 = hashlib.sha256(full_path.read_bytes()).hexdigest()
    encode_ms = round((time.monotonic() - t_enc) * 1000, 1)
    total_ms = round((time.monotonic() - t0) * 1000, 1)
    return {
        "id": req["id"],
        "ok": True,
        "audio": full_name,
        "sha256": sha256,
        "bytes": full_path.stat().st_size,
        "durationSec": round(len(decoded) / RATE, 6),
        "initialDurationSec": round(raw_sec, 3),
        "speed": speed,
        "tempo": tempo,
        "inferenceMs": inference_ms,
        "encodeMs": encode_ms,
        "totalMs": total_ms,
        "sentences": out_sentences,
    }


def main() -> None:
    model_dir = Path(os.environ.get("KOKORO_MODEL_DIR", "experiments/cost-dashboard/data/kokoro-models"))
    threads = max(1, int(os.environ.get("KOKORO_THREADS", "2")))
    t0 = time.monotonic()
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = threads
    opts.inter_op_num_threads = 1
    session = ort.InferenceSession(
        str(model_dir / "kokoro-v1.0.onnx"),
        sess_options=opts,
        providers=["CPUExecutionProvider"],
    )
    kokoro = Kokoro.from_session(session, str(model_dir / "voices-v1.0.bin"))
    emit({"event": "ready", "loadMs": round((time.monotonic() - t0) * 1000, 1), "threads": threads})

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            if req.get("cmd") == "ping":
                emit({"id": req_id, "ok": True, "pong": True})
                continue
            if req.get("cmd") == "shutdown":
                emit({"id": req_id, "ok": True})
                break
            emit(handle_request(kokoro, req))
        except Exception as err:
            emit({"id": req_id, "ok": False, "error": f"{type(err).__name__}: {err}"})


if __name__ == "__main__":
    main()
