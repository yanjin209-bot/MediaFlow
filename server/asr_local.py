"""MediaFlow 本地语音识别（faster-whisper）
用法：python asr_local.py <音频文件> <模型名> <模型目录> [语言]
标准输出逐行输出 JSON：
  {"type":"info","language":"zh","duration":114.2}
  {"type":"segment","start":0.0,"end":2.4,"text":"..."}
  {"type":"done"}
出错时输出 {"type":"error","message":"..."} 并以非零码退出。
"""
import json
import os
import sys


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def load_wav(path):
    import wave
    import numpy as np
    with wave.open(path, "rb") as w:
        if w.getsampwidth() != 2 or w.getnchannels() != 1 or w.getframerate() != 16000:
            raise ValueError("需要 16kHz 单声道 16 位 WAV")
        samples = np.empty(w.getnframes(), dtype=np.float32)
        block_frames = 16000 * 10
        for start in range(0, len(samples), block_frames):
            count = min(block_frames, len(samples) - start)
            block = np.frombuffer(w.readframes(count), dtype="<i2")
            if len(block) != count:
                raise ValueError("WAV 采样数据不完整")
            np.multiply(block, 1.0 / 32768.0, out=samples[start:start + count], dtype=np.float32)
    return samples


def main():
    if len(sys.argv) < 4:
        emit({"type": "error", "message": "参数不足"})
        sys.exit(2)
    audio, model_name, model_dir = sys.argv[1], sys.argv[2], sys.argv[3]
    language = sys.argv[4] if len(sys.argv) > 4 and sys.argv[4] else None
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        emit({"type": "error", "code": "NOT_INSTALLED", "message": "未安装 faster-whisper"})
        sys.exit(3)

    threads = max(1, (os.cpu_count() or 4) - 1)
    model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=threads, download_root=model_dir)
    # 服务端已用 FFmpeg 转成 16kHz 单声道 PCM WAV，这里直接读取采样，避免依赖 PyAV 解码（新版 PyAV 与 faster-whisper 不兼容）
    audio = load_wav(audio)

    # 先识别语言；中文时加入简体提示，提升标点与简体输出
    if language is None:
        if hasattr(model, "detect_language"):
            language, _, _ = model.detect_language(audio=audio, vad_filter=True)
        else:
            _, info = model.transcribe(audio, beam_size=1, vad_filter=True)
            language = info.language
    prompt = "以下是普通话的句子，请使用简体中文并加上标点。" if language == "zh" else None

    segments, info = model.transcribe(
        audio,
        language=language,
        beam_size=5,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 500},
        initial_prompt=prompt,
        condition_on_previous_text=False,
    )
    emit({"type": "info", "language": info.language, "duration": info.duration})
    for s in segments:
        text = s.text.strip()
        if text:
            emit({"type": "segment", "start": round(s.start, 3), "end": round(s.end, 3), "text": text})
    emit({"type": "done"})


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001
        emit({"type": "error", "message": str(e)[:300]})
        sys.exit(1)
