"""FastAPI entrypoint for the CV service.

Internal API called by the Node backend (see docs/CV_ARCHITECTURE.md §6). Run:
    uvicorn app.main:app --port 8000
"""
from __future__ import annotations

import logging
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from .config import settings
from .jobs import store

logging.basicConfig(level=logging.INFO)

app = FastAPI(title="Football CV Service", version="0.1.0")


class CreateJobRequest(BaseModel):
    video_id: str
    video_path: str


@app.get("/health")
def health() -> dict:
    return {
        "ok": True,
        "models_ready": settings.models_ready(),
        "device": settings.device,
        "sample_fps": settings.sample_fps,
    }


@app.post("/jobs")
def create_job(req: CreateJobRequest) -> dict:
    job = store.create(req.video_id, req.video_path)
    return {"job_id": job.id, "status": job.status}


@app.get("/jobs/{job_id}")
def get_job(job_id: str) -> dict:
    job = store.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return {"job_id": job.id, "status": job.status, "progress": job.progress, "error": job.error}


@app.get("/jobs/{job_id}/result")
def get_result(job_id: str) -> dict:
    job = store.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.status != "done" or job.result is None:
        raise HTTPException(status_code=409, detail=f"Job not finished (status={job.status})")
    return job.result.model_dump()
