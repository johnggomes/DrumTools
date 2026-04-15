"""
Audio processing pipeline for Drum Separator.
Called as a FastAPI BackgroundTask in a thread.
"""

import os
import json
import subprocess
import traceback
import logging
from datetime import datetime, timezone

logger = logging.getLogger(__name__)

JOBS_DIR = os.path.join(os.path.dirname(__file__), "..", "jobs_dir")


# ── DB helpers ─────────────────────────────────────────────────────────────────

def _get_session(db_url: str):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    engine = create_engine(db_url, connect_args={"check_same_thread": False})
    return sessionmaker(bind=engine)()


def _update_job(session, job_id: str, **fields):
    from ..models import Job
    job = session.get(Job, job_id)
    if job:
        for k, v in fields.items():
            setattr(job, k, v)
        session.commit()


def _insert_sections(session, job_id: str, sections: list[dict]):
    from ..models import Section
    for s in sections:
        session.add(Section(
            job_id=job_id,
            label=s["label"],
            start_time=s["start_time"],
            end_time=s["end_time"],
        ))
    session.commit()


# ── Audio utilities ────────────────────────────────────────────────────────────

def download_youtube(url: str, output_dir: str) -> dict:
    import yt_dlp
    ydl_opts = {
        "format": "bestaudio/best",
        "postprocessors": [{"key": "FFmpegExtractAudio", "preferredcodec": "wav"}],
        "outtmpl": os.path.join(output_dir, "original.%(ext)s"),
        "quiet": True,
        "no_warnings": True,
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=True)
        return {
            "title": info.get("title", "Unknown"),
            "thumbnail": info.get("thumbnail"),
        }


def to_wav(input_path: str, output_path: str):
    subprocess.run(
        ["ffmpeg", "-i", input_path, "-ar", "44100", "-ac", "2", output_path, "-y"],
        capture_output=True, check=True,
    )


def to_mp3(input_path: str, output_path: str):
    subprocess.run(
        ["ffmpeg", "-i", input_path, "-q:a", "2", output_path, "-y"],
        capture_output=True, check=True,
    )


def separate_stems(audio_path: str, output_dir: str) -> tuple[float, int]:
    import librosa
    import soundfile as sf
    import numpy as np

    logger.info("Loading audio for stem separation")
    demucs_ok = False

    try:
        import torch
        from demucs.pretrained import get_model
        from demucs.apply import apply_model

        y44, sr44 = librosa.load(audio_path, sr=44100, mono=False)
        duration = float(y44.shape[-1] / sr44 if y44.ndim > 1 else len(y44) / sr44)

        if y44.ndim == 1:
            y_stereo = np.stack([y44, y44], axis=0)
        else:
            y_stereo = y44[:2]

        wav = torch.tensor(y_stereo, dtype=torch.float32).unsqueeze(0)

        model = get_model("htdemucs_ft")
        model.eval()

        device = "cpu"
        logger.info(f"Running demucs on device={device}")

        with torch.no_grad():
            sources = apply_model(
                model, wav, device=device,
                shifts=1, split=True, overlap=0.25,
            )

        src_names = model.sources  # ['drums', 'bass', 'other', 'vocals']
        src_np = sources[0].numpy()  # (4, 2, samples)

        drums_idx = src_names.index("drums")
        other_idx = [i for i, n in enumerate(src_names) if n != "drums"]

        drums = src_np[drums_idx].T                                    # (samples, 2) stereo
        harmonic = np.sum([src_np[i] for i in other_idx], axis=0).T  # (samples, 2) stereo

        out_sr = sr44
        demucs_ok = True
        logger.info("Demucs separation completed")

    except Exception as e:
        logger.warning(f"Demucs failed ({e}), falling back to HPSS")

    if not demucs_ok:
        import librosa
        import numpy as np
        y, sr = librosa.load(audio_path, sr=22050, mono=True)
        duration = float(len(y) / sr)

        D = librosa.stft(y, n_fft=4096, hop_length=1024)
        H, P = librosa.decompose.hpss(D, kernel_size=31, margin=(2.0, 10.0))

        harmonic = librosa.istft(H, hop_length=1024, length=len(y))
        drums = librosa.istft(P, hop_length=1024, length=len(y))
        out_sr = sr

    def normalize(x, target=0.85):
        import numpy as np
        peak = float(np.max(np.abs(x)))
        return (x * target / peak) if peak > 1e-6 else x

    drums = normalize(drums)
    harmonic = normalize(harmonic)

    drums_wav = os.path.join(output_dir, "drums.wav")
    harmonic_wav = os.path.join(output_dir, "harmonic.wav")
    sf.write(drums_wav, drums, out_sr)
    sf.write(harmonic_wav, harmonic, out_sr)

    to_mp3(drums_wav, os.path.join(output_dir, "drums.mp3"))
    to_mp3(harmonic_wav, os.path.join(output_dir, "harmonic.mp3"))
    to_mp3(audio_path, os.path.join(output_dir, "original.mp3"))

    os.remove(drums_wav)
    os.remove(harmonic_wav)

    return duration, out_sr


