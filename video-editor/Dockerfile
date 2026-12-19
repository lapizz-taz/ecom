# Cutline on a server: Python, ffmpeg (with libass), tesseract (English and Bangla),
# the speech and face models and the caption fonts, all baked into the image.
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 python3-venv ffmpeg tesseract-ocr tesseract-ocr-eng tesseract-ocr-ben \
        curl bzip2 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
RUN python3 -m venv /opt/venv
ENV PATH=/opt/venv/bin:$PATH
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# models and fonts (the download half of setup.sh), in their own layer so code changes rebuild fast
# English only by default (fits a 2 GB server). For Bangla captions too, build with WHISPER=turbo
# (needs about 4 GB of memory).
ARG WHISPER=none
COPY setup.sh .
RUN SKIP_VENV=1 WHISPER=$WHISPER bash setup.sh \
    && find models -name "*.onnx" ! -name "*int8*" -path "*whisper*" -delete \
    && rm -rf models/*/test_wavs

COPY . .
ENV VE_DATA=/data PYTHONUNBUFFERED=1 VE_KEEP_MODELS=0 NUMBA_CACHE_DIR=/tmp/numba
# some hosts (Hugging Face Spaces) run the container as an ordinary user
RUN mkdir -p /data && chmod 777 /data
EXPOSE 10000
CMD ["sh", "-c", "uvicorn server:app --host 0.0.0.0 --port ${PORT:-10000} --timeout-keep-alive 75"]
