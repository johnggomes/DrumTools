import os
import shutil
import json

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, UploadFile, File
from sqlalchemy.orm import Session
from sqlalchemy import desc

from ..database import get_db, DATABASE_URL
from ..models import Job, Section
from ..schemas import CreateJobBody, JobOut, JobDetailOut, SectionOut
from ..audio.processor import process_audio

router = APIRouter()

JOBS_DIR = os.path.join(os.path.dirname(__file__), "..", "jobs_dir")


def _job_to_out(job: Job) -> JobOut:
    return JobOut.model_validate(job)


def _job_to_detail(job: Job) -> JobDetailOut:
    return JobDetailOut.model_validate(job)


# ── List all jobs ──────────────────────────────────────────────────────────────

@router.get("/jobs", response_model=list[JobOut])
def list_jobs(db: Session = Depends(get_db)):
    jobs = db.query(Job).order_by(desc(Job.created_at)).all()
    return [_job_to_out(j) for j in jobs]


# ── Create job from YouTube URL ────────────────────────────────────────────────

@router.post("/jobs", response_model=JobOut, status_code=201)
def create_job(body: CreateJobBody, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    job = Job(youtube_url=body.youtube_url, status="pending")
    db.add(job)
    db.commit()
    db.refresh(job)
    background_tasks.add_task(process_audio, job.id, "youtube", body.youtube_url, DATABASE_URL)
    return _job_to_out(job)


# ── Create job from uploaded file ──────────────────────────────────────────────
# NOTE: must be registered before /{job_id} routes to avoid path collision

@router.post("/jobs/upload", response_model=JobOut, status_code=201)
async def upload_job(background_tasks: BackgroundTasks, file: UploadFile = File(...), db: Session = Depends(get_db)):
    allowed_types = {"audio/mpeg", "audio/wav", "audio/ogg", "audio/flac", "audio/mp4", "audio/x-m4a", "video/mp4"}
    allowed_exts = {".mp3", ".wav", ".ogg", ".flac", ".m4a", ".mp4"}
    ext = os.path.splitext(file.filename or "")[1].lower()
    if file.content_type not in allowed_types and ext not in allowed_exts:
        raise HTTPException(status_code=400, detail="Unsupported file type")

    job = Job(title=file.filename, status="pending")
    db.add(job)
    db.commit()
    db.refresh(job)

    # Save upload to the job directory so the processor can find it
    upload_dir = os.path.join(JOBS_DIR, job.id)
    os.makedirs(upload_dir, exist_ok=True)
    upload_path = os.path.join(upload_dir, f"upload{ext}")
    with open(upload_path, "wb") as f:
        content = await file.read()
        f.write(content)

    background_tasks.add_task(process_audio, job.id, "file", upload_path, DATABASE_URL)
    return _job_to_out(job)


# ── Get job detail + sections ──────────────────────────────────────────────────

@router.get("/jobs/{job_id}", response_model=JobDetailOut)
def get_job(job_id: str, db: Session = Depends(get_db)):
    job = db.query(Job).filter(Job.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return _job_to_detail(job)


# ── Delete job ─────────────────────────────────────────────────────────────────

@router.delete("/jobs/{job_id}", status_code=204)
def delete_job(job_id: str, db: Session = Depends(get_db)):
    job = db.query(Job).filter(Job.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    db.delete(job)
    db.commit()

    job_dir = os.path.join(JOBS_DIR, job_id)
    if os.path.exists(job_dir):
        shutil.rmtree(job_dir)


# ── Get waveform ───────────────────────────────────────────────────────────────

@router.get("/jobs/{job_id}/waveform")
def get_waveform(job_id: str, db: Session = Depends(get_db)):
    job = db.query(Job).filter(Job.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    waveform_path = os.path.join(JOBS_DIR, job_id, "waveform.json")
    if not os.path.exists(waveform_path):
        raise HTTPException(status_code=404, detail="Waveform not ready")
    with open(waveform_path) as f:
        return json.load(f)