def detect_bpm(audio_path: str) -> float:
    import librosa
    y, sr = librosa.load(audio_path, sr=22050)
    tempo, _ = librosa.beat.beat_track(y=y, sr=sr)
    if hasattr(tempo, "__len__"):
        tempo = float(tempo[0])
    return float(tempo)


def detect_sections(audio_path: str) -> list[dict]:
    import librosa
    import numpy as np

    y, sr = librosa.load(audio_path, sr=22050)
    duration = float(len(y) / sr)
    hop = 512

    tempo, beat_frames = librosa.beat.beat_track(y=y, sr=sr, hop_length=hop)
    beat_times = librosa.frames_to_time(beat_frames, sr=sr, hop_length=hop)
    n_beats = len(beat_frames)

    num_sections = min(7, max(3, int(duration / 40)))
    boundary_times = []

    if n_beats >= 8:
        try:
            chroma = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=hop)
            mfcc = librosa.feature.mfcc(y=y, sr=sr, n_mfcc=13, hop_length=hop)

            chroma_sync = librosa.util.sync(chroma, beat_frames, aggregate=np.median)
            mfcc_sync = librosa.util.sync(mfcc, beat_frames, aggregate=np.median)
            features_sync = np.vstack([chroma_sync, mfcc_sync])

            k_bound = min(num_sections - 1, n_beats - 2)
            if k_bound >= 1:
                seg_idx = librosa.segment.agglomerative(features_sync, k=k_bound)
                min_gap = max(15.0, duration / (num_sections * 2))
                raw = []
                for idx in seg_idx:
                    if 0 < idx < n_beats:
                        t = float(beat_times[idx])
                        if min_gap < t < (duration - min_gap):
                            raw.append(t)
                raw = sorted(set(raw))

                filtered = []
                prev = 0.0
                for t in raw:
                    if t - prev >= min_gap and duration - t >= min_gap:
                        filtered.append(t)
                        prev = t
                boundary_times = filtered
        except Exception:
            boundary_times = []

    if len(boundary_times) < 2:
        boundary_times = [float(duration * i / num_sections) for i in range(1, num_sections)]

    all_times = [0.0] + boundary_times + [duration]
    n_sections = len(all_times) - 1

    chroma = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=hop)
    section_feats = []
    for i in range(n_sections):
        f_start = int(all_times[i] * sr / hop)
        f_end = min(int(all_times[i + 1] * sr / hop), chroma.shape[1])
        if f_start < f_end:
            section_feats.append(np.mean(chroma[:, f_start:f_end], axis=1))
        else:
            section_feats.append(np.zeros(chroma.shape[0]))

    pairwise_sim = np.zeros((n_sections, n_sections))
    for i in range(n_sections):
        for j in range(n_sections):
            ni = np.linalg.norm(section_feats[i])
            nj = np.linalg.norm(section_feats[j])
            if ni > 0 and nj > 0:
                pairwise_sim[i, j] = float(
                    np.dot(section_feats[i], section_feats[j]) / (ni * nj)
                )

    labels_order = ["Intro", "Verse", "Chorus", "Verse", "Chorus", "Bridge", "Chorus", "Outro"]
    assigned = {}

    for i in range(n_sections):
        is_first = (i == 0)
        is_last = (i == n_sections - 1)
        section_frac = (all_times[i + 1] - all_times[i]) / duration

        if is_first and section_frac < 0.35:
            assigned[i] = "Intro"
        elif is_last and section_frac < 0.35:
            assigned[i] = "Outro"
        else:
            best_match = None
            for j in sorted(assigned.keys()):
                if j != i and pairwise_sim[i, j] > 0.90 and assigned[j] not in ("Intro", "Outro"):
                    best_match = assigned[j]
                    break
            if best_match:
                assigned[i] = best_match
            else:
                mid_idx = min(i, len(labels_order) - 2)
                mid_idx = max(1, mid_idx)
                assigned[i] = labels_order[mid_idx]

    return [
        {"label": assigned[i], "start_time": float(all_times[i]), "end_time": float(all_times[i + 1])}
        for i in range(n_sections)
    ]


