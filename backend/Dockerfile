# syntax=docker/dockerfile:1.7
# Groundwork backend: one image, three roles (api, worker, one-shot jobs), chosen by the command.
#
#   docker build -t groundwork-backend ./backend
#   docker run groundwork-backend serve --host 0.0.0.0 --port 8000
#   docker run groundwork-backend worker
#
# Models are NOT baked into the image: they live in the `models` volume, filled once by the
# `models` service in compose.yaml. That keeps the image small and lets api + workers share one copy.

ARG PYTHON_VERSION=3.12

# ---------- build stage: resolve and install dependencies with uv ----------
FROM python:${PYTHON_VERSION}-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.11.16 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
# Extras to include: "drift" (Evidently) in the runtime image; "evals" for an offline-evals image.
ARG EXTRAS="drift"
# Dependencies first (cached layer), then the project itself.
COPY pyproject.toml uv.lock README.md ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project $( [ -n "$EXTRAS" ] && echo "--extra $EXTRAS" )
COPY src ./src
COPY scripts ./scripts
COPY evals/datasets ./evals/datasets
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev $( [ -n "$EXTRAS" ] && echo "--extra $EXTRAS" )

# ---------- runtime stage ----------
FROM python:${PYTHON_VERSION}-slim AS runtime
# libgl1 + libglib2.0-0: OpenCV (pulled in by Docling's layout model) needs them at import time.
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 curl \
    && rm -rf /var/lib/apt/lists/*
RUN useradd --create-home --uid 10001 app
WORKDIR /app
COPY --from=build --chown=app:app /app /app
ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    # All model caches point into one mounted volume.
    HF_HOME=/models/hf \
    FASTEMBED_CACHE_PATH=/models/fastembed \
    GW_DATA_DIR=/data \
    GW_LOG_JSON=true
RUN mkdir -p /data /models && chown app:app /data /models
USER app
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8000/api/health > /dev/null || exit 1
ENTRYPOINT ["groundwork"]
CMD ["serve", "--host", "0.0.0.0", "--port", "8000"]
