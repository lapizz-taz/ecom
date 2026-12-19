#!/usr/bin/env bash
# One-time setup: Python packages, speech models, face model and caption fonts.
# Needs: python3 (3.10+), ffmpeg with libass, tesseract (with the "ben" language for Bangla captions in references).
set -euo pipefail
cd "$(dirname "$0")"
if [ -z "${SKIP_VENV:-}" ]; then   # the Docker image installs the packages itself
  python3 -m venv .venv
  .venv/bin/pip install -q --upgrade pip
  .venv/bin/pip install -q -r requirements.txt
fi
mkdir -p models fonts
B=https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models
[ -f models/silero_vad.onnx ] || curl -fL -o models/silero_vad.onnx $B/silero_vad.onnx
# Whisper turbo (large-v3-turbo): Bangla (and English when Parakeet is missing).
# Set WHISPER=large-v3 for the most accurate (and slowest) Bangla, or WHISPER=medium for a smaller download.
W=${WHISPER:-turbo}
# WHISPER=none: English only (no Bangla captions), about 1.1 GB less to download and much less memory
if [ "$W" != "none" ]; then
  [ -d models/sherpa-onnx-whisper-$W ] || curl -fL $B/sherpa-onnx-whisper-$W.tar.bz2 | tar xj -C models
  # a small Whisper for spoken-language ID (turbo and large-v3 cannot do it in sherpa-onnx)
  [ -d models/sherpa-onnx-whisper-base ] || curl -fL $B/sherpa-onnx-whisper-base.tar.bz2 | tar xj -C models
fi
# NVIDIA Parakeet TDT 0.6B v2: English with word timings
[ -d models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8 ] || curl -fL $B/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2 | tar xj -C models
[ -f models/face_detection_yunet_2023mar.onnx ] || curl -fL -o models/face_detection_yunet_2023mar.onnx \
  https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx
G=https://raw.githubusercontent.com/google/fonts/main/ofl
M=https://raw.githubusercontent.com/JulietaUla/Montserrat/master/fonts/ttf
get() { [ -f "fonts/$2" ] || curl -fL -o "fonts/$2" "$1"; }
get "$M/Montserrat-ExtraBold.ttf" Montserrat-ExtraBold.ttf
get "$M/Montserrat-Black.ttf" Montserrat-Black.ttf
get "$M/Montserrat-SemiBold.ttf" Montserrat-SemiBold.ttf
get "$G/anton/Anton-Regular.ttf" Anton-Regular.ttf
get "$G/bebasneue/BebasNeue-Regular.ttf" BebasNeue-Regular.ttf
get "$G/inter/Inter%5Bopsz,wght%5D.ttf" Inter.ttf
get "$G/playfairdisplay/PlayfairDisplay-Italic%5Bwght%5D.ttf" PlayfairDisplay-Italic.ttf
get "$G/hindsiliguri/HindSiliguri-Bold.ttf" HindSiliguri-Bold.ttf
get "$G/hindsiliguri/HindSiliguri-SemiBold.ttf" HindSiliguri-SemiBold.ttf
get "$G/notoserifbengali/NotoSerifBengali%5Bwdth,wght%5D.ttf" NotoSerifBengali.ttf
echo "Setup done. Start the app with ./run.sh"
