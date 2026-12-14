"""Optional, opt-in AI Cleanup Advisor (NVIDIA NIM API or local Ollama).

Privacy boundary:
- Disabled by default (`ai_advisor_enabled = False`).
- Never reads or uploads file contents. Only sends path, filename, size, age,
  and sibling folder names when the user explicitly requests advice.
"""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from app.safety import format_bytes
from app.storage import get_app_data_dir

DEFAULT_NVIDIA_MODEL = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"
NVIDIA_API_URL = "https://integrate.api.nvidia.com/v1/chat/completions"
DEFAULT_OLLAMA_URL = "http://localhost:11434"
DEFAULT_OLLAMA_MODEL = "llama3.2"


def _ai_cache_path() -> Path:
    return get_app_data_dir() / "ai_cache.json"


def load_ai_cache() -> dict:
    path = _ai_cache_path()
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def save_ai_cache_entry(norm_key: str, record: dict) -> dict:
    cache = load_ai_cache()
    cache[norm_key] = record
    if len(cache) > 100:
        keys = sorted(cache.keys(), key=lambda k: str(cache[k].get("analyzedAt", "")))
        for k in keys[:-100]:
            cache.pop(k, None)
    path = _ai_cache_path()
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(cache, indent=2), encoding="utf-8")
    tmp.replace(path)
    return cache


def _clamp(value: object, max_len: int) -> str:
    return str(value if value is not None else "").strip()[:max_len]


def _call_llm_json(prompt: str, settings: dict, *, expect_json: bool = True) -> tuple[str, str]:
    """Call configured AI provider (NVIDIA NIM or local Ollama) and return (text, model_name)."""
    if not settings.get("ai_advisor_enabled"):
        raise RuntimeError(
            "AI Cleanup Advisor is off. Enable it in Settings and configure an NVIDIA API key or local Ollama endpoint."
        )

    provider = str(settings.get("ai_provider", "nvidia")).strip().lower()

    if provider == "ollama":
        base_url = str(settings.get("ai_ollama_url") or DEFAULT_OLLAMA_URL).strip().rstrip("/")
        model = str(settings.get("ai_ollama_model") or DEFAULT_OLLAMA_MODEL).strip()
        if not (base_url.startswith("http://127.0.0.1") or base_url.startswith("http://localhost")):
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
            with urllib.request.urlopen(req, timeout=45) as resp:
                body = json.loads(resp.read().decode("utf-8"))
        except urllib.error.URLError as exc:
            raise RuntimeError(f"Could not reach local Ollama at {base_url}: {exc}") from exc
        text = str(((body.get("message") or {}).get("content")) or "").strip()
        if not text:
            raise RuntimeError("Ollama returned an empty response.")
        return text, f"ollama:{model}"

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
        "max_tokens": 1024,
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
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            err_body = json.loads(exc.read().decode("utf-8"))
            err_obj = err_body.get("error")
            if isinstance(err_obj, dict):
                detail = str(err_obj.get("message") or "")
            else:
                detail = str(err_body.get("detail") or err_obj or "")
        except Exception:
            detail = str(exc)
        raise RuntimeError(f"NVIDIA API error ({exc.code}): {detail or exc.reason}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Network error contacting NVIDIA API: {exc}") from exc

    choices = body.get("choices") or []
    message = (choices[0].get("message") or {}) if choices else {}
    text = _strip_thinking(str(message.get("content") or "")).strip()
    if not text:
        raise RuntimeError("NVIDIA API returned an empty response.")
    return text, model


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
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end > start:
            return json.loads(text[start : end + 1])
        raise


def advise_storage_item(raw_item: dict, settings: dict) -> dict:
    path_str = _clamp(raw_item.get("path"), 512)
    name_str = _clamp(raw_item.get("name"), 200)
    if not path_str and not name_str:
        raise ValueError("A file or folder path is required.")

    size_bytes = max(0, int(raw_item.get("sizeBytes") or 0))
    kind = _clamp(raw_item.get("kind") or "file", 16)
    siblings = [
        _clamp(s, 80)
        for s in (raw_item.get("siblingNames") or [])[:12]
        if str(s).strip()
    ]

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
    size_bytes = max(0, int(raw_item.get("sizeBytes") or 0))
    prior = ""
    if isinstance(previous_advice, dict):
        prior = (
            f"Previous verdict: {previous_advice.get('verdict')} — "
            f"{previous_advice.get('whatItIs')} | Impact: {previous_advice.get('impactIfDeleted')}"
        )

    turns = []
    for turn in (history or [])[-6:]:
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
        if not p:
            continue
        clean_candidates.append(
            {
                "path": p,
                "name": _clamp(c.get("name") or p, 120),
                "kind": _clamp(c.get("kind") or "dir", 16),
                "sizeBytes": max(0, int(c.get("sizeBytes") or 0)),
                "ageDays": int(c.get("ageDays") or 0),
                "category": _clamp(c.get("category") or "other", 32),
                "safety": _clamp(c.get("safety") or "review", 16),
                "deltaBytes": int(c["deltaBytes"]) if c.get("deltaBytes") is not None else None,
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
    for r in parsed.get("recommendations") or []:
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
