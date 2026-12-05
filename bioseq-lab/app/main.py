"""FastAPI backend: wraps the notebook pipeline and serves the 3D frontend."""
from __future__ import annotations

import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import pipeline, samples

app = FastAPI(title="BioSeq Lab", version="1.0.0")
STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


class AnalyzeRequest(BaseModel):
    sequence: str = Field(..., min_length=1, max_length=200_000)
    seq_type: Optional[str] = Field(None, pattern="^(DNA|RNA|Protein)$")
    min_orf: int = Field(100, ge=30, le=3000)


class BlastRequest(BaseModel):
    sequence: str = Field(..., min_length=1, max_length=200_000)
    seq_type: Optional[str] = Field(None, pattern="^(DNA|RNA|Protein)$")


# ---- background BLAST jobs (NCBI takes 30 s - several minutes) -------------
JOBS: Dict[str, Dict[str, Any]] = {}
JOBS_LOCK = threading.Lock()
EXECUTOR = ThreadPoolExecutor(max_workers=2)
MAX_ACTIVE_JOBS = 4
JOB_TTL = 3600


def _prune() -> None:
    now = time.time()
    for jid in [k for k, v in JOBS.items() if now - v["created"] > JOB_TTL]:
        JOBS.pop(jid, None)


def _run_job(job_id: str, sequence: str, seq_type: str) -> None:
    with JOBS_LOCK:
        JOBS[job_id]["status"] = "running"
        JOBS[job_id]["started"] = time.time()
    try:
        result = pipeline.database_search(sequence, seq_type)
        with JOBS_LOCK:
            JOBS[job_id].update(status="done", result=result, finished=time.time())
    except Exception as exc:  # network / NCBI errors
        with JOBS_LOCK:
            JOBS[job_id].update(status="error", error=str(exc)[:300], finished=time.time())


# ---- routes ----------------------------------------------------------------
@app.get("/api/health")
def health() -> Dict[str, str]:
    return {"status": "ok"}


@app.get("/api/samples")
def get_samples() -> Dict[str, str]:
    return {"dna": samples.DNA, "protein": samples.PROTEIN}


@app.post("/api/analyze")
def analyze(req: AnalyzeRequest) -> Dict[str, Any]:
    seq = pipeline.clean_sequence(req.sequence)
    if not seq:
        raise HTTPException(400, "No sequence letters found in the input.")
    if len(seq) > pipeline.MAX_QC_LENGTH:
        raise HTTPException(413, f"Sequence too long (max {pipeline.MAX_QC_LENGTH:,}).")
    return pipeline.quick_analysis(seq, req.seq_type, req.min_orf)


@app.post("/api/blast")
def start_blast(req: BlastRequest) -> Dict[str, str]:
    seq = pipeline.clean_sequence(req.sequence)
    qc = pipeline.validate_sequence(seq, req.seq_type)
    if not qc["is_valid"]:
        raise HTTPException(400, "Sequence failed QC: " + "; ".join(qc["issues"]))
    if len(seq) > pipeline.MAX_BLAST_LENGTH:
        raise HTTPException(413, f"BLAST limited to {pipeline.MAX_BLAST_LENGTH:,} residues on this server.")

    with JOBS_LOCK:
        _prune()
        active = sum(1 for j in JOBS.values() if j["status"] in ("queued", "running"))
        if active >= MAX_ACTIVE_JOBS:
            raise HTTPException(429, "Server is busy with other BLAST searches. Try again shortly.")
        job_id = uuid.uuid4().hex[:12]
        JOBS[job_id] = {"status": "queued", "created": time.time()}
    EXECUTOR.submit(_run_job, job_id, seq, qc["seq_type"])
    return {"job_id": job_id}


@app.get("/api/blast/{job_id}")
def blast_status(job_id: str) -> Dict[str, Any]:
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "Unknown or expired job.")
        out = {"status": job["status"], "elapsed": round(time.time() - job["created"], 1)}
        if job["status"] == "done":
            out["result"] = job["result"]
        if job["status"] == "error":
            out["error"] = job["error"]
        return out


# Static frontend last, so /api/* wins.
app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
