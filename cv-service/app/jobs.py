"""In-memory job store with background execution.

Sufficient for a single-worker dev/prod deployment. For horizontal scaling,
swap this for a real queue (Redis/RQ, Celery) — the API surface stays the same.
"""
from __future__ import annotations

import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Optional

from .pipeline.runner import run
from .pipeline.schema import AnalysisResult

# Evict finished (done/error) jobs this long after they complete. The Node API
# fetches results immediately on completion and holds the durable copy, so this
# store only needs to keep a job around briefly — long enough to be polled.
# Bounds memory on a long-lived service (the dict would otherwise grow forever).
FINISHED_JOB_TTL_SECONDS = 3600


@dataclass
class Job:
    id: str
    video_id: str
    video_path: str
    status: str = "queued"  # queued | running | done | error
    progress: float = 0.0
    error: Optional[str] = None
    result: Optional[AnalysisResult] = None
    finished_at: Optional[float] = None  # monotonic time when it reached a terminal state


class JobStore:
    def __init__(self) -> None:
        self._jobs: dict[str, Job] = {}
        self._lock = threading.Lock()

    def create(self, video_id: str, video_path: str) -> Job:
        job = Job(id=str(uuid.uuid4()), video_id=video_id, video_path=video_path)
        with self._lock:
            self._evict_expired()
            self._jobs[job.id] = job
        threading.Thread(target=self._run, args=(job.id,), daemon=True).start()
        return job

    def _evict_expired(self) -> None:
        """Drop finished jobs past their TTL. Caller must hold the lock."""
        now = time.monotonic()
        expired = [
            jid
            for jid, j in self._jobs.items()
            if j.finished_at is not None and now - j.finished_at > FINISHED_JOB_TTL_SECONDS
        ]
        for jid in expired:
            del self._jobs[jid]

    def get(self, job_id: str) -> Optional[Job]:
        return self._jobs.get(job_id)

    def _run(self, job_id: str) -> None:
        job = self._jobs[job_id]
        job.status = "running"
        try:
            job.result = run(job.video_id, job.video_path, on_progress=lambda p: setattr(job, "progress", p))
            job.status = "done"
        except Exception as exc:  # noqa: BLE001 — surface any stage failure to the caller
            job.status = "error"
            job.error = str(exc)
        finally:
            job.finished_at = time.monotonic()


store = JobStore()
