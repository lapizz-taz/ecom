"""Optional: Claude reads change requests the built-in rules do not understand.

Used only when credentials are present (`ant auth login`, or ANTHROPIC_API_KEY). Without them the app
works on its rules alone. Claude sees the current style settings and the words of the edit with their
times, and returns a small patch; the app checks and clamps it before rendering.
"""
from __future__ import annotations

import json
import os

from . import styles

MODEL = os.environ.get("VE_CLAUDE_MODEL", "claude-opus-5-5")

SYSTEM = """You turn a video creator's change request into edits for an automatic video editor.
You get the current style settings (JSON), the words in the finished video with their start times in
seconds (each with an id), the player position when they asked (if any) and the current aspect ratio.
Return:
- style_patch_json: a JSON object with only the settings to change, same keys and nesting as the
  style (for example {"captions": {"size": 0.07}}), or "{}".
- remove_word_ids / restore_word_ids: word ids to cut out or put back ("remove this part" means the
  sentence being spoken at the player position).
- aspect: one of "9:16", "1:1", "16:9", "4:5", or "" to keep it.
- notes: one short plain sentence per change, saying what was done.
Change only what was asked. If the request cannot be done with these settings, return no changes and
say why in notes."""

SCHEMA = {
    "type": "object",
    "properties": {
        "style_patch_json": {"type": "string"},
        "remove_word_ids": {"type": "array", "items": {"type": "integer"}},
        "restore_word_ids": {"type": "array", "items": {"type": "integer"}},
        "aspect": {"type": "string"},
        "notes": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["style_patch_json", "remove_word_ids", "restore_word_ids", "aspect", "notes"],
    "additionalProperties": False,
}


def available():
    if os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"):
        return True
    return os.path.isdir(os.path.expanduser("~/.config/anthropic"))


def interpret(text, project, style, edit, playhead, aspect):
    if not available():
        return None
    import anthropic

    client = anthropic.Anthropic()
    s = {k: v for k, v in style.items() if k not in ("analysis", "description")}
    words = " ".join(f"[{w['i']}@{w['s']:.1f}]{w['w']}" for w in edit["words"])
    removed = project.get("edits", {}).get("removed_words", [])
    prompt = (f"Request: {text}\nPlayer position: {playhead if playhead is not None else 'unknown'} s\n"
              f"Aspect: {aspect}\nVideo length: {edit['duration']:.1f} s\n"
              f"Style:\n{json.dumps(s, ensure_ascii=False)}\n"
              f"Words in the video ([id@start]word):\n{words}\nRemoved word ids: {removed}")
    response = client.beta.messages.create(
        model=MODEL,
        max_tokens=16000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
        system=SYSTEM,
        messages=[{"role": "user", "content": prompt}],
    )
    if response.stop_reason != "end_turn":
        return None
    out = json.loads(next(b.text for b in response.content if b.type == "text"))
    try:
        patch = json.loads(out["style_patch_json"] or "{}")
    except json.JSONDecodeError:
        patch = {}
    patch = {k: v for k, v in patch.items() if k in styles.DEFAULT and k not in ("id", "name", "builtin")}
    new_style = styles.clamp_style(styles.deep_merge(styles.complete(style), patch))
    edits = {k: (list(v) if isinstance(v, list) else dict(v) if isinstance(v, dict) else v)
             for k, v in project.get("edits", {}).items()}
    valid = {w["i"] for w in project["transcript"]["words"]}
    rem = set(edits.get("removed_words", [])) | (set(out["remove_word_ids"]) & valid)
    rem -= set(out["restore_word_ids"])
    edits["removed_words"] = sorted(rem)
    new_aspect = out["aspect"] if out["aspect"] in ("9:16", "1:1", "16:9", "4:5") else aspect
    changed = patch or out["remove_word_ids"] or out["restore_word_ids"] or new_aspect != aspect
    if not changed:
        return None
    return new_style, edits, new_aspect, out["notes"] or ["Done."]
