# BioSeq Lab

Your notebook (`computational_biology_lessons.ipynb`) as a web app:

- **Backend** – FastAPI + Biopython (`app/pipeline.py` is the notebook's QC → ORF → BLAST → annotation pipeline, returning JSON)
- **Frontend** – plain HTML/CSS/JS + Three.js (no build step). A 3D helix is built from your real bases and reacts to typing, mouse, scroll and analysis events.

## Run locally

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
export NCBI_EMAIL="you@example.com"
uvicorn app.main:app --reload
# open http://localhost:8000
```

## Deploy on Render

1. Push this folder to a GitHub repo.
2. Render dashboard → **New → Blueprint** → pick the repo (it reads `render.yaml`).
   (Or **New → Web Service** with build `pip install -r requirements.txt`, start `uvicorn app.main:app --host 0.0.0.0 --port $PORT`.)
3. Set the `NCBI_EMAIL` environment variable to your real email (NCBI requires it).
4. Deploy. Health check path is `/api/health`.

## API

| Method | Path | What it does |
|---|---|---|
| POST | `/api/analyze` | QC + composition + ORFs (instant) |
| POST | `/api/blast` | Starts a BLAST job, returns `job_id` |
| GET | `/api/blast/{job_id}` | Poll: `queued` / `running` / `done` / `error` |
| GET | `/api/samples` | The DNA and protein from the notebook |
| GET | `/api/health` | Render health check |

## Notes

- NCBI BLAST takes 30 s to a few minutes, so it runs as a background job and the page polls it.
- Jobs live in memory. On Render's free plan the service sleeps when idle and a restart drops running jobs; fine for a demo.
- BLAST is capped at 5,000 residues and 4 concurrent jobs to be polite to NCBI and your free instance.

## Changes from the notebook

- Sequence type detection: DNA with `N` or other IUPAC codes was being classed as Protein. Fixed.
- Molecular weight: the notebook passed `"dna"` (lower-case) to Biopython, which raises, so it always reported 0 Da. Now passes `"DNA"` / `"RNA"` / `"protein"`.
- ORFs always run for DNA/RNA (the notebook only ran them for novel sequences), and nested ATGs inside an ORF are skipped.
