#!/usr/bin/env python3
"""
Gallery Manager — local web UI for managing character gallery images and text data.

Usage:
    python characters/scripts/gallery_manager.py
    → opens http://localhost:8090

Features:
    - View all characters' gallery images in a visual grid
    - Drag & drop to reorder images within a tier
    - Delete images (removes from manifest + disk)
    - Assign gallery images as special images (paywall_sad, level_up_happy, etc.)
    - Save changes to gallery_manifest.json
    - Browse generated prompts, system prompts, scenarios, milestones, level hints
"""

import http.server
import json
import os
import shutil
import socketserver
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
from io import BytesIO
from pathlib import Path

CHARACTERS_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = CHARACTERS_DIR.parent
PORT = 8090

SPECIAL_ROLES = [
    "paywall_sad",
    "level_up_happy",
    "event_diary_unlock",
    "event_memory_unlock",
    "event_anniversary",
    "event_secret_unlock",
    "event_music_access",
]

# --- Deploy infrastructure ---
_deploy_lock = threading.Lock()
_deploy_state = {
    "status": "idle",       # idle | running | done | error
    "action": "",
    "lines": [],
    "started_at": 0,
}


def _start_deploy(action, target_fn, args=()):
    """Try to start a deploy. Returns (ok, message)."""
    if not _deploy_lock.acquire(blocking=False):
        return False, "A deploy is already running"
    _deploy_state["status"] = "running"
    _deploy_state["action"] = action
    _deploy_state["lines"] = []
    _deploy_state["started_at"] = time.time()
    t = threading.Thread(target=_deploy_thread, args=(target_fn, args), daemon=True)
    t.start()
    return True, "Deploy started"


def _deploy_thread(target_fn, args):
    try:
        target_fn(*args)
        _deploy_state["status"] = "done"
    except Exception as exc:
        _deploy_state["lines"].append(f"\n[ERROR] {exc}")
        _deploy_state["status"] = "error"
    finally:
        _deploy_lock.release()


def _deploy_emit(line):
    _deploy_state["lines"].append(line)


def _run_subprocess(cmd, cwd=None):
    """Run a command, streaming stdout/stderr line-by-line into deploy state."""
    _deploy_emit(f"$ {' '.join(cmd)}\n")
    proc = subprocess.Popen(
        cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        cwd=cwd or str(PROJECT_ROOT), text=True,
    )
    for line in proc.stdout:
        _deploy_emit(line)
    proc.wait()
    if proc.returncode != 0:
        _deploy_emit(f"\n[exit code {proc.returncode}]")
        raise RuntimeError(f"Command failed with exit code {proc.returncode}")
    _deploy_emit("\n[done]")


def _run_deploy_data():
    _run_subprocess(["./scripts/deploy_remote.sh", "--seed-only"])


def _run_deploy_images(char_id):
    _run_subprocess([
        sys.executable, "-c",
        f"import sys; sys.path.insert(0, 'characters/scripts'); "
        f"from pipeline import _upload_images; _upload_images('{char_id}')",
    ])


def _run_deploy_edge_function(func_name):
    _run_subprocess(["supabase", "functions", "deploy", func_name, "--no-verify-jwt"])


def discover_characters():
    """Find all characters that have a gallery_manifest.json."""
    chars = []
    for d in sorted(CHARACTERS_DIR.iterdir()):
        if not d.is_dir() or d.name.startswith("_") or d.name in ("output", "scripts"):
            continue
        manifest = d / "gallery_manifest.json"
        if not manifest.exists():
            continue
        profile = d / "profile.json"
        profile_data = {}
        if profile.exists():
            profile_data = json.loads(profile.read_text())
        gallery_dir = d / "images" / "gallery"
        img_count = len(list(gallery_dir.glob("*.jpg"))) if gallery_dir.exists() else 0
        # Check which special images exist
        special_dir = d / "images" / "special"
        specials = {}
        for role in SPECIAL_ROLES:
            sp = special_dir / f"{role}.jpg"
            specials[role] = sp.exists()
        # Check avatar-related images
        avatar_dir = d / "images" / "avatar_default"
        avatars_dir = d / "images" / "avatars"
        ref_img = d / "images" / "reference.png"
        avatar_candidates = []
        if avatar_dir.exists():
            for v in range(1, 6):
                orig = avatar_dir / f"v{v}_original_1024x1024.png"
                thumb = avatar_dir / f"v{v}_256x256.png"
                if orig.exists() or thumb.exists():
                    avatar_candidates.append(v)
        path_avatars = {}
        for role in ("flirt", "friend"):
            pa = avatars_dir / f"{role}.jpg"
            path_avatars[role] = pa.exists()
        has_avatar = (special_dir / "avatar.jpg").exists()
        has_chat_avatar = (special_dir / "chat_avatar.jpg").exists()
        has_reference = ref_img.exists()
        chars.append({
            "id": d.name,
            "name": profile_data.get("name", d.name.title()),
            "color": profile_data.get("colors", {}).get("primary", "#7C3AED"),
            "image_count": img_count,
            "specials": specials,
            "avatar_candidates": avatar_candidates,
            "path_avatars": path_avatars,
            "has_avatar": has_avatar,
            "has_chat_avatar": has_chat_avatar,
            "has_reference": has_reference,
        })
    return chars


def load_manifest(char_id):
    """Load gallery_manifest.json for a character."""
    path = CHARACTERS_DIR / char_id / "gallery_manifest.json"
    if path.exists():
        return json.loads(path.read_text())
    return {}


def save_manifest(char_id, data):
    """Save gallery_manifest.json for a character."""
    path = CHARACTERS_DIR / char_id / "gallery_manifest.json"
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def load_text_data(char_id):
    """Load all text data for a character."""
    char_dir = CHARACTERS_DIR / char_id
    result = {}

    # System prompt
    sp = char_dir / "system_prompt.txt"
    if sp.exists():
        result["system_prompt"] = sp.read_text(encoding="utf-8")

    # Knowledge facts
    kf = char_dir / "knowledge_facts.json"
    if kf.exists():
        result["knowledge_facts"] = json.loads(kf.read_text(encoding="utf-8"))

    # Scenarios
    sc = char_dir / "scenarios.json"
    if sc.exists():
        result["scenarios"] = json.loads(sc.read_text(encoding="utf-8"))

    # Level hints
    lh = char_dir / "text" / "level_hints.json"
    if lh.exists():
        result["level_hints"] = json.loads(lh.read_text(encoding="utf-8"))

    # Milestones
    ms_dir = char_dir / "milestones"
    if ms_dir.exists():
        milestones = {}
        for f in sorted(ms_dir.glob("*.json")):
            if f.stem.startswith("legacy"):
                continue
            milestones[f.stem] = json.loads(f.read_text(encoding="utf-8"))
        if milestones:
            result["milestones"] = milestones

    # Backstory
    bs = char_dir / "backstory.txt"
    if bs.exists():
        result["backstory"] = bs.read_text(encoding="utf-8")

    # Secrets
    sec = char_dir / "text" / "secrets.json"
    if sec.exists():
        result["secrets"] = json.loads(sec.read_text(encoding="utf-8"))

    return result


def discover_all_characters():
    """Find all characters (not just those with gallery)."""
    chars = []
    for d in sorted(CHARACTERS_DIR.iterdir()):
        if not d.is_dir() or d.name.startswith("_") or d.name in ("output", "scripts"):
            continue
        profile = d / "profile.json"
        if not profile.exists():
            continue
        profile_data = json.loads(profile.read_text())
        # Count text files
        text_files = 0
        for f in ("system_prompt.txt", "knowledge_facts.json", "scenarios.json", "backstory.txt"):
            if (d / f).exists():
                text_files += 1
        if (d / "text" / "level_hints.json").exists():
            text_files += 1
        ms_dir = d / "milestones"
        if ms_dir.exists():
            text_files += len([f for f in ms_dir.glob("*.json") if not f.stem.startswith("legacy")])
        chars.append({
            "id": d.name,
            "name": profile_data.get("name", d.name.title()),
            "color": profile_data.get("colors", {}).get("primary", "#7C3AED"),
            "text_files": text_files,
        })
    return chars


CATEGORIES_JSON = CHARACTERS_DIR / "_shared" / "categories.json"
CATEGORY_IMAGES_DIR = CHARACTERS_DIR / "_shared" / "images" / "categories"


def discover_categories():
    """Load categories from _shared/categories.json and check which images exist."""
    if not CATEGORIES_JSON.exists():
        return []
    data = json.loads(CATEGORIES_JSON.read_text())
    cats = data.get("categories", [])
    result = []
    for cat in cats:
        cat_id = cat["id"]
        img_path = CATEGORY_IMAGES_DIR / f"{cat_id}.jpg"
        result.append({
            "id": cat_id,
            "label": cat.get("label", cat_id.title()),
            "tile_gradient": cat.get("tile_gradient", ["#333", "#555"]),
            "has_image": img_path.exists(),
        })
    return result


