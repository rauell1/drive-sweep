"""Optional, opt-in AI Cleanup Advisor (NVIDIA NIM API or local Ollama).

Privacy boundary:
- Disabled by default (`ai_advisor_enabled = False`).
- Never reads or uploads file contents. Only sends path, filename, size, age,
  category and the names of neighbouring items when the user explicitly requests advice.
- The user's profile folder is sent as %USERPROFILE%, so the Windows account name is not.
"""

from __future__ import annotations

import json
import ntpath
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from app.safety import format_bytes, is_os_protected_path
from app.storage import (
    DEFAULT_AI_MODEL as DEFAULT_NVIDIA_MODEL,
    DEFAULT_OLLAMA_MODEL,
    DEFAULT_OLLAMA_URL,
    clamp_int,
    get_app_data_dir,
    write_text_atomic,
)

NVIDIA_API_URL = "https://integrate.api.nvidia.com/v1/chat/completions"
_MAX_RESPONSE_BYTES = 4 * 1024 * 1024
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """urllib repeats every header, the API key included, to wherever a redirect points."""

    def redirect_request(self, *_args, **_kwargs):
        return None


# A model on this PC is contacted directly, never through a proxy set in Windows.
_local_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect)
_remote_opener = urllib.request.build_opener(_NoRedirect)


def _is_local_url(url: str) -> bool:
    try:
        parts = urllib.parse.urlsplit(url)
        host = (parts.hostname or "").lower()
        _ = parts.port  # raises for a port that is not a number
    except ValueError:
        return False
    return parts.scheme == "http" and host in _LOCAL_HOSTS and "@" not in parts.netloc


def _post_json(opener: urllib.request.OpenerDirector, req: urllib.request.Request, timeout: float) -> dict:
    with opener.open(req, timeout=timeout) as resp:
        raw = resp.read(_MAX_RESPONSE_BYTES)
    try:
        body = json.loads(raw.decode("utf-8", "replace"))
    except ValueError as exc:
        raise RuntimeError("The AI service sent an answer DriveSweep could not read.") from exc
    return body if isinstance(body, dict) else {}


def _ai_cache_path() -> Path:
    return get_app_data_dir() / "ai_cache.json"


def load_ai_cache() -> dict:
    path = _ai_cache_path()
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_ai_cache_entry(norm_key: str, record: dict) -> dict:
    cache = load_ai_cache()
    cache[norm_key] = record
    if len(cache) > 100:
        keys = sorted(cache, key=lambda k: str(cache[k].get("analyzedAt", "")) if isinstance(cache[k], dict) else "")
        for k in keys[:-100]:
            cache.pop(k, None)
    write_text_atomic(_ai_cache_path(), json.dumps(cache, indent=2))
    return cache


def _clamp(value: object, max_len: int) -> str:
    return str(value if value is not None else "").strip()[:max_len]


_PROFILE_TOKEN = "%USERPROFILE%"


def _hide_profile(text: str) -> str:
    """Replace the user's profile folder, which carries the Windows account name."""
    home = os.path.expanduser("~").rstrip("\\/")
    if len(home) < 4:
        return text
    return re.sub(re.escape(home) + r"(?![^\\/\s|,()\"'])", lambda _m: _PROFILE_TOKEN, text, flags=re.I)


def _restore_profile(text: str, *, in_json: bool) -> str:
    """Put the real profile folder back, so paths in the answer match the items on this PC."""
    home = os.path.expanduser("~").rstrip("\\/")
    return text.replace(_PROFILE_TOKEN, json.dumps(home, ensure_ascii=False)[1:-1] if in_json else home)


