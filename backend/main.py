import os
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .database import init_db
from .routes import health, jobs

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s — %(message)s")

JOBS_DIR = os.path.join(os.path.dirname(__file__), "jobs_dir")


@asynccontextmanager
async def lifespan(app: FastAPI):
    os.makedirs(JOBS_DIR, exist_ok=True)
    init_db()
    yield


app = FastAPI(title="Drum Separator", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router, prefix="/api")
app.include_router(jobs.router, prefix="/api")

# Serve audio + waveform files — StaticFiles handles Range headers natively,
# which browsers require for audio seeking.
app.mount("/files", StaticFiles(directory=JOBS_DIR), name="files")
