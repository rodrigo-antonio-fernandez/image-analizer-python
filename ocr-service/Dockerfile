# PaddleOCR CPU image. Uses a slim Python base + the system libs Paddle/OpenCV need.
FROM python:3.10-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    # PaddleOCR caches downloaded models here; keep it writable.
    HOME=/app

WORKDIR /app

# System dependencies required by paddlepaddle / opencv (libgl, glib, etc.).
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --upgrade pip && pip install -r requirements.txt

COPY app.py ocr_engine.py escalation.py schemas.py ./

# Single worker: PaddleOCR holds a large model in memory and is not thread-safe;
# scale by running multiple containers behind a load balancer, not by workers.
EXPOSE 8080
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]