HTML_PAGE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Gallery Manager</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0a0a0f; color: #e0e0e0; }
  .header { padding: 16px 24px; background: #111118; border-bottom: 1px solid #2a2a3e; display: flex; align-items: center; gap: 16px; }
  .header h1 { font-size: 20px; font-weight: 600; }
  .header .subtitle { color: #888; font-size: 13px; }
  .nav-links { margin-left: auto; display: flex; gap: 4px; }
  .nav-link { padding: 6px 16px; border-radius: 6px; color: #888; text-decoration: none; font-size: 13px; font-weight: 500; transition: all 0.2s; }
  .nav-link:hover { color: #ccc; background: #1a1a2e; }
  .nav-link.active { color: #fff; background: #7C3AED; }

  .chars-bar { display: flex; gap: 8px; padding: 16px 24px; overflow-x: auto; background: #0d0d14; border-bottom: 1px solid #1a1a2e; }
  .char-btn { padding: 8px 16px; border-radius: 20px; border: 2px solid #333; background: #1a1a2e; color: #ccc; cursor: pointer; font-size: 13px; white-space: nowrap; transition: all 0.2s; display: flex; align-items: center; gap: 6px; }
  .char-btn:hover { border-color: #555; }
  .char-btn.active { border-color: var(--char-color); color: #fff; background: color-mix(in srgb, var(--char-color) 20%, #1a1a2e); }
  .char-btn .count { background: #333; padding: 2px 6px; border-radius: 10px; font-size: 11px; }
  .char-btn.active .count { background: var(--char-color); }

  .main { padding: 24px; max-width: 1400px; margin: 0 auto; }
  .path-section { margin-bottom: 32px; }
  .path-header { font-size: 16px; font-weight: 600; margin-bottom: 12px; text-transform: capitalize; display: flex; align-items: center; gap: 8px; }
  .path-header .badge { font-size: 11px; background: #333; padding: 2px 8px; border-radius: 10px; }

  .tier-section { margin-bottom: 20px; margin-left: 16px; }
  .tier-header { font-size: 13px; color: #888; margin-bottom: 8px; display: flex; align-items: center; gap: 8px; }
  .tier-header .level { color: #A78BFA; }

  .image-grid { display: flex; gap: 12px; flex-wrap: wrap; min-height: 80px; padding: 8px; border-radius: 8px; border: 2px dashed transparent; transition: border-color 0.2s; }
  .image-grid.drag-over { border-color: #A78BFA; background: rgba(167, 139, 250, 0.05); }

  .image-card { position: relative; width: 150px; cursor: grab; border-radius: 8px; overflow: hidden; border: 2px solid #2a2a3e; transition: all 0.2s; }
  .image-card:hover { border-color: #555; transform: translateY(-2px); }
  .image-card.dragging { opacity: 0.4; }
  .image-card img { width: 150px; height: 200px; object-fit: cover; display: block; }
  .image-card .overlay { position: absolute; top: 0; left: 0; right: 0; display: flex; justify-content: space-between; padding: 4px; opacity: 0; transition: opacity 0.2s; }
  .image-card:hover .overlay { opacity: 1; }
  .image-card .idx { background: rgba(0,0,0,0.7); color: #fff; font-size: 11px; padding: 2px 6px; border-radius: 4px; }
  .image-card .actions { display: flex; gap: 2px; }
  .image-card .btn { width: 26px; height: 26px; border-radius: 4px; border: none; cursor: pointer; font-size: 13px; display: flex; align-items: center; justify-content: center; }
  .btn-delete { background: rgba(239,68,68,0.8); color: #fff; }
  .btn-delete:hover { background: #ef4444; }
  .btn-special { background: rgba(167,139,250,0.8); color: #fff; }
  .btn-special:hover { background: #A78BFA; }
  .image-card .flirt-badge { position: absolute; top: 4px; right: 4px; background: rgba(236,72,153,0.85); color: #fff; font-size: 10px; padding: 2px 6px; border-radius: 4px; cursor: pointer; z-index: 5; transition: all 0.15s; }
  .image-card .flirt-badge:hover { transform: scale(1.15); }
  .image-card .flirt-badge.flirt-off { background: rgba(100,100,100,0.5); color: #999; }
  .image-card .label { position: absolute; bottom: 0; left: 0; right: 0; background: rgba(0,0,0,0.7); color: #aaa; font-size: 10px; padding: 4px 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .image-card .missing { width: 150px; height: 200px; background: #1a1a2e; display: flex; align-items: center; justify-content: center; color: #555; font-size: 12px; }

  .special-section { position: sticky; top: 0; z-index: 30; padding: 16px; background: #111118; border-radius: 0 0 12px 12px; border: 1px solid #2a2a3e; border-top: none; }
  .special-header { font-size: 16px; font-weight: 600; margin-bottom: 12px; }
  .special-grid { display: flex; gap: 16px; flex-wrap: wrap; }
  .special-card { width: 150px; border-radius: 8px; overflow: hidden; border: 2px solid #2a2a3e; }
  .special-card .role-name { padding: 6px 8px; font-size: 11px; color: #888; background: #1a1a2e; text-align: center; }
  .special-card img { width: 150px; height: 150px; object-fit: cover; display: block; }
  .special-card .empty { width: 150px; height: 150px; background: #0d0d14; display: flex; align-items: center; justify-content: center; color: #444; font-size: 11px; }
  .special-card .btn-clear { width: 100%; padding: 4px; border: none; background: rgba(239,68,68,0.3); color: #ef4444; font-size: 11px; cursor: pointer; }
  .special-card .btn-clear:hover { background: rgba(239,68,68,0.5); }
  .special-card.drag-over { border-color: #A78BFA; box-shadow: 0 0 12px rgba(167,139,250,0.4); }

  .category-section { margin-bottom: 24px; padding: 16px; background: #111118; border-radius: 12px; border: 1px solid #2a2a3e; }
  .category-header { font-size: 16px; font-weight: 600; margin-bottom: 12px; display: flex; align-items: center; gap: 8px; }
  .category-header .badge { font-size: 11px; background: #333; padding: 2px 8px; border-radius: 10px; color: #888; }
  .category-grid { display: flex; gap: 16px; flex-wrap: wrap; }
  .category-card { width: 150px; border-radius: 8px; overflow: hidden; border: 2px solid #2a2a3e; transition: all 0.2s; }
  .category-card:hover { border-color: #555; }
  .category-card .cat-preview { width: 150px; height: 150px; display: flex; align-items: center; justify-content: center; color: #888; font-size: 13px; font-weight: 600; }
  .category-card img { width: 150px; height: 150px; object-fit: cover; display: block; }
  .category-card .cat-label { padding: 6px 8px; font-size: 11px; color: #888; background: #1a1a2e; text-align: center; }
  .category-card .btn-clear { width: 100%; padding: 4px; border: none; background: rgba(239,68,68,0.3); color: #ef4444; font-size: 11px; cursor: pointer; }
  .category-card .btn-clear:hover { background: rgba(239,68,68,0.5); }
  .category-card.drag-over { border-color: #A78BFA; box-shadow: 0 0 12px rgba(167,139,250,0.4); }

  .toast { position: fixed; bottom: 24px; right: 24px; background: #22c55e; color: #fff; padding: 12px 20px; border-radius: 8px; font-size: 14px; opacity: 0; transition: opacity 0.3s; pointer-events: none; z-index: 100; }
  .toast.show { opacity: 1; }
  .toast.error { background: #ef4444; }

  .modal-overlay { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.7); z-index: 50; align-items: center; justify-content: center; }
  .modal-overlay.show { display: flex; }
  .modal { background: #1a1a2e; border-radius: 12px; padding: 24px; max-width: 400px; width: 90%; border: 1px solid #333; }
  .modal h3 { margin-bottom: 16px; }
  .modal .role-list { display: flex; flex-direction: column; gap: 8px; max-height: 60vh; overflow-y: auto; }
  .modal .role-option { padding: 10px 16px; background: #0d0d14; border: 1px solid #333; border-radius: 8px; cursor: pointer; font-size: 14px; }
  .modal .role-option:hover { border-color: #A78BFA; background: rgba(167,139,250,0.1); }
  .modal .cancel { margin-top: 12px; padding: 8px 16px; background: none; border: 1px solid #555; color: #888; border-radius: 8px; cursor: pointer; width: 100%; }

  .empty-state { padding: 60px; text-align: center; color: #555; }
  .empty-state h2 { font-size: 18px; margin-bottom: 8px; }

  .save-bar { position: fixed; bottom: 0; left: 0; right: 0; padding: 12px 24px; background: #111118; border-top: 1px solid #2a2a3e; display: none; align-items: center; justify-content: space-between; z-index: 40; }
  .save-bar.show { display: flex; }
  .save-bar .msg { color: #F59E0B; font-size: 13px; }
  .save-bar .btn-save { padding: 8px 24px; background: #22c55e; color: #fff; border: none; border-radius: 8px; font-size: 14px; cursor: pointer; font-weight: 600; }
  .save-bar .btn-save:hover { background: #16a34a; }
  .save-bar .btn-discard { padding: 8px 16px; background: none; border: 1px solid #555; color: #888; border-radius: 8px; cursor: pointer; margin-left: 8px; }

  .btn-add { padding: 4px 10px; background: rgba(34,197,94,0.2); color: #22c55e; border: 1px solid rgba(34,197,94,0.4); border-radius: 6px; cursor: pointer; font-size: 12px; }
  .btn-add:hover { background: rgba(34,197,94,0.3); }
  .add-card { width: 150px; height: 200px; border-radius: 8px; border: 2px dashed #333; display: flex; flex-direction: column; align-items: center; justify-content: center; cursor: pointer; color: #555; font-size: 12px; gap: 4px; transition: all 0.2s; }
  .add-card:hover { border-color: #22c55e; color: #22c55e; }
  .add-card .plus { font-size: 28px; line-height: 1; }

  .path-tabs { display: flex; gap: 4px; margin-bottom: 20px; }
  .path-tab { padding: 8px 20px; border-radius: 8px; border: 2px solid #2a2a3e; background: #1a1a2e; color: #888; cursor: pointer; font-size: 14px; font-weight: 500; transition: all 0.2s; text-transform: capitalize; }
  .path-tab:hover { border-color: #555; color: #ccc; }
  .path-tab.active { border-color: var(--char-color, #A78BFA); color: #fff; background: color-mix(in srgb, var(--char-color, #A78BFA) 15%, #1a1a2e); }
  .path-tab .tab-count { font-size: 11px; color: #666; margin-left: 4px; }
  .path-tab.active .tab-count { color: #aaa; }

  .avatars-section { margin-bottom: 32px; padding: 16px; background: #111118; border-radius: 12px; border: 1px solid #2a2a3e; }
  .avatars-header { font-size: 16px; font-weight: 600; margin-bottom: 12px; }
  .avatars-row { display: flex; gap: 16px; flex-wrap: wrap; margin-bottom: 16px; }
  .avatars-row-label { font-size: 13px; color: #888; margin-bottom: 8px; }
  .avatar-card { border-radius: 8px; overflow: hidden; border: 2px solid #2a2a3e; transition: all 0.2s; }
  .avatar-card:hover { border-color: #555; }
  .avatar-card img { display: block; object-fit: cover; }
  .avatar-card .avatar-label { padding: 4px 8px; font-size: 11px; color: #888; background: #1a1a2e; text-align: center; }
  .avatar-card.selected { border-color: #22c55e; box-shadow: 0 0 12px rgba(34,197,94,0.3); }
  .avatar-card .empty { display: flex; align-items: center; justify-content: center; color: #444; font-size: 11px; background: #0d0d14; }

  .lightbox { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.92); z-index: 200; align-items: center; justify-content: center; flex-direction: column; }
  .lightbox.show { display: flex; }
  .lightbox img { max-width: 90vw; max-height: 80vh; object-fit: contain; border-radius: 8px; }
  .lightbox .lb-label { color: #888; font-size: 13px; margin-top: 12px; }
  .lightbox .lb-nav { position: absolute; top: 50%; transform: translateY(-50%); width: 48px; height: 48px; border: none; background: rgba(255,255,255,0.1); color: #fff; font-size: 24px; border-radius: 50%; cursor: pointer; display: flex; align-items: center; justify-content: center; }
  .lightbox .lb-nav:hover { background: rgba(255,255,255,0.2); }
  .lightbox .lb-prev { left: 16px; }
  .lightbox .lb-next { right: 16px; }
  .lightbox .lb-close { position: absolute; top: 16px; right: 16px; width: 40px; height: 40px; border: none; background: rgba(255,255,255,0.1); color: #fff; font-size: 20px; border-radius: 50%; cursor: pointer; display: flex; align-items: center; justify-content: center; }
  .lightbox .lb-close:hover { background: rgba(255,255,255,0.2); }
  .lightbox .lb-counter { position: absolute; top: 16px; left: 16px; color: #666; font-size: 13px; }
</style>
</head>
<body>

<div class="header">
  <h1>Gallery Manager</h1>
  <span class="subtitle">Drag to reorder &middot; Click actions to delete or assign special roles</span>
  <div class="nav-links">
    <a class="nav-link active" href="/">Gallery</a>
    <a class="nav-link" href="/texts">Texts</a>
    <a class="nav-link" href="/deploy">Deploy</a>
  </div>
</div>

<div class="chars-bar" id="charsBar"></div>
<div class="main" id="main"></div>

<div class="save-bar" id="saveBar">
  <span class="msg">Unsaved changes</span>
  <div>
    <button class="btn-discard" onclick="discardChanges()">Discard</button>
    <button class="btn-save" onclick="saveChanges()">Save manifest</button>
  </div>
</div>

<div class="modal-overlay" id="modal">
  <div class="modal">
    <h3>Assign as special image</h3>
    <div class="role-list" id="roleList"></div>
    <button class="cancel" onclick="closeModal()">Cancel</button>
  </div>
</div>

<div class="lightbox" id="lightbox" onclick="if(event.target===this)closeLightbox()">
  <span class="lb-counter" id="lbCounter"></span>
  <button class="lb-close" onclick="closeLightbox()">&times;</button>
  <button class="lb-nav lb-prev" onclick="lbNavigate(-1)">&#8249;</button>
  <img id="lbImg" src="">
  <div class="lb-label" id="lbLabel"></div>
  <button class="lb-nav lb-next" onclick="lbNavigate(1)">&#8250;</button>
</div>

<div class="toast" id="toast"></div>

<script>
let characters = [];
let manifests = {};
let originalManifests = {};
let currentChar = null;
let currentPath = null;
let dirty = {};
let dragData = null;
let assignTarget = null;
let categories = [];

async function autoSaveIfDirty() {
  if (Object.keys(dirty).length > 0) {
    for (const charId of Object.keys(dirty)) {
      await fetch('/api/save-manifest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ character: charId, manifest: manifests[charId] }),
      });
      originalManifests[charId] = JSON.parse(JSON.stringify(manifests[charId]));
    }
    dirty = {};
    document.getElementById('saveBar').classList.remove('show');
    toast('Auto-saved');
  }
}

async function init() {
  const [charResp, catResp] = await Promise.all([
    fetch('/api/characters'),
    fetch('/api/categories'),
  ]);
  characters = await charResp.json();
  categories = await catResp.json();
  renderCharBar();
  if (characters.length > 0) {
    const withImages = characters.find(c => c.image_count > 0);
    await selectChar((withImages || characters[0]).id);
  }
}

function renderCharBar() {
  const bar = document.getElementById('charsBar');
  bar.innerHTML = characters.map(c => `
    <button class="char-btn ${c.id === currentChar ? 'active' : ''}"
            style="--char-color: ${c.color}"
            onclick="selectChar('${c.id}')">
      ${c.name}
      <span class="count">${c.image_count}</span>
    </button>
  `).join('');
}

async function selectChar(charId) {
  if (charId === currentChar) return;
  await autoSaveIfDirty();
  currentChar = charId;
  renderCharBar();
  if (!manifests[charId]) {
    const resp = await fetch(`/api/manifest/${charId}`);
    manifests[charId] = await resp.json();
    originalManifests[charId] = JSON.parse(JSON.stringify(manifests[charId]));
  }
  // Default to first path
  const paths = Object.keys(manifests[charId] || {});
  currentPath = paths.length > 0 ? paths[0] : null;
  renderGallery();
}

async function selectPath(path) {
  if (path === currentPath) return;
  await autoSaveIfDirty();
  currentPath = path;
  renderGallery();
}

function renderGallery() {
  const main = document.getElementById('main');
  const manifest = manifests[currentChar];
  const char = characters.find(c => c.id === currentChar);
  if (!manifest || Object.keys(manifest).length === 0) {
    main.innerHTML = `<div class="empty-state"><h2>No gallery manifest</h2><p>No gallery_manifest.json found for ${char.name}</p></div>`;
    return;
  }

  let html = '';

  // Special images section
  html += `<div class="special-section"><div class="special-header">Special Images</div><div class="special-grid">`;
  const roles = ['paywall_sad', 'level_up_happy', 'event_diary_unlock', 'event_memory_unlock', 'event_anniversary', 'event_secret_unlock', 'event_music_access'];
  for (const role of roles) {
    const hasImg = char.specials[role];
    const label = role.replace(/_/g, ' ');
    html += `<div class="special-card" ondragover="onSpecialDragOver(event)" ondragleave="onSpecialDragLeave(event)" ondrop="onSpecialDrop(event, '${role}')">`;
    if (hasImg) {
      const spSrc = `/special/${currentChar}/${role}.jpg?t=${Date.now()}`;
      html += `<img src="${spSrc}" onerror="this.replaceWith(createEmpty())" style="cursor:pointer" onclick="openLightboxSrc('${spSrc}', '${role}')">`;
      html += `<button class="btn-clear" onclick="clearSpecial('${role}')">Remove</button>`;
    } else {
      html += `<div class="empty">Drop or assign</div>`;
    }
    html += `<div class="role-name">${label}</div></div>`;
  }
  html += `</div></div>`;

  // Category images section (global)
  if (categories.length > 0) {
    html += `<div class="category-section"><div class="category-header">Category Images <span class="badge">Global</span></div><div class="category-grid">`;
    for (const cat of categories) {
      const grad = cat.tile_gradient || ['#333', '#555'];
      html += `<div class="category-card" ondragover="onCategoryDragOver(event)" ondragleave="onCategoryDragLeave(event)" ondrop="onCategoryDrop(event, '${cat.id}')">`;
      if (cat.has_image) {
        const catSrc = `/category-image/${cat.id}.jpg?t=${Date.now()}`;
        html += `<img src="${catSrc}" style="cursor:pointer" onclick="openLightboxSrc('${catSrc}', '${cat.label}')">`;
        html += `<button class="btn-clear" onclick="clearCategoryImage('${cat.id}')">Remove</button>`;
      } else {
        html += `<div class="cat-preview" style="background: linear-gradient(135deg, ${grad[0]}, ${grad[1]})">${cat.label}</div>`;
      }
      html += `<div class="cat-label">${cat.label}</div></div>`;
    }
    html += `</div></div>`;
  }

  // Path tabs
  const paths = Object.keys(manifest);
  const charColor = char.color;
  html += `<div class="path-tabs" style="--char-color: ${charColor}">`;
  for (const path of paths) {
    const pathData = manifest[path];
    const totalImages = Object.values(pathData).reduce((sum, t) => sum + (t.images || []).length, 0);
    const isActive = path === currentPath;
    html += `<button class="path-tab ${isActive ? 'active' : ''}" style="--char-color: ${charColor}" onclick="selectPath('${path}')">${path}<span class="tab-count">${totalImages}</span></button>`;
  }
  html += `</div>`;

  // Current path tiers
  if (currentPath && manifest[currentPath]) {
    const pathData = manifest[currentPath];
    for (const [tier, tierData] of Object.entries(pathData)) {
      const images = tierData.images || [];
      const level = tierData.unlock_level || '?';
      html += `<div class="tier-section">`;
      html += `<div class="tier-header">${tier} <span class="level">Level ${level}</span> <span class="badge">${images.length} images</span> <button class="btn-add" onclick="addImages('${currentPath}', '${tier}')">+ Add</button></div>`;
      html += `<div class="image-grid" data-path="${currentPath}" data-tier="${tier}" ondragover="onDragOver(event)" ondragleave="onDragLeave(event)" ondrop="onDrop(event)">`;
      images.forEach((img, idx) => {
        const src = `/gallery/${currentChar}/${img.id}.jpg`;
        const flirtClass = img.flirt_only ? 'flirt-badge' : 'flirt-badge flirt-off';
        const flirtLabel = img.flirt_only ? '&#x2665; flirt' : '&#x2661;';
        html += `
          <div class="image-card" draggable="true" data-path="${currentPath}" data-tier="${tier}" data-idx="${idx}"
               ondragstart="onDragStart(event, '${currentPath}', '${tier}', ${idx})" ondragend="onDragEnd(event)">
            <img src="${src}" onerror="this.outerHTML='<div class=\\'missing\\'>No image</div>'" loading="lazy" onclick="openLightbox('${currentPath}', '${tier}', ${idx})">
            <div class="${flirtClass}" onclick="toggleFlirt('${currentPath}', '${tier}', ${idx})" title="Toggle flirt">${flirtLabel}</div>
            <div class="overlay">
              <span class="idx">#${idx + 1}</span>
              <div class="actions">
                <button class="btn btn-special" onclick="openAssignModal('${currentPath}', '${tier}', ${idx})" title="Assign as special">&#9733;</button>
                <button class="btn btn-delete" onclick="deleteImage('${currentPath}', '${tier}', ${idx})" title="Delete">&times;</button>
              </div>
            </div>
            <div class="label">${img.id}</div>
          </div>`;
      });
      html += `</div></div>`;
    }
  }

  // Avatars section (below gallery)
  html += `<div class="avatars-section"><div class="avatars-header">Avatars</div>`;

  // Reference image
  html += `<div class="avatars-row-label">Reference</div><div class="avatars-row">`;
  if (char.has_reference) {
    const refSrc = `/reference/${currentChar}/reference.png?t=${Date.now()}`;
    html += `<div class="avatar-card selected"><img src="${refSrc}" width="150" height="150" style="object-fit:cover;cursor:pointer" onclick="openLightboxSrc('${refSrc}', 'reference.png')"><div class="avatar-label">reference.png</div></div>`;
  } else {
    html += `<div class="avatar-card"><div class="empty" style="width:150px;height:150px">No reference</div><div class="avatar-label">reference.png</div></div>`;
  }
  html += `</div>`;

  // Avatar candidates
  if (char.avatar_candidates && char.avatar_candidates.length > 0) {
    html += `<div class="avatars-row-label">Candidates (avatar_default)</div><div class="avatars-row">`;
    for (const v of char.avatar_candidates) {
      const origSrc = `/avatar_default/${currentChar}/v${v}_original_1024x1024.png`;
      const thumbSrc = `/avatar_default/${currentChar}/v${v}_256x256.png?t=${Date.now()}`;
      html += `<div class="avatar-card"><img src="${thumbSrc}" width="128" height="128" style="object-fit:cover;cursor:pointer" onclick="openLightboxSrc('${origSrc}', 'Candidate v${v}')"><div class="avatar-label">v${v}</div></div>`;
    }
    html += `</div>`;
  }

  // Main avatar + chat avatar
  html += `<div class="avatars-row-label">Main Avatars (special/)</div><div class="avatars-row">`;
  if (char.has_avatar) {
    const avSrc = `/special/${currentChar}/avatar.jpg?t=${Date.now()}`;
    html += `<div class="avatar-card"><img src="${avSrc}" width="150" height="150" style="object-fit:cover;cursor:pointer" onclick="openLightboxSrc('${avSrc}', 'avatar.jpg')"><div class="avatar-label">avatar.jpg</div></div>`;
  } else {
    html += `<div class="avatar-card"><div class="empty" style="width:150px;height:150px">Not set</div><div class="avatar-label">avatar.jpg</div></div>`;
  }
  if (char.has_chat_avatar) {
    const caSrc = `/special/${currentChar}/chat_avatar.jpg?t=${Date.now()}`;
    html += `<div class="avatar-card"><img src="${caSrc}" width="150" height="150" style="object-fit:cover;cursor:pointer" onclick="openLightboxSrc('${caSrc}', 'chat_avatar.jpg')"><div class="avatar-label">chat_avatar.jpg</div></div>`;
  } else {
    html += `<div class="avatar-card"><div class="empty" style="width:150px;height:150px">Not set</div><div class="avatar-label">chat_avatar.jpg</div></div>`;
  }
  html += `</div>`;

  // Path avatars (flirt, friend)
  html += `<div class="avatars-row-label">Path Avatars (avatars/)</div><div class="avatars-row">`;
  for (const role of ['flirt', 'friend']) {
    if (char.path_avatars[role]) {
      const paSrc = `/avatars/${currentChar}/${role}.jpg?t=${Date.now()}`;
      html += `<div class="avatar-card"><img src="${paSrc}" width="150" height="150" style="object-fit:cover;cursor:pointer" onclick="openLightboxSrc('${paSrc}', '${role}.jpg')"><div class="avatar-label">${role}.jpg</div></div>`;
    } else {
      html += `<div class="avatar-card"><div class="empty" style="width:150px;height:150px">Not set</div><div class="avatar-label">${role}.jpg</div></div>`;
    }
  }
  html += `</div>`;

  html += `</div>`;

  main.innerHTML = html;
}

// Drag & drop
function onDragStart(e, path, tier, idx) {
  dragData = { path, tier, idx };
  e.target.closest('.image-card').classList.add('dragging');
  e.dataTransfer.effectAllowed = 'copyMove';
}
function onDragEnd(e) {
  e.target.closest('.image-card')?.classList.remove('dragging');
  document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
}
function onDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  e.currentTarget.classList.add('drag-over');
}
function onDragLeave(e) {
  e.currentTarget.classList.remove('drag-over');
}
function onDrop(e) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag-over');
  if (!dragData) return;
  const targetPath = e.currentTarget.dataset.path;
  const targetTier = e.currentTarget.dataset.tier;
  // Only allow reorder within same path/tier
  if (dragData.path !== targetPath || dragData.tier !== targetTier) return;

  // Find which image we dropped onto
  const cards = [...e.currentTarget.querySelectorAll('.image-card')];
  let targetIdx = cards.length - 1;
  for (let i = 0; i < cards.length; i++) {
    const rect = cards[i].getBoundingClientRect();
    if (e.clientX < rect.left + rect.width / 2) { targetIdx = i; break; }
  }
  if (targetIdx === dragData.idx) return;

  const manifest = manifests[currentChar];
  const images = manifest[targetPath][targetTier].images;
  const [moved] = images.splice(dragData.idx, 1);
  images.splice(targetIdx > dragData.idx ? targetIdx - 1 : targetIdx, 0, moved);
  markDirty();
  renderGallery();
}

// Drag & drop onto special images
function onSpecialDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  e.currentTarget.classList.add('drag-over');
}
function onSpecialDragLeave(e) {
  e.currentTarget.classList.remove('drag-over');
}
async function onSpecialDrop(e, role) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag-over');
  if (!dragData) return;
  const manifest = manifests[currentChar];
  const img = manifest[dragData.path][dragData.tier].images[dragData.idx];
  const resp = await fetch('/api/assign-special', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar, image_id: img.id, role }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast(`Assigned ${img.id} as ${role.replace(/_/g, ' ')}`);
    const char = characters.find(c => c.id === currentChar);
    char.specials[role] = true;
    renderGallery();
  } else {
    toast(result.error || 'Failed', true);
  }
}

// Drag & drop onto category images
function onCategoryDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  e.currentTarget.classList.add('drag-over');
}
function onCategoryDragLeave(e) {
  e.currentTarget.classList.remove('drag-over');
}
async function onCategoryDrop(e, categoryId) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag-over');
  if (!dragData) return;
  const manifest = manifests[currentChar];
  const img = manifest[dragData.path][dragData.tier].images[dragData.idx];
  const src = `/gallery/${currentChar}/${img.id}.jpg`;
  const resp = await fetch('/api/assign-category-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category_id: categoryId, source: `${currentChar}/images/gallery/${img.id}.jpg` }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast(`Assigned ${img.id} as ${categoryId} category image`);
    const cat = categories.find(c => c.id === categoryId);
    if (cat) cat.has_image = true;
    renderGallery();
  } else {
    toast(result.error || 'Failed', true);
  }
}

async function clearCategoryImage(categoryId) {
  if (!confirm(`Remove ${categoryId} category image?`)) return;
  const resp = await fetch('/api/clear-category-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category_id: categoryId }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast(`Removed ${categoryId} category image`);
    const cat = categories.find(c => c.id === categoryId);
    if (cat) cat.has_image = false;
    renderGallery();
  }
}

function deleteImage(path, tier, idx) {
  const manifest = manifests[currentChar];
  const img = manifest[path][tier].images[idx];
  if (!confirm(`Delete ${img.id}?`)) return;
  manifest[path][tier].images.splice(idx, 1);
  // Also delete from disk via API
  fetch('/api/delete-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar, image_id: img.id }),
  });
  markDirty();
  renderGallery();
}

async function toggleFlirt(path, tier, idx) {
  const resp = await fetch('/api/toggle-flirt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar, path, tier, idx }),
  });
  const result = await resp.json();
  if (result.ok) {
    manifests[currentChar][path][tier].images[idx].flirt_only = result.flirt_only;
    renderGallery();
  }
}

function openAssignModal(path, tier, idx) {
  assignTarget = { path, tier, idx };
  const modal = document.getElementById('modal');
  const list = document.getElementById('roleList');
  const roles = ['paywall_sad', 'level_up_happy', 'event_diary_unlock', 'event_memory_unlock', 'event_anniversary', 'event_secret_unlock', 'event_music_access'];
  let html = roles.map(r => `
    <div class="role-option" onclick="assignSpecial('${r}')">${r.replace(/_/g, ' ')}</div>
  `).join('');
  if (categories.length > 0) {
    html += `<div style="border-top:1px solid #333; margin:12px 0 8px; padding-top:8px; font-size:12px; color:#666; text-transform:uppercase; letter-spacing:1px">Category image</div>`;
    html += categories.map(c => `
      <div class="role-option" onclick="assignCategoryFromModal('${c.id}')">${c.label}</div>
    `).join('');
  }
  list.innerHTML = html;
  modal.classList.add('show');
}

function closeModal() {
  document.getElementById('modal').classList.remove('show');
  assignTarget = null;
}

async function assignCategoryFromModal(categoryId) {
  if (!assignTarget) return;
  const manifest = manifests[currentChar];
  const img = manifest[assignTarget.path][assignTarget.tier].images[assignTarget.idx];
  closeModal();
  const resp = await fetch('/api/assign-category-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category_id: categoryId, source: `${currentChar}/images/gallery/${img.id}.jpg` }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast(`Assigned ${img.id} as ${categoryId} category image`);
    const cat = categories.find(c => c.id === categoryId);
    if (cat) cat.has_image = true;
    renderGallery();
  } else {
    toast(result.error || 'Failed', true);
  }
}

async function assignSpecial(role) {
  if (!assignTarget) return;
  const manifest = manifests[currentChar];
  const img = manifest[assignTarget.path][assignTarget.tier].images[assignTarget.idx];
  closeModal();
  const resp = await fetch('/api/assign-special', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar, image_id: img.id, role }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast(`Assigned ${img.id} as ${role}`);
    // Update local state
    const char = characters.find(c => c.id === currentChar);
    char.specials[role] = true;
    renderGallery();
  } else {
    toast(result.error || 'Failed', true);
  }
}

async function clearSpecial(role) {
  if (!confirm(`Remove ${role.replace(/_/g, ' ')} image?`)) return;
  const resp = await fetch('/api/clear-special', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar, role }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast(`Removed ${role}`);
    const char = characters.find(c => c.id === currentChar);
    char.specials[role] = false;
    renderGallery();
  }
}

function markDirty() {
  dirty[currentChar] = true;
  document.getElementById('saveBar').classList.add('show');
}

async function saveChanges() {
  for (const charId of Object.keys(dirty)) {
    await fetch('/api/save-manifest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ character: charId, manifest: manifests[charId] }),
    });
    originalManifests[charId] = JSON.parse(JSON.stringify(manifests[charId]));
  }
  dirty = {};
  document.getElementById('saveBar').classList.remove('show');
  toast('Saved!');
}

function discardChanges() {
  for (const charId of Object.keys(dirty)) {
    manifests[charId] = JSON.parse(JSON.stringify(originalManifests[charId]));
  }
  dirty = {};
  document.getElementById('saveBar').classList.remove('show');
  renderGallery();
}

function addImages(path, tier) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.accept = 'image/jpeg,image/png,image/webp';
  input.onchange = async () => {
    if (!input.files.length) return;
    const formData = new FormData();
    formData.append('character', currentChar);
    formData.append('path', path);
    formData.append('tier', tier);
    for (const f of input.files) formData.append('files', f);
    try {
      const resp = await fetch('/api/add-images', { method: 'POST', body: formData });
      const result = await resp.json();
      if (result.ok) {
        const manifest = manifests[currentChar];
        for (const img of result.images) {
          manifest[path][tier].images.push(img);
        }
        // Update image count in character bar
        const char = characters.find(c => c.id === currentChar);
        char.image_count += result.images.length;
        markDirty();
        renderCharBar();
        renderGallery();
        toast(`Added ${result.images.length} image(s)`);
      } else {
        toast(result.error || 'Upload failed', true);
      }
    } catch (err) {
      toast('Upload failed: ' + err.message, true);
    }
  };
  input.click();
}

// Lightbox
let lbImages = [];
let lbIndex = 0;

function openLightbox(path, tier, idx) {
  const manifest = manifests[currentChar];
  if (path && tier !== undefined) {
    // Gallery image — collect all images in current path
    lbImages = [];
    let startIdx = 0;
    for (const [t, td] of Object.entries(manifest[path])) {
      for (const img of (td.images || [])) {
        if (t === tier && lbImages.length === startIdx + idx) {
          // Mark the clicked image
        }
        lbImages.push({ src: `/gallery/${currentChar}/${img.id}.jpg`, label: img.id });
      }
      if (t < tier) startIdx += (td.images || []).length;
    }
    // Recalculate — find exact position
    let pos = 0;
    for (const [t, td] of Object.entries(manifest[path])) {
      if (t === tier) { pos += idx; break; }
      pos += (td.images || []).length;
    }
    lbIndex = pos;
  }
  showLightboxImage();
  document.getElementById('lightbox').classList.add('show');
}

function openLightboxSrc(src, label) {
  lbImages = [{ src, label }];
  lbIndex = 0;
  showLightboxImage();
  document.getElementById('lightbox').classList.add('show');
}

function showLightboxImage() {
  const img = lbImages[lbIndex];
  document.getElementById('lbImg').src = img.src;
  document.getElementById('lbLabel').textContent = img.label;
  document.getElementById('lbCounter').textContent = lbImages.length > 1 ? `${lbIndex + 1} / ${lbImages.length}` : '';
}

function closeLightbox() {
  document.getElementById('lightbox').classList.remove('show');
}

function lbNavigate(dir) {
  if (lbImages.length <= 1) return;
  lbIndex = (lbIndex + dir + lbImages.length) % lbImages.length;
  showLightboxImage();
}

document.addEventListener('keydown', e => {
  if (!document.getElementById('lightbox').classList.contains('show')) return;
  if (e.key === 'Escape') closeLightbox();
  else if (e.key === 'ArrowLeft') lbNavigate(-1);
  else if (e.key === 'ArrowRight') lbNavigate(1);
});

function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast show' + (isError ? ' error' : '');
  setTimeout(() => el.className = 'toast', 2000);
}

init();
</script>
</body>
</html>
"""


HTML_TEXTS_PAGE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Texts & Prompts</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0a0a0f; color: #e0e0e0; }
  .header { padding: 16px 24px; background: #111118; border-bottom: 1px solid #2a2a3e; display: flex; align-items: center; gap: 16px; }
  .header h1 { font-size: 20px; font-weight: 600; }
  .header .subtitle { color: #888; font-size: 13px; }
  .nav-links { margin-left: auto; display: flex; gap: 4px; }
  .nav-link { padding: 6px 16px; border-radius: 6px; color: #888; text-decoration: none; font-size: 13px; font-weight: 500; transition: all 0.2s; }
  .nav-link:hover { color: #ccc; background: #1a1a2e; }
  .nav-link.active { color: #fff; background: #7C3AED; }

  .chars-bar { display: flex; gap: 8px; padding: 16px 24px; overflow-x: auto; background: #0d0d14; border-bottom: 1px solid #1a1a2e; }
  .char-btn { padding: 8px 16px; border-radius: 20px; border: 2px solid #333; background: #1a1a2e; color: #ccc; cursor: pointer; font-size: 13px; white-space: nowrap; transition: all 0.2s; display: flex; align-items: center; gap: 6px; }
  .char-btn:hover { border-color: #555; }
  .char-btn.active { border-color: var(--char-color); color: #fff; background: color-mix(in srgb, var(--char-color) 20%, #1a1a2e); }
  .char-btn .count { background: #333; padding: 2px 6px; border-radius: 10px; font-size: 11px; }
  .char-btn.active .count { background: var(--char-color); }

  .main { padding: 24px; max-width: 1200px; margin: 0 auto; padding-bottom: 60px; }

  .section-tabs { display: flex; gap: 4px; margin-bottom: 20px; flex-wrap: wrap; }
  .section-tab { padding: 8px 16px; border-radius: 8px; border: 2px solid #2a2a3e; background: #1a1a2e; color: #888; cursor: pointer; font-size: 13px; font-weight: 500; transition: all 0.2s; }
  .section-tab:hover { border-color: #555; color: #ccc; }
  .section-tab.active { border-color: var(--char-color, #A78BFA); color: #fff; background: color-mix(in srgb, var(--char-color, #A78BFA) 15%, #1a1a2e); }

  .text-card { background: #111118; border: 1px solid #2a2a3e; border-radius: 12px; padding: 20px; margin-bottom: 16px; }
  .text-card h2 { font-size: 16px; font-weight: 600; margin-bottom: 12px; color: #e0e0e0; }
  .text-card h3 { font-size: 14px; font-weight: 600; margin: 16px 0 8px; color: #A78BFA; }
  .text-card h3:first-child { margin-top: 0; }

  .prompt-block { background: #0a0a0f; border: 1px solid #1a1a2e; border-radius: 8px; padding: 16px; margin-bottom: 12px; font-size: 13px; line-height: 1.7; white-space: pre-wrap; word-wrap: break-word; color: #ccc; max-height: 600px; overflow-y: auto; }
  .prompt-block::-webkit-scrollbar { width: 6px; }
  .prompt-block::-webkit-scrollbar-track { background: transparent; }
  .prompt-block::-webkit-scrollbar-thumb { background: #333; border-radius: 3px; }

  .scenario-card { background: #0a0a0f; border: 1px solid #1a1a2e; border-radius: 8px; padding: 16px; margin-bottom: 12px; }
  .scenario-card .sc-header { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
  .scenario-card .sc-title { font-weight: 600; font-size: 14px; }
  .scenario-card .sc-id { font-size: 11px; color: #666; background: #1a1a2e; padding: 2px 8px; border-radius: 4px; }
  .scenario-card .sc-desc { font-size: 13px; color: #999; margin-bottom: 8px; font-style: italic; }
  .scenario-card .sc-opening { font-size: 13px; color: #ccc; line-height: 1.6; background: #111118; padding: 12px; border-radius: 6px; border-left: 3px solid var(--char-color, #A78BFA); }

  .fact-row { display: flex; gap: 8px; align-items: flex-start; padding: 8px 0; border-bottom: 1px solid #1a1a2e; }
  .fact-row:last-child { border-bottom: none; }
  .fact-cat { font-size: 11px; background: #1a1a2e; color: #A78BFA; padding: 2px 8px; border-radius: 4px; white-space: nowrap; min-width: 80px; text-align: center; flex-shrink: 0; }
  .fact-text { font-size: 13px; color: #ccc; line-height: 1.5; }

  .milestone-card { background: #0a0a0f; border: 1px solid #1a1a2e; border-radius: 8px; padding: 16px; margin-bottom: 8px; }
  .milestone-card .ms-header { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
  .milestone-card .ms-level { font-size: 12px; font-weight: 700; color: #A78BFA; background: rgba(167,139,250,0.15); padding: 2px 8px; border-radius: 4px; }
  .milestone-card .ms-name { font-weight: 600; font-size: 14px; }
  .milestone-card .ms-hint { font-size: 13px; color: #888; margin-bottom: 4px; }
  .milestone-card .ms-hint b { color: #999; }
  .milestone-card .ms-behavior { font-size: 13px; color: #ccc; line-height: 1.5; }
  .milestone-card .ms-unlocks { font-size: 11px; color: #22c55e; margin-top: 4px; }

  .path-tabs { display: flex; gap: 4px; margin-bottom: 12px; }
  .path-tab { padding: 6px 14px; border-radius: 6px; border: 1px solid #2a2a3e; background: #1a1a2e; color: #888; cursor: pointer; font-size: 12px; font-weight: 500; transition: all 0.2s; text-transform: capitalize; }
  .path-tab:hover { border-color: #555; color: #ccc; }
  .path-tab.active { border-color: var(--char-color, #A78BFA); color: #fff; background: color-mix(in srgb, var(--char-color, #A78BFA) 15%, #1a1a2e); }

  .hint-grid { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; font-size: 13px; }
  .hint-level { color: #A78BFA; font-weight: 600; text-align: right; padding: 4px 0; }
  .hint-text { color: #ccc; padding: 4px 0; border-bottom: 1px solid #0d0d14; }

  .secret-card { background: #12121e; border: 1px solid #2a2a3e; border-radius: 8px; padding: 14px 16px; margin-bottom: 10px; transition: border-color 0.2s; }
  .secret-card:hover { border-color: #444; }
  .secret-header { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
  .secret-number { font-size: 12px; font-weight: 700; color: #A78BFA; background: rgba(167,139,250,0.15); padding: 2px 8px; border-radius: 4px; white-space: nowrap; }
  .secret-level { font-size: 11px; color: #666; }
  .secret-depth { font-size: 11px; color: #f59e0b; font-weight: 500; text-transform: uppercase; letter-spacing: 0.5px; }
  .secret-content { font-size: 13px; color: #ccc; line-height: 1.6; }

  .empty-state { padding: 60px; text-align: center; color: #555; }
  .empty-state h2 { font-size: 18px; margin-bottom: 8px; }

  .copy-btn { padding: 4px 10px; background: rgba(167,139,250,0.15); color: #A78BFA; border: 1px solid rgba(167,139,250,0.3); border-radius: 6px; cursor: pointer; font-size: 11px; float: right; transition: all 0.2s; }
  .copy-btn:hover { background: rgba(167,139,250,0.3); }

  .toast { position: fixed; bottom: 24px; right: 24px; background: #22c55e; color: #fff; padding: 12px 20px; border-radius: 8px; font-size: 14px; opacity: 0; transition: opacity 0.3s; pointer-events: none; z-index: 100; }
  .toast.show { opacity: 1; }
</style>
</head>
<body>

<div class="header">
  <h1>Texts & Prompts</h1>
  <span class="subtitle">Generated prompts, scenarios, milestones, and hints</span>
  <div class="nav-links">
    <a class="nav-link" href="/">Gallery</a>
    <a class="nav-link active" href="/texts">Texts</a>
    <a class="nav-link" href="/deploy">Deploy</a>
  </div>
</div>

<div class="chars-bar" id="charsBar"></div>
<div class="main" id="main"></div>
<div class="toast" id="toast"></div>

<script>
let characters = [];
let textData = {};
let currentChar = null;
let currentSection = 'system_prompt';

const SECTIONS = [
  { key: 'system_prompt', label: 'System Prompt' },
  { key: 'scenarios', label: 'Scenarios' },
  { key: 'knowledge_facts', label: 'Knowledge Facts' },
  { key: 'milestones', label: 'Milestones' },
  { key: 'level_hints', label: 'Level Hints' },
  { key: 'secrets', label: 'Secrets' },
  { key: 'backstory', label: 'Backstory' },
];

async function init() {
  const resp = await fetch('/api/text-characters');
  characters = await resp.json();
  renderCharBar();
  if (characters.length > 0) {
    await selectChar(characters[0].id);
  }
}

function renderCharBar() {
  const bar = document.getElementById('charsBar');
  bar.innerHTML = characters.map(c => `
    <button class="char-btn ${c.id === currentChar ? 'active' : ''}"
            style="--char-color: ${c.color}"
            onclick="selectChar('${c.id}')">
      ${c.name}
      <span class="count">${c.text_files}</span>
    </button>
  `).join('');
}

async function selectChar(charId) {
  if (charId === currentChar) return;
  currentChar = charId;
  renderCharBar();
  if (!textData[charId]) {
    const resp = await fetch(`/api/text-data/${charId}`);
    textData[charId] = await resp.json();
  }
  // Auto-select first available section
  const data = textData[charId];
  const available = SECTIONS.filter(s => data[s.key]);
  if (available.length > 0 && !data[currentSection]) {
    currentSection = available[0].key;
  }
  renderContent();
}

function selectSection(key) {
  currentSection = key;
  renderContent();
}

function renderContent() {
  const main = document.getElementById('main');
  const data = textData[currentChar];
  const char = characters.find(c => c.id === currentChar);
  if (!data || Object.keys(data).length === 0) {
    main.innerHTML = `<div class="empty-state"><h2>No text data</h2><p>No generated text files found for ${char.name}</p></div>`;
    return;
  }

  let html = '';

  // Section tabs
  html += `<div class="section-tabs" style="--char-color: ${char.color}">`;
  for (const s of SECTIONS) {
    if (!data[s.key]) continue;
    html += `<button class="section-tab ${currentSection === s.key ? 'active' : ''}" style="--char-color: ${char.color}" onclick="selectSection('${s.key}')">${s.label}</button>`;
  }
  html += `</div>`;

  // Section content
  if (currentSection === 'system_prompt' && data.system_prompt) {
    html += renderSystemPrompt(data.system_prompt);
  } else if (currentSection === 'scenarios' && data.scenarios) {
    html += renderScenarios(data.scenarios, char);
  } else if (currentSection === 'knowledge_facts' && data.knowledge_facts) {
    html += renderKnowledgeFacts(data.knowledge_facts);
  } else if (currentSection === 'milestones' && data.milestones) {
    html += renderMilestones(data.milestones, char);
  } else if (currentSection === 'level_hints' && data.level_hints) {
    html += renderLevelHints(data.level_hints, char);
  } else if (currentSection === 'secrets' && data.secrets) {
    html += renderSecrets(data.secrets, char);
  } else if (currentSection === 'backstory' && data.backstory) {
    html += renderBackstory(data.backstory);
  }

  main.innerHTML = html;
}

function renderSystemPrompt(text) {
  // Parse sections from markdown-like format
  const sections = text.split(/^# /m).filter(Boolean);
  let html = `<div class="text-card"><h2>System Prompt <button class="copy-btn" onclick="copyText('system_prompt')">Copy all</button></h2>`;
  html += `<div class="prompt-block" id="system_prompt_text">`;
  html += escapeHtml(text);
  html += `</div></div>`;
  return html;
}

function renderBackstory(text) {
  let html = `<div class="text-card"><h2>Backstory <button class="copy-btn" onclick="copyText('backstory_text')">Copy</button></h2>`;
  html += `<div class="prompt-block" id="backstory_text">${escapeHtml(text)}</div></div>`;
  return html;
}

function renderScenarios(scenarios, char) {
  let html = `<div class="text-card"><h2>Scenarios (${scenarios.length})</h2>`;
  for (const sc of scenarios) {
    html += `<div class="scenario-card" style="--char-color: ${char.color}">`;
    html += `<div class="sc-header"><span class="sc-title">${escapeHtml(sc.title || '')}</span><span class="sc-id">${escapeHtml(sc.id || '')}</span></div>`;
    if (sc.description) html += `<div class="sc-desc">${escapeHtml(sc.description)}</div>`;
    if (sc.opening_message) html += `<div class="sc-opening">${escapeHtml(sc.opening_message)}</div>`;
    html += `</div>`;
  }
  html += `</div>`;
  return html;
}

function renderKnowledgeFacts(facts) {
  let html = `<div class="text-card"><h2>Knowledge Facts (${facts.length})</h2>`;
  for (const f of facts) {
    html += `<div class="fact-row"><span class="fact-cat">${escapeHtml(f.category || '')}</span><span class="fact-text">${escapeHtml(f.fact || '')}</span></div>`;
  }
  html += `</div>`;
  return html;
}

function renderMilestones(milestones, char) {
  const paths = Object.keys(milestones);
  let html = '';

  // Path sub-tabs
  if (!window._msPath || !milestones[window._msPath]) window._msPath = paths[0];
  html += `<div class="path-tabs" style="--char-color: ${char.color}">`;
  for (const p of paths) {
    html += `<button class="path-tab ${window._msPath === p ? 'active' : ''}" style="--char-color: ${char.color}" onclick="window._msPath='${p}';renderContent()">${p}</button>`;
  }
  html += `</div>`;

  const msData = milestones[window._msPath];
  const items = msData.milestones || msData;
  html += `<div class="text-card"><h2>Milestones — ${window._msPath} (${Array.isArray(items) ? items.length : 0})</h2>`;
  if (Array.isArray(items)) {
    for (const m of items) {
      html += `<div class="milestone-card">`;
      html += `<div class="ms-header"><span class="ms-level">Lv ${m.level}</span><span class="ms-name">${escapeHtml(m.name || '')}</span></div>`;
      if (m.hint) html += `<div class="ms-hint"><b>Hint:</b> ${escapeHtml(m.hint)}</div>`;
      if (m.behavior) html += `<div class="ms-behavior">${escapeHtml(m.behavior)}</div>`;
      if (m.unlocks && m.unlocks.length > 0) html += `<div class="ms-unlocks">Unlocks: ${m.unlocks.join(', ')}</div>`;
      html += `</div>`;
    }
  }
  html += `</div>`;
  return html;
}

function renderLevelHints(hints, char) {
  const paths = Object.keys(hints);
  let html = '';

  if (!window._lhPath || !hints[window._lhPath]) window._lhPath = paths[0];
  html += `<div class="path-tabs" style="--char-color: ${char.color}">`;
  for (const p of paths) {
    const count = Object.keys(hints[p]).length;
    html += `<button class="path-tab ${window._lhPath === p ? 'active' : ''}" style="--char-color: ${char.color}" onclick="window._lhPath='${p}';renderContent()">${p} (${count})</button>`;
  }
  html += `</div>`;

  const pathHints = hints[window._lhPath];
  const levels = Object.keys(pathHints).sort((a, b) => Number(a) - Number(b));
  html += `<div class="text-card"><h2>Level Hints — ${window._lhPath} (${levels.length} levels)</h2>`;
  html += `<div class="hint-grid">`;
  for (const lv of levels) {
    html += `<div class="hint-level">${lv}</div><div class="hint-text">${escapeHtml(pathHints[lv])}</div>`;
  }
  html += `</div></div>`;
  return html;
}

function renderSecrets(secrets, char) {
  let html = `<div class="text-card"><h2>Secrets (${secrets.length})</h2>`;
  for (const s of secrets) {
    html += `<div class="secret-card">`;
    html += `<div class="secret-header">`;
    html += `<span class="secret-number">#${s.secret_number}</span>`;
    html += `<span class="secret-depth">${escapeHtml(s.depth_label)}</span>`;
    html += `<span class="secret-level">Unlock: Lv ${s.unlock_level}</span>`;
    html += `</div>`;
    html += `<div class="secret-content">${escapeHtml(s.content)}</div>`;
    html += `</div>`;
  }
  html += `</div>`;
  return html;
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function copyText(id) {
  const el = document.getElementById(id);
  if (!el) return;
  navigator.clipboard.writeText(el.textContent).then(() => toast('Copied!'));
}

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast show';
  setTimeout(() => el.className = 'toast', 2000);
}

init();
</script>
</body>
</html>
"""


HTML_DEPLOY_PAGE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Deploy — Gallery Manager</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0a0a0f; color: #e0e0e0; }
  .header { padding: 16px 24px; background: #111118; border-bottom: 1px solid #2a2a3e; display: flex; align-items: center; gap: 16px; }
  .header h1 { font-size: 20px; font-weight: 600; }
  .header .subtitle { color: #888; font-size: 13px; }
  .nav-links { margin-left: auto; display: flex; gap: 4px; }
  .nav-link { padding: 6px 16px; border-radius: 6px; color: #888; text-decoration: none; font-size: 13px; font-weight: 500; transition: all 0.2s; }
  .nav-link:hover { color: #ccc; background: #1a1a2e; }
  .nav-link.active { color: #fff; background: #7C3AED; }

  .main { padding: 24px; max-width: 1000px; margin: 0 auto; }

  .deploy-section { background: #111118; border: 1px solid #2a2a3e; border-radius: 12px; padding: 20px; margin-bottom: 16px; }
  .deploy-section h2 { font-size: 16px; font-weight: 600; margin-bottom: 4px; }
  .deploy-section .desc { font-size: 13px; color: #888; margin-bottom: 12px; }
  .deploy-section .controls { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }

  .btn-deploy { padding: 8px 20px; border-radius: 8px; border: none; font-size: 13px; font-weight: 600; cursor: pointer; transition: all 0.2s; }
  .btn-deploy:disabled { opacity: 0.4; cursor: not-allowed; }
  .btn-deploy.primary { background: #22c55e; color: #fff; }
  .btn-deploy.primary:hover:not(:disabled) { background: #16a34a; }
  .btn-deploy.secondary { background: #1a1a2e; color: #A78BFA; border: 1px solid #A78BFA; }
  .btn-deploy.secondary:hover:not(:disabled) { background: rgba(167,139,250,0.15); }

  select.deploy-select { padding: 8px 12px; border-radius: 8px; border: 1px solid #333; background: #1a1a2e; color: #e0e0e0; font-size: 13px; cursor: pointer; }
  select.deploy-select:focus { outline: none; border-color: #A78BFA; }

  .edge-btns { display: flex; gap: 6px; flex-wrap: wrap; }

  .console-section { background: #111118; border: 1px solid #2a2a3e; border-radius: 12px; padding: 20px; }
  .console-section h2 { font-size: 16px; font-weight: 600; margin-bottom: 12px; display: flex; align-items: center; gap: 8px; }
  .console-status { font-size: 12px; padding: 2px 10px; border-radius: 10px; font-weight: 500; }
  .console-status.idle { background: #1a1a2e; color: #666; }
  .console-status.running { background: rgba(59,130,246,0.2); color: #60a5fa; }
  .console-status.done { background: rgba(34,197,94,0.2); color: #22c55e; }
  .console-status.error { background: rgba(239,68,68,0.2); color: #ef4444; }

  .console-output { background: #0a0a0f; border: 1px solid #1a1a2e; border-radius: 8px; padding: 16px; font-family: 'SF Mono', 'Fira Code', 'Cascadia Code', monospace; font-size: 12px; line-height: 1.6; color: #aaa; min-height: 200px; max-height: 500px; overflow-y: auto; white-space: pre-wrap; word-break: break-all; }
  .console-output::-webkit-scrollbar { width: 6px; }
  .console-output::-webkit-scrollbar-track { background: transparent; }
  .console-output::-webkit-scrollbar-thumb { background: #333; border-radius: 3px; }
  .console-output .cmd { color: #60a5fa; }
  .console-output .err { color: #ef4444; }
  .console-output .ok { color: #22c55e; }

  .toast { position: fixed; bottom: 24px; right: 24px; background: #22c55e; color: #fff; padding: 12px 20px; border-radius: 8px; font-size: 14px; opacity: 0; transition: opacity 0.3s; pointer-events: none; z-index: 100; }
  .toast.show { opacity: 1; }
  .toast.error { background: #ef4444; }
</style>
</head>
<body>

<div class="header">
  <h1>Deploy</h1>
  <span class="subtitle">Push character data, images, and edge functions to production</span>
  <div class="nav-links">
    <a class="nav-link" href="/">Gallery</a>
    <a class="nav-link" href="/texts">Texts</a>
    <a class="nav-link active" href="/deploy">Deploy</a>
  </div>
</div>

<div class="main">

  <div class="deploy-section">
    <h2>Character Data</h2>
    <div class="desc">Regenerates seed.sql and pushes all character data to the remote Supabase database.</div>
    <div class="controls">
      <button class="btn-deploy primary" id="btnData" onclick="deployData()">Deploy All Character Data</button>
    </div>
  </div>

  <div class="deploy-section">
    <h2>Character Images</h2>
    <div class="desc">Uploads images for a selected character to Supabase Storage.</div>
    <div class="controls">
      <select class="deploy-select" id="charSelect"></select>
      <button class="btn-deploy primary" id="btnImages" onclick="deployImages()">Deploy Images</button>
    </div>
  </div>

  <div class="deploy-section">
    <h2>Edge Functions</h2>
    <div class="desc">Deploy individual edge functions with --no-verify-jwt.</div>
    <div class="edge-btns" id="edgeBtns"></div>
  </div>

  <div class="console-section">
    <h2>Output <span class="console-status idle" id="statusBadge">idle</span></h2>
    <div class="console-output" id="consoleOutput">Ready. Click a deploy button to start.</div>
  </div>

</div>

<div class="toast" id="toast"></div>

<script>
let polling = null;
let lineCursor = 0;

async function init() {
  // Populate character dropdown
  const chars = await (await fetch('/api/text-characters')).json();
  const sel = document.getElementById('charSelect');
  sel.innerHTML = chars.map(c => `<option value="${c.id}">${c.name}</option>`).join('');

  // Populate edge function buttons
  const fns = await (await fetch('/api/edge-functions')).json();
  const container = document.getElementById('edgeBtns');
  container.innerHTML = fns.map(f =>
    `<button class="btn-deploy secondary edge-fn-btn" onclick="deployEdgeFunction('${f}')">${f}</button>`
  ).join('');

  // Check if a deploy is already running
  const st = await (await fetch('/api/deploy/status?since=0')).json();
  if (st.status === 'running') {
    setButtonsDisabled(true);
    startPolling();
  }
}

function setButtonsDisabled(disabled) {
  document.getElementById('btnData').disabled = disabled;
  document.getElementById('btnImages').disabled = disabled;
  document.querySelectorAll('.edge-fn-btn').forEach(b => b.disabled = disabled);
}

async function deployData() {
  await startDeploy('/api/deploy/data', {});
}

async function deployImages() {
  const charId = document.getElementById('charSelect').value;
  if (!charId) { toast('Select a character first', true); return; }
  await startDeploy('/api/deploy/images', { character: charId });
}

async function deployEdgeFunction(name) {
  await startDeploy('/api/deploy/edge-function', { function: name });
}

async function startDeploy(url, body) {
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await resp.json();
    if (!result.ok) {
      toast(result.error || 'Deploy failed to start', true);
      return;
    }
    lineCursor = 0;
    document.getElementById('consoleOutput').textContent = '';
    setButtonsDisabled(true);
    startPolling();
  } catch (err) {
    toast('Failed: ' + err.message, true);
  }
}

function startPolling() {
  if (polling) clearInterval(polling);
  polling = setInterval(pollStatus, 500);
  pollStatus();
}

async function pollStatus() {
  try {
    const resp = await fetch(`/api/deploy/status?since=${lineCursor}`);
    const data = await resp.json();

    // Update status badge
    const badge = document.getElementById('statusBadge');
    badge.textContent = data.status;
    badge.className = 'console-status ' + data.status;

    // Append new lines
    if (data.lines && data.lines.length > 0) {
      const out = document.getElementById('consoleOutput');
      for (const line of data.lines) {
        const span = document.createElement('span');
        if (line.startsWith('$ ')) span.className = 'cmd';
        else if (line.includes('[ERROR]') || line.includes('[exit code')) span.className = 'err';
        else if (line.includes('[done]')) span.className = 'ok';
        span.textContent = line;
        out.appendChild(span);
      }
      lineCursor = data.cursor;
      out.scrollTop = out.scrollHeight;
    }

    // Stop polling when done
    if (data.status !== 'running') {
      clearInterval(polling);
      polling = null;
      setButtonsDisabled(false);
    }
  } catch (err) {
    // Network error — keep trying
  }
}

function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast show' + (isError ? ' error' : '');
  setTimeout(() => el.className = 'toast', 2500);
}

init();
</script>
</body>
</html>
"""


class GalleryHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        """Suppress default request logging for cleaner output."""
        pass

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/":
            self._serve_html()
        elif path == "/texts":
            self._serve_texts_html()
        elif path == "/deploy":
            self._serve_deploy_html()
        elif path == "/api/deploy/status":
            self._handle_deploy_status(parsed)
        elif path == "/api/edge-functions":
            self._handle_list_edge_functions()
        elif path == "/api/characters":
            self._json_response(discover_characters())
        elif path == "/api/categories":
            self._json_response(discover_categories())
        elif path.startswith("/category-image/"):
            self._serve_category_image(path)
        elif path == "/api/text-characters":
            self._json_response(discover_all_characters())
        elif path.startswith("/api/text-data/"):
            char_id = path.split("/")[-1]
            self._json_response(load_text_data(char_id))
        elif path.startswith("/api/manifest/"):
            char_id = path.split("/")[-1]
            self._json_response(load_manifest(char_id))
        elif path.startswith("/gallery/"):
            self._serve_image(path, "gallery")
        elif path.startswith("/special/"):
            self._serve_image(path, "special")
        elif path.startswith("/avatar_default/"):
            self._serve_image(path, "avatar_default")
        elif path.startswith("/avatars/"):
            self._serve_image(path, "avatars")
        elif path.startswith("/reference/"):
            # /reference/{char_id}/reference.png
            parts = path.strip("/").split("/")
            if len(parts) >= 2:
                char_id = parts[1]
                file_path = CHARACTERS_DIR / char_id / "images" / "reference.png"
                if file_path.exists():
                    self.send_response(200)
                    self.send_header("Content-Type", "image/png")
                    self.send_header("Cache-Control", "max-age=3600")
                    self.end_headers()
                    self.wfile.write(file_path.read_bytes())
                    return
            self._not_found()
            return
        else:
            self._not_found()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/api/add-images":
            self._handle_add_images()
            return

        content_length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(content_length)) if content_length else {}

        if path == "/api/save-manifest":
            self._handle_save_manifest(body)
        elif path == "/api/delete-image":
            self._handle_delete_image(body)
        elif path == "/api/assign-special":
            self._handle_assign_special(body)
        elif path == "/api/clear-special":
            self._handle_clear_special(body)
        elif path == "/api/toggle-flirt":
            self._handle_toggle_flirt(body)
        elif path == "/api/assign-category-image":
            self._handle_assign_category_image(body)
        elif path == "/api/clear-category-image":
            self._handle_clear_category_image(body)
        elif path == "/api/deploy/data":
            self._handle_deploy_start("Character Data", _run_deploy_data)
        elif path == "/api/deploy/images":
            char_id = body.get("character", "")
            if not char_id:
                self._json_response({"ok": False, "error": "No character selected"}, 400)
            else:
                self._handle_deploy_start(f"Images ({char_id})", _run_deploy_images, (char_id,))
        elif path == "/api/deploy/edge-function":
            func_name = body.get("function", "")
            if not func_name:
                self._json_response({"ok": False, "error": "No function specified"}, 400)
            else:
                self._handle_deploy_start(f"Edge Function ({func_name})", _run_deploy_edge_function, (func_name,))
        else:
            self._not_found()

    def _serve_html(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(HTML_PAGE.encode())

    def _serve_texts_html(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(HTML_TEXTS_PAGE.encode())

    def _serve_deploy_html(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(HTML_DEPLOY_PAGE.encode())

    def _handle_deploy_status(self, parsed):
        qs = urllib.parse.parse_qs(parsed.query)
        since = int(qs.get("since", [0])[0])
        new_lines = _deploy_state["lines"][since:]
        self._json_response({
            "status": _deploy_state["status"],
            "action": _deploy_state["action"],
            "lines": new_lines,
            "cursor": since + len(new_lines),
        })

    def _handle_list_edge_functions(self):
        funcs_dir = PROJECT_ROOT / "supabase" / "functions"
        funcs = sorted(
            d.name for d in funcs_dir.iterdir()
            if d.is_dir() and not d.name.startswith("_")
        ) if funcs_dir.exists() else []
        self._json_response(funcs)

    def _handle_deploy_start(self, action, target_fn, args=()):
        ok, msg = _start_deploy(action, target_fn, args)
        if ok:
            print(f"  Deploy started: {action}")
            self._json_response({"ok": True})
        else:
            self._json_response({"ok": False, "error": msg}, 409)

    def _json_response(self, data, status=200):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def _serve_image(self, url_path, img_type):
        """Serve image from characters/{id}/images/{type}/{filename}."""
        parts = url_path.strip("/").split("/")
        if len(parts) < 3:
            self._not_found()
            return
        # /gallery/{char_id}/{filename} or /special/{char_id}/{filename}
        char_id = parts[1]
        filename = parts[2].split("?")[0]  # strip query params
        type_dirs = {
            "gallery": "gallery",
            "special": "special",
            "avatar_default": "avatar_default",
            "avatars": "avatars",
        }
        subdir = type_dirs.get(img_type, img_type)
        file_path = CHARACTERS_DIR / char_id / "images" / subdir / filename
        if not file_path.exists():
            self._not_found()
            return
        self.send_response(200)
        ctype = "image/png" if filename.endswith(".png") else "image/jpeg"
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "max-age=3600")
        self.end_headers()
        self.wfile.write(file_path.read_bytes())

    def _handle_save_manifest(self, body):
        char_id = body.get("character")
        manifest = body.get("manifest")
        if not char_id or manifest is None:
            self._json_response({"error": "missing character or manifest"}, 400)
            return
        save_manifest(char_id, manifest)
        print(f"  Saved manifest for {char_id}")
        self._json_response({"ok": True})

    def _handle_toggle_flirt(self, body):
        char_id = body.get("character")
        path = body.get("path")
        tier = body.get("tier")
        idx = body.get("idx")
        if not all([char_id, path, tier]) or idx is None:
            self._json_response({"error": "missing params"}, 400)
            return
        manifest = load_manifest(char_id)
        try:
            img = manifest[path][tier]["images"][idx]
            img["flirt_only"] = not img.get("flirt_only", False)
            save_manifest(char_id, manifest)
            print(f"  Toggled flirt_only={img['flirt_only']} for {img['id']}")
            self._json_response({"ok": True, "flirt_only": img["flirt_only"], "image_id": img["id"]})
        except (KeyError, IndexError) as e:
            self._json_response({"error": str(e)}, 400)

    def _handle_delete_image(self, body):
        char_id = body.get("character")
        image_id = body.get("image_id")
        if not char_id or not image_id:
            self._json_response({"error": "missing params"}, 400)
            return
        # Delete file from disk
        img_path = CHARACTERS_DIR / char_id / "images" / "gallery" / f"{image_id}.jpg"
        txt_path = CHARACTERS_DIR / char_id / "images" / "gallery" / f"{image_id}.txt"
        deleted = False
        if img_path.exists():
            img_path.unlink()
            deleted = True
        if txt_path.exists():
            txt_path.unlink()
        print(f"  Deleted {image_id} from {char_id} (file: {deleted})")
        self._json_response({"ok": True, "deleted": deleted})

    def _handle_assign_special(self, body):
        char_id = body.get("character")
        image_id = body.get("image_id")
        role = body.get("role")
        if not all([char_id, image_id, role]):
            self._json_response({"error": "missing params"}, 400)
            return
        if role not in SPECIAL_ROLES:
            self._json_response({"error": f"invalid role: {role}"}, 400)
            return
        src = CHARACTERS_DIR / char_id / "images" / "gallery" / f"{image_id}.jpg"
        if not src.exists():
            self._json_response({"error": f"source image not found: {image_id}"}, 404)
            return
        dest_dir = CHARACTERS_DIR / char_id / "images" / "special"
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest = dest_dir / f"{role}.jpg"
        shutil.copy2(src, dest)
        print(f"  Assigned {image_id} as {role} for {char_id}")
        self._json_response({"ok": True})

    def _handle_clear_special(self, body):
        char_id = body.get("character")
        role = body.get("role")
        if not char_id or not role:
            self._json_response({"error": "missing params"}, 400)
            return
        path = CHARACTERS_DIR / char_id / "images" / "special" / f"{role}.jpg"
        if path.exists():
            path.unlink()
        print(f"  Cleared {role} for {char_id}")
        self._json_response({"ok": True})

    def _serve_category_image(self, url_path):
        """Serve category image from _shared/images/categories/{id}.jpg."""
        parts = url_path.strip("/").split("/")
        if len(parts) < 2:
            self._not_found()
            return
        filename = parts[1].split("?")[0]  # strip query params
        file_path = CATEGORY_IMAGES_DIR / filename
        if not file_path.exists():
            self._not_found()
            return
        self.send_response(200)
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Cache-Control", "max-age=3600")
        self.end_headers()
        self.wfile.write(file_path.read_bytes())

    def _handle_assign_category_image(self, body):
        category_id = body.get("category_id")
        source = body.get("source")
        if not category_id or not source:
            self._json_response({"error": "missing category_id or source"}, 400)
            return
        # Validate category_id exists
        cats = discover_categories()
        valid_ids = [c["id"] for c in cats]
        if category_id not in valid_ids:
            self._json_response({"error": f"invalid category: {category_id}"}, 400)
            return
        src_path = CHARACTERS_DIR / source
        if not src_path.exists():
            self._json_response({"error": f"source image not found: {source}"}, 404)
            return
        CATEGORY_IMAGES_DIR.mkdir(parents=True, exist_ok=True)
        dest = CATEGORY_IMAGES_DIR / f"{category_id}.jpg"
        shutil.copy2(src_path, dest)
        print(f"  Assigned category image for {category_id} from {source}")
        self._json_response({"ok": True})

    def _handle_clear_category_image(self, body):
        category_id = body.get("category_id")
        if not category_id:
            self._json_response({"error": "missing category_id"}, 400)
            return
        path = CATEGORY_IMAGES_DIR / f"{category_id}.jpg"
        if path.exists():
            path.unlink()
        print(f"  Cleared category image for {category_id}")
        self._json_response({"ok": True})

    def _handle_add_images(self):
        """Handle multipart upload of new gallery images."""
        content_type = self.headers.get("Content-Type", "")
        if "multipart/form-data" not in content_type:
            self._json_response({"error": "expected multipart/form-data"}, 400)
            return

        # Parse boundary from Content-Type header
        boundary = None
        for part in content_type.split(";"):
            part = part.strip()
            if part.startswith("boundary="):
                boundary = part[9:].strip('"')
        if not boundary:
            self._json_response({"error": "no boundary in content-type"}, 400)
            return

        content_length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(content_length)

        # Parse multipart form data
        boundary_bytes = boundary.encode()
        parts = raw.split(b"--" + boundary_bytes)
        fields = {}
        files = []

        for part in parts:
            if part in (b"", b"--\r\n", b"--"):
                continue
            part = part.strip(b"\r\n")
            if part == b"--":
                continue
            if b"\r\n\r\n" not in part:
                continue
            header_block, body = part.split(b"\r\n\r\n", 1)
            # Strip trailing boundary marker
            if body.endswith(b"\r\n"):
                body = body[:-2]
            headers_str = header_block.decode("utf-8", errors="replace")
            # Parse Content-Disposition
            name = None
            filename = None
            for line in headers_str.split("\r\n"):
                if "Content-Disposition" in line:
                    for token in line.split(";"):
                        token = token.strip()
                        if token.startswith("name="):
                            name = token[5:].strip('"')
                        elif token.startswith("filename="):
                            filename = token[9:].strip('"')
            if name == "files" and filename:
                files.append({"filename": filename, "data": body})
            elif name:
                fields[name] = body.decode("utf-8", errors="replace")

        char_id = fields.get("character")
        img_path = fields.get("path")
        img_tier = fields.get("tier")

        if not all([char_id, img_path, img_tier]):
            self._json_response({"error": "missing character, path, or tier"}, 400)
            return
        if not files:
            self._json_response({"error": "no files uploaded"}, 400)
            return

        gallery_dir = CHARACTERS_DIR / char_id / "images" / "gallery"
        gallery_dir.mkdir(parents=True, exist_ok=True)

        # Find next sequence number for this path/tier
        prefix = f"{char_id}_{img_path}_{img_tier}_"
        existing = list(gallery_dir.glob(f"{prefix}*.jpg"))
        max_seq = 0
        for f in existing:
            try:
                seq = int(f.stem.split("_")[-1])
                max_seq = max(max_seq, seq)
            except ValueError:
                pass

        added = []
        for file_info in files:
            max_seq += 1
            image_id = f"{prefix}{max_seq:02d}"
            dest = gallery_dir / f"{image_id}.jpg"

            # Convert to JPG if needed
            raw_data = file_info["data"]
            fname_lower = file_info["filename"].lower()
            if fname_lower.endswith((".png", ".webp")):
                try:
                    from PIL import Image
                    img = Image.open(BytesIO(raw_data)).convert("RGB")
                    buf = BytesIO()
                    img.save(buf, format="JPEG", quality=92)
                    raw_data = buf.getvalue()
                except ImportError:
                    # No PIL — save raw and hope it's JPEG-compatible
                    pass

            dest.write_bytes(raw_data)
            added.append({
                "id": image_id,
                "description": f"Added manually",
            })
            print(f"  Added {image_id} to {char_id}")

        self._json_response({"ok": True, "images": added})

    def _not_found(self):
        self.send_response(404)
        self.end_headers()
        self.wfile.write(b"Not found")


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


def main():
    os.chdir(CHARACTERS_DIR.parent)
    server = ReusableTCPServer(("", PORT), GalleryHandler)
    url = f"http://localhost:{PORT}"
    print(f"\nGallery Manager running at {url}")
    print(f"  Characters dir: {CHARACTERS_DIR}")
    print(f"  Press Ctrl+C to stop\n")

    # Open browser after a short delay
    threading.Timer(0.5, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
        server.shutdown()


if __name__ == "__main__":
    main()