def _call_llm_json(prompt: str, settings: dict, *, expect_json: bool = True) -> tuple[str, str]:
    """Call configured AI provider (NVIDIA NIM or local Ollama) and return (text, model_name)."""
    if not settings.get("ai_advisor_enabled"):
        raise RuntimeError(
            "AI Cleanup Advisor is off. Enable it in Settings and configure an NVIDIA API key or local Ollama endpoint."
        )

    provider = str(settings.get("ai_provider", "nvidia")).strip().lower()
    prompt = _hide_profile(prompt)

    if provider == "ollama":
        base_url = str(settings.get("ai_ollama_url") or DEFAULT_OLLAMA_URL).strip().rstrip("/")
        model = str(settings.get("ai_ollama_model") or DEFAULT_OLLAMA_MODEL).strip()
        if not _is_local_url(base_url):
            raise RuntimeError("Ollama URL must point to localhost or 127.0.0.1.")
        payload: dict = {
            "model": model,
            "messages": [{"role": "user", "content": prompt}],
            "stream": False,
        }
        if expect_json:
            payload["format"] = "json"
        req = urllib.request.Request(
            f"{base_url}/api/chat",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            # The first question after starting Ollama also waits for the model to load.
            body = _post_json(_local_opener, req, timeout=180)
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                raise RuntimeError(f"Ollama does not have the model {model}. Download it in Ollama first.") from exc
            raise RuntimeError(f"Could not reach local Ollama at {base_url}: {exc}") from exc
        except (urllib.error.URLError, OSError) as exc:
            raise RuntimeError(f"Could not reach local Ollama at {base_url}: {exc}") from exc
        reply = body.get("message")
        text = _strip_thinking(str((reply.get("content") if isinstance(reply, dict) else "") or ""))
        if not text:
            raise RuntimeError("Ollama returned an empty response.")
        return _restore_profile(text, in_json=expect_json), f"ollama:{model}"

    # Default: NVIDIA NIM OpenAI-compatible Chat Completions API
    api_key = str(settings.get("ai_api_key") or "").strip()
    if not api_key:
        raise RuntimeError(
            "NVIDIA API key is not configured. Add your free key in Settings or switch provider to local Ollama."
        )
    model = str(settings.get("ai_model") or DEFAULT_NVIDIA_MODEL).strip()
    if model.startswith("gemini"):
        model = DEFAULT_NVIDIA_MODEL

    payload = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.2,
        # Reasoning models spend most of this on thinking before the answer starts.
        "max_tokens": 4096,
        "stream": False,
    }
    req = urllib.request.Request(
        NVIDIA_API_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    try:
        body = _post_json(_remote_opener, req, timeout=90)
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            err_body = json.loads(exc.read(65536).decode("utf-8", "replace"))
            err_obj = err_body.get("error")
            if isinstance(err_obj, dict):
                detail = str(err_obj.get("message") or "")
            else:
                detail = str(err_body.get("detail") or err_obj or "")
        except Exception:
            detail = str(exc)
        raise RuntimeError(f"NVIDIA API error ({exc.code}): {detail or exc.reason}") from exc
    except (urllib.error.URLError, OSError) as exc:
        raise RuntimeError(f"Network error contacting NVIDIA API: {exc}") from exc

    choices = body.get("choices")
    first = choices[0] if isinstance(choices, list) and choices else None
    message = first.get("message") if isinstance(first, dict) else None
    message = message if isinstance(message, dict) else {}
    text = _strip_thinking(str(message.get("content") or "")).strip()
    if not text:
        raise RuntimeError("NVIDIA API returned an empty response.")
    return _restore_profile(text, in_json=expect_json), model


def _strip_thinking(raw_text: str) -> str:
    """Remove <think>...</think> reasoning blocks emitted by reasoning models."""
    cleaned = re.sub(r"<think>.*?</think>", "", raw_text, flags=re.S | re.I)
    if "<think>" in cleaned.lower():
        cleaned = re.split(r"<think>", cleaned, flags=re.I)[0]
    return cleaned.strip()


def _extract_json(raw_text: str) -> dict:
    text = _strip_thinking(raw_text)
    if text.startswith("```"):
        lines = text.splitlines()
        if len(lines) >= 3:
            text = "\n".join(lines[1:-1]).strip()
    candidates = [text]
    start, end = text.find("{"), text.rfind("}")
    if start != -1 and end > start:
        candidates.append(text[start : end + 1])
    for candidate in candidates:
        try:
            data = json.loads(candidate)
        except ValueError:
            continue
        if isinstance(data, dict):
            return data
    raise RuntimeError("The AI service sent an answer DriveSweep could not read.")


def advise_storage_item(raw_item: dict, settings: dict) -> dict:
    path_str = _clamp(raw_item.get("path"), 512)
    name_str = _clamp(raw_item.get("name"), 200)
    if not path_str and not name_str:
        raise ValueError("A file or folder path is required.")

    size_bytes = clamp_int(raw_item.get("sizeBytes"), 0, 1 << 62, 0)
    kind = _clamp(raw_item.get("kind") or "file", 16)
    siblings = [
        _clamp(s, 80)
        for s in (raw_item.get("siblingNames") or [])[:12]
        if str(s).strip()
    ]
    home = os.path.expanduser("~").rstrip("\\/")
    if ntpath.normcase(ntpath.dirname(path_str.rstrip("\\/"))) == ntpath.normcase(ntpath.dirname(home)):
        # This is a user account's own folder: its name and its neighbours are account names.
        siblings = []
        if ntpath.normcase(path_str.rstrip("\\/")) == ntpath.normcase(home):
            name_str = _PROFILE_TOKEN

    meta_lines = [
        f"Path: {path_str or name_str}",
        f"Name: {name_str or path_str}",
        f"Kind: {kind}",
        f"Size: {format_bytes(size_bytes)} ({size_bytes} bytes)",
    ]
    if raw_item.get("itemCount") is not None:
        meta_lines.append(f"Item count: {raw_item['itemCount']}")
    if raw_item.get("modifiedAt"):
        meta_lines.append(f"Last modified: {_clamp(raw_item['modifiedAt'], 40)}")
    if raw_item.get("ageDays") is not None:
        meta_lines.append(f"Age: {raw_item['ageDays']} days")
    if raw_item.get("parentPath"):
        meta_lines.append(f"Parent folder: {_clamp(raw_item['parentPath'], 400)}")
    if raw_item.get("category"):
        meta_lines.append(f"Category: {_clamp(raw_item['category'], 40)}")
    if siblings:
        meta_lines.append(f"Sibling entries: {', '.join(siblings)}")
    if raw_item.get("existingNote"):
        meta_lines.append(f"Rule note: {_clamp(raw_item['existingNote'], 240)}")

    prompt = (
        "You are DriveSweep's Windows storage & cleanup safety advisor. "
        "Analyze ONLY the metadata below (never assume unseen contents). "
        "Return strict JSON with keys: "
        '"verdict" ("safe" | "review" | "keep"), '
        '"title" (short plain title), '
        '"creator" (app/OS/tool that created it), '
        '"whatItIs" (1-2 concise sentences), '
        '"impactIfDeleted" (1-2 concise sentences), '
        '"recommendedAction" (1 concise sentence), '
        '"rebuildHint" (exact command or note on regeneration, or empty string), '
        '"confidenceNote" (short caveat if ambiguous).\n\n'
        + "\n".join(meta_lines)
    )

    raw_text, model = _call_llm_json(prompt, settings, expect_json=True)
    parsed = _extract_json(raw_text)
    verdict = str(parsed.get("verdict") or "review").lower()
    if verdict not in ("safe", "review", "keep"):
        verdict = "review"
    # DriveSweep's own rules win. A model must never talk someone into deleting a locked item.
    if path_str and is_os_protected_path(path_str):
        verdict = "keep"

    result = {
        "verdict": verdict,
        "title": _clamp(parsed.get("title") or name_str or path_str, 120),
        "creator": _clamp(parsed.get("creator") or "Unknown application", 120),
        "whatItIs": _clamp(parsed.get("whatItIs") or "", 600),
        "impactIfDeleted": _clamp(parsed.get("impactIfDeleted") or "", 600),
        "recommendedAction": _clamp(parsed.get("recommendedAction") or "", 400),
        "rebuildHint": _clamp(parsed.get("rebuildHint") or "", 240),
        "confidenceNote": _clamp(parsed.get("confidenceNote") or "", 300),
        "model": model,
        "analyzedAt": datetime.now(timezone.utc).isoformat(),
    }
    return result


def followup_storage_item(
    raw_item: dict,
    previous_advice: dict | None,
    history: list[dict] | None,
    question: str,
    settings: dict,
) -> dict:
    q = _clamp(question, 600)
    if not q:
        raise ValueError("Question cannot be empty.")

    path_str = _clamp(raw_item.get("path"), 512)
    size_bytes = clamp_int(raw_item.get("sizeBytes"), 0, 1 << 62, 0)
    prior = ""
    if isinstance(previous_advice, dict):
        prior = (
            f"Previous verdict: {previous_advice.get('verdict')}, "
            f"{previous_advice.get('whatItIs')} | Impact: {previous_advice.get('impactIfDeleted')}"
        )

    turns = []
    for turn in (history or [])[-6:]:
        if not isinstance(turn, dict):
            continue
        role = "User" if turn.get("role") == "user" else "Assistant"
        turns.append(f"{role}: {_clamp(turn.get('text'), 400)}")

    prompt = (
        "You are DriveSweep's Windows storage & cleanup safety advisor. "
        "Answer the user's follow-up question concisely (2-4 sentences, plain text, no markdown tables) "
        "using only the metadata provided.\n\n"
        f"Item: {path_str} ({format_bytes(size_bytes)})\n"
        f"{prior}\n"
        + ("\n".join(turns) + "\n" if turns else "")
        + f"User: {q}"
    )

    text, model = _call_llm_json(prompt, settings, expect_json=False)
    return {
        "answer": text,
        "model": model,
        "answeredAt": datetime.now(timezone.utc).isoformat(),
    }


def generate_batch_cleanup_plan(
    candidates: list[dict],
    source_label: str,
    mode: str,
    settings: dict,
) -> dict:
    clean_candidates = []
    for c in (candidates or [])[:20]:
        if not isinstance(c, dict):
            continue
        p = _clamp(c.get("path"), 400)
        if not p or c.get("safety") == "protected" or is_os_protected_path(p):
            continue
        clean_candidates.append(
            {
                "path": p,
                "name": _clamp(c.get("name") or p, 120),
                "kind": _clamp(c.get("kind") or "dir", 16),
                "sizeBytes": clamp_int(c.get("sizeBytes"), 0, 1 << 62, 0),
                "ageDays": clamp_int(c.get("ageDays"), 0, 36500, 0),
                "category": _clamp(c.get("category") or "other", 32),
                "safety": _clamp(c.get("safety") or "review", 16),
                "deltaBytes": clamp_int(c.get("deltaBytes"), -(1 << 62), 1 << 62, 0) or None,
            }
        )
    if not clean_candidates:
        raise ValueError("No candidates provided for AI Cleanup Plan.")

    lines = []
    for idx, c in enumerate(clean_candidates, 1):
        delta = f" (delta +{format_bytes(c['deltaBytes'])})" if c.get("deltaBytes") else ""
        lines.append(
            f"{idx}. [{c['kind']}] {c['path']} | {format_bytes(c['sizeBytes'])}{delta} | "
            f"age {c['ageDays']}d | cat={c['category']} | rule={c['safety']}"
        )

    focus = (
        "These items grew significantly between two storage snapshots. Explain what drove the growth and prioritize safe cleanup."
        if mode == "diff"
        else "Prioritize these top storage candidates into a safe, actionable Windows cleanup plan."
    )

    prompt = (
        f"You are DriveSweep's Windows storage planner for {source_label}. {focus}\n"
        "Return strict JSON with keys:\n"
        '"summary" (2 concise sentences),\n'
        '"recommendations": array of objects with '
        '"path" (MUST match one of the input paths verbatim), '
        '"tier" ("quick_win" | "stale_cache" | "review"), '
        '"reason" (1 concise sentence), '
        '"rebuildHint" (short rebuild note or empty string).\n'
        "Never recommend protected OS paths.\n\n"
        + "\n".join(lines)
    )

    raw_text, model = _call_llm_json(prompt, settings, expect_json=True)
    parsed = _extract_json(raw_text)

    by_path = {c["path"].lower(): c for c in clean_candidates}
    recs = []
    safe_reclaim = 0
    seen = set()
    listed = parsed.get("recommendations")
    for r in listed if isinstance(listed, list) else []:
        if not isinstance(r, dict):
            continue
        rpath = _clamp(r.get("path"), 400)
        matched = by_path.get(rpath.lower())
        if not matched or matched["path"].lower() in seen:
            continue
        seen.add(matched["path"].lower())
        tier = str(r.get("tier") or "review").lower()
        if tier not in ("quick_win", "stale_cache", "review"):
            tier = "review"
        if matched["safety"] != "safe":
            tier = "review"  # only DriveSweep's own rules can call something safe
        if tier in ("quick_win", "stale_cache"):
            safe_reclaim += matched["sizeBytes"]
        recs.append(
            {
                "path": matched["path"],
                "name": matched["name"],
                "sizeBytes": matched["sizeBytes"],
                "tier": tier,
                "reason": _clamp(r.get("reason") or "", 300),
                "rebuildHint": _clamp(r.get("rebuildHint") or "", 200),
            }
        )

    return {
        "executiveSummary": _clamp(parsed.get("summary") or "Prioritized cleanup plan ready.", 600),
        "estimatedSafeSavingsBytes": safe_reclaim,
        "anomalyHighlight": _clamp(parsed.get("anomalyHighlight") or "", 300),
        "recommendations": recs,
        "model": model,
        "analyzedAt": datetime.now(timezone.utc).isoformat(),
    }