def generate_waveform(audio_path: str, num_points: int = 1000) -> list[float]:
    import librosa
    import numpy as np

    y, sr = librosa.load(audio_path, sr=22050, mono=True)
    chunk_size = max(1, len(y) // num_points)

    peaks = []
    for i in range(num_points):
        chunk = y[i * chunk_size:(i + 1) * chunk_size]
        peaks.append(float(np.max(np.abs(chunk))) if len(chunk) > 0 else 0.0)

    max_peak = max(peaks) if peaks else 1.0
    if max_peak > 0:
        peaks = [p / max_peak for p in peaks]
    return peaks


# ── Main entry point (called from BackgroundTasks) ─────────────────────────────

def process_audio(job_id: str, source_type: str, source: str, db_url: str):
    """Run the full audio pipeline in a background thread."""
    session = _get_session(db_url)
    output_dir = os.path.join(JOBS_DIR, job_id)
    os.makedirs(output_dir, exist_ok=True)

    try:
        _update_job(session, job_id, status="processing")
        logger.info(f"[{job_id}] started source_type={source_type}")

        audio_path = None

        if source_type == "youtube":
            logger.info(f"[{job_id}] downloading from YouTube")
            info = download_youtube(source, output_dir)

            for fname in os.listdir(output_dir):
                if fname.startswith("original") and fname.endswith(
                    (".wav", ".webm", ".m4a", ".opus")
                ):
                    audio_path = os.path.join(output_dir, fname)
                    break

            if not audio_path:
                raise RuntimeError("Could not find downloaded audio file")

            if not audio_path.endswith(".wav"):
                wav_path = os.path.join(output_dir, "original.wav")
                to_wav(audio_path, wav_path)
                os.remove(audio_path)
                audio_path = wav_path

            _update_job(session, job_id, title=info["title"], thumbnail_url=info.get("thumbnail"))

        elif source_type == "file":
            audio_path = source
            if not audio_path.endswith(".wav"):
                wav_path = os.path.join(output_dir, "original.wav")
                to_wav(audio_path, wav_path)
                audio_path = wav_path
        else:
            raise ValueError(f"Unknown source_type: {source_type}")

        logger.info(f"[{job_id}] separating stems")
        duration, sr = separate_stems(audio_path, output_dir)

        logger.info(f"[{job_id}] detecting BPM")
        bpm = detect_bpm(audio_path)

        logger.info(f"[{job_id}] detecting sections")
        sections = detect_sections(audio_path)

        logger.info(f"[{job_id}] generating waveform")
        waveform = generate_waveform(audio_path)
        with open(os.path.join(output_dir, "waveform.json"), "w") as f:
            json.dump(waveform, f)

        wav_original = os.path.join(output_dir, "original.wav")
        if os.path.exists(wav_original):
            os.remove(wav_original)

        _update_job(session, job_id,
                    status="completed",
                    duration=duration,
                    bpm=bpm,
                    completed_at=datetime.now(timezone.utc))
        _insert_sections(session, job_id, sections)
        logger.info(f"[{job_id}] completed duration={duration:.1f}s bpm={bpm:.1f} sections={len(sections)}")

    except Exception as e:
        tb = traceback.format_exc()
        error_msg = f"{type(e).__name__}: {e}"
        logger.error(f"[{job_id}] failed: {error_msg}\n{tb}")
        try:
            _update_job(session, job_id, status="failed", error_message=error_msg)
        except Exception:
            pass
    finally:
        session.close()
