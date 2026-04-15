from datetime import datetime
from pydantic import BaseModel, ConfigDict


class SectionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    job_id: str
    label: str
    start_time: float
    end_time: float


class JobOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    youtube_url: str | None
    title: str | None
    thumbnail_url: str | None
    status: str
    error_message: str | None
    duration: float | None
    bpm: float | None
    created_at: datetime
    completed_at: datetime | None


class JobDetailOut(JobOut):
    sections: list[SectionOut] = []


class CreateJobBody(BaseModel):
    youtube_url: str
