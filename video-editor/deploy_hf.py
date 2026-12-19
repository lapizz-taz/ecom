"""Deploy Cutline to a Hugging Face Space (Docker, free CPU: 2 vCPU, 16 GB).

    pip install huggingface_hub
    HF_TOKEN=hf_... APP_PASSWORD=... python deploy_hf.py [space-name]

Or, with no token: `python deploy_hf.py --folder out/` writes the Space's files to out/, to upload
in the browser (Space → Files → Add file → Upload files), with APP_PASSWORD set in the Space's
Settings → Variables and secrets.

The Space gets English and Bangla captions (Whisper turbo; 16 GB is plenty) and keeps the speech
models loaded. APP_PASSWORD is stored as a Space secret: the browser asks for it (any user name).
"""
from __future__ import annotations

import os
import sys
import tempfile

ROOT = os.path.dirname(os.path.abspath(__file__))
FILES = ["server.py", "requirements.txt", "setup.sh", ".dockerignore", "editor", "web"]

FRONT = """---
title: Cutline
emoji: 🎬
colorFrom: gray
colorTo: red
sdk: docker
app_port: 7860
pinned: false
short_description: Edit raw footage in a style you choose
---

"""


def build(tmp):
    """Write the Space's files into tmp."""
    import shutil
    for f in FILES:
        src = os.path.join(ROOT, f)
        if os.path.isdir(src):
            shutil.copytree(src, os.path.join(tmp, f), ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
        else:
            shutil.copy(src, tmp)
    # the Space's Dockerfile: Bangla on, models kept loaded, Spaces' port
    df = open(os.path.join(ROOT, "Dockerfile")).read()
    df = df.replace("ARG WHISPER=none", "ARG WHISPER=turbo").replace("VE_KEEP_MODELS=0", "VE_KEEP_MODELS=1")
    df = df.replace("EXPOSE 10000", "ENV PORT=7860\nEXPOSE 7860")
    open(os.path.join(tmp, "Dockerfile"), "w").write(df)
    os.makedirs(os.path.join(tmp, "fonts"), exist_ok=True)
    open(os.path.join(tmp, "fonts", ".keep"), "w").close()
    readme = open(os.path.join(ROOT, "README.md")).read()
    open(os.path.join(tmp, "README.md"), "w").write(FRONT + readme)


def main():
    if len(sys.argv) > 2 and sys.argv[1] == "--folder":
        os.makedirs(sys.argv[2], exist_ok=True)
        build(sys.argv[2])
        print("Space files in", sys.argv[2])
        return
    from huggingface_hub import HfApi
    name = sys.argv[1] if len(sys.argv) > 1 else "cutline"
    api = HfApi(token=os.environ.get("HF_TOKEN"))
    user = api.whoami()["name"]
    repo = f"{user}/{name}"
    api.create_repo(repo, repo_type="space", space_sdk="docker", exist_ok=True)
    if os.environ.get("APP_PASSWORD"):
        api.add_space_secret(repo, "APP_PASSWORD", os.environ["APP_PASSWORD"])
    with tempfile.TemporaryDirectory() as tmp:
        build(tmp)
        api.upload_folder(repo_id=repo, repo_type="space", folder_path=tmp,
                          commit_message="Deploy Cutline", delete_patterns=["*"])
    print(f"https://huggingface.co/spaces/{repo}")
    print(f"https://{user.lower()}-{name.lower()}.hf.space")


if __name__ == "__main__":
    main()
