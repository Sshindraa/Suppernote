"""Appels modèle du harnais : abonnements par défaut, OpenRouter sur décision explicite.

Trois backends :
- ``claude``      : CLI `claude -p` (abonnement Claude Code). Prompt système réel, aucun outil.
- ``hermes``      : CLI `hermes -z` avec un provider d'abonnement (liste blanche ci-dessous).
- ``openrouter``  : HTTP direct, **facturé au token** — autorisé uniquement sur décision explicite
  du responsable (06/12/2026). Jamais choisi par défaut.

Aucune clé n'est passée aux CLI : ils utilisent leur propre session. Les variables
ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN sont retirées de l'environnement des sous-processus.
La clé OpenRouter n'est lue que par le backend ``openrouter``, dans le process Python.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
import time
from collections import namedtuple

ModelSpec = namedtuple("ModelSpec", ["backend", "model", "provider"])

# Providers Hermes autorisés : abonnements uniquement. anthropic / openrouter / etc. sont facturés au token.
SUBSCRIPTION_PROVIDERS = {"openai-codex"}
SCRUBBED_ENV = ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "OPENROUTER_API_KEY")

HERMES_ISOLATION_FLAGS = ["--ignore-user-config", "--ignore-rules", "--safe-mode", "-t", ""]
CLAUDE_ISOLATION_FLAGS = [
    "--safe-mode",
    "--no-session-persistence",
    "--disable-slash-commands",
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--output-format",
    "json",
]


class LLMError(Exception):
    """kind : auth | throttle | throttle_long | fallback | provider_refused | timeout | failed"""

    def __init__(self, kind, message, wait_s=None):
        super().__init__("%s: %s" % (kind, message))
        self.kind = kind
        self.message = message
        self.wait_s = wait_s


def family(model):
    m = model.lower().split("/")[-1]
    if m.startswith("claude") or m in ("haiku", "sonnet", "opus", "fable"):
        return "claude"
    return m.split("-")[0]


def normalize_model(model):
    return model.lower().split("/")[-1]


def check_provider_allowed(spec):
    if spec.backend == "hermes" and spec.provider not in SUBSCRIPTION_PROVIDERS:
        raise LLMError(
            "provider_refused",
            "provider %r refusé : facturé au token. Autorisés : %s"
            % (spec.provider, ", ".join(sorted(SUBSCRIPTION_PROVIDERS))),
        )


def clean_env():
    env = dict(os.environ)
    for name in SCRUBBED_ENV:
        env.pop(name, None)
    return env


def _run(cmd, input_text, env, cwd, timeout):
    """Point d'injection pour les tests."""
    p = subprocess.run(
        cmd,
        input=input_text,
        capture_output=True,
        text=True,
        env=env,
        cwd=cwd,
        timeout=timeout,
    )
    return p.returncode, p.stdout, p.stderr


_THROTTLE_RE = re.compile(r"\b429\b|usage limit|rate.?limit|too many requests|limit (has been )?reached|overloaded|quota", re.I)
_AUTH_RE = re.compile(r"failed to authenticate|oauth|not logged in|unauthori[sz]ed|\b401\b|invalid api key|session expired|please run .*(login|setup-token)", re.I)


def parse_wait_seconds(text):
    """Extrait un délai d'attente d'un message d'erreur (retry-after, « in 49m », « in 1h 5m »)."""
    m = re.search(r"retry[- ]after[^0-9]{0,5}(\d+)", text, re.I)
    if m:
        return int(m.group(1))
    m = re.search(r"\(in\s+(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?\)", text, re.I)
    if m and any(m.groups()):
        h, mi, s = (int(x) if x else 0 for x in m.groups())
        return h * 3600 + mi * 60 + s
    m = re.search(r"in\s+~?\s*(\d+)\s*(seconds?|secs?|s|minutes?|mins?|m)\b", text, re.I)
    if m:
        n = int(m.group(1))
        return n * 60 if m.group(2).lower().startswith("m") else n
    return None


def classify_failure(text):
    if _AUTH_RE.search(text):
        return "auth"
    if _THROTTLE_RE.search(text):
        return "throttle"
    return "failed"


def _num(d, *keys):
    for k in keys:
        v = d.get(k) if isinstance(d, dict) else None
        if isinstance(v, (int, float)):
            return v
    return 0


# ---------------------------------------------------------------- hermes

def hermes_command(spec, prompt, usage_file):
    # Le prompt ne doit pas commencer par '-' (argparse le prendrait pour un flag).
    if prompt.startswith("-"):
        prompt = "\u200b" + prompt
    return (
        ["hermes", "-z", prompt, "-m", spec.model, "--provider", spec.provider, "--usage-file", usage_file]
        + HERMES_ISOLATION_FLAGS
    )


def call_hermes(spec, system, user, timeout_s):
    prompt = user if not system else "[CONSIGNES]\n%s\n[/CONSIGNES]\n\n%s" % (system.strip(), user)
    with tempfile.TemporaryDirectory(prefix="evals-hermes-") as tmp:
        usage_file = os.path.join(tmp, "usage.json")
        t0 = time.time()
        try:
            rc, out, err = _run(hermes_command(spec, prompt, usage_file), None, clean_env(), tmp, timeout_s)
        except subprocess.TimeoutExpired:
            raise LLMError("timeout", "hermes > %ss" % timeout_s)
        latency = time.time() - t0
        usage = {}
        if os.path.exists(usage_file):
            try:
                with open(usage_file, encoding="utf-8") as f:
                    usage = json.load(f)
            except ValueError:
                usage = {}
    text = (out or "").strip()
    combined = "%s\n%s" % (out or "", err or "")
    # hermes renvoie rc=0 même quand le provider refuse : seul usage-file fait foi.
    if rc != 0 or not usage or usage.get("failed") or usage.get("completed") is False:
        kind = classify_failure(combined)
        raise LLMError(kind, combined.strip()[-300:] or "échec sans message", parse_wait_seconds(combined))
    got_model = normalize_model(str(usage.get("model") or ""))
    got_provider = str(usage.get("provider") or "")
    if got_model != normalize_model(spec.model) or got_provider != spec.provider:
        # repli automatique sur un autre modèle (ex. modèle gratuit) : jamais accepté silencieusement
        raise LLMError("fallback", "demandé %s/%s, servi par %s/%s" % (spec.provider, spec.model, got_provider, got_model))
    if not text:
        raise LLMError("failed", "réponse vide")
    return {
        "text": text,
        "input_tokens": int(_num(usage, "input_tokens")),
        "output_tokens": int(_num(usage, "output_tokens")),
        "cache_read_tokens": int(_num(usage, "cache_read_tokens")),
        "cache_write_tokens": int(_num(usage, "cache_write_tokens")),
        "tokens_include_cache": True,
        "latency_s": round(latency, 3),
        "model": spec.model,
        "provider": spec.provider,
        "backend": "hermes",
    }


# ---------------------------------------------------------------- claude

def claude_command(spec, system):
    cmd = ["claude", "-p", "--model", spec.model]
    cmd += CLAUDE_ISOLATION_FLAGS
    cmd += ["--system-prompt", system or "Tu es un assistant de rédaction."]
    # variadique : en dernier, valeur vide = aucun outil
    cmd += ["--tools", ""]
    return cmd


def call_claude(spec, system, user, timeout_s):
    with tempfile.TemporaryDirectory(prefix="evals-claude-") as tmp:
        t0 = time.time()
        try:
            rc, out, err = _run(claude_command(spec, system), user, clean_env(), tmp, timeout_s)
        except subprocess.TimeoutExpired:
            raise LLMError("timeout", "claude > %ss" % timeout_s)
        latency = time.time() - t0
    combined = "%s\n%s" % (out or "", err or "")
    data = None
    try:
        data = json.loads(out)
    except (ValueError, TypeError):
        data = None
    if isinstance(data, list):  # stream-json / tableau d'événements : on prend l'événement result
        data = next((e for e in reversed(data) if isinstance(e, dict) and e.get("type") == "result"), None)
    if not isinstance(data, dict) or rc != 0 or data.get("is_error"):
        msg = combined
        if isinstance(data, dict) and data.get("result"):
            msg = str(data["result"])
        msg = msg.strip()
        raise LLMError(classify_failure(msg + combined), msg[-300:] or "échec sans message", parse_wait_seconds(combined))
    text = str(data.get("result") or "").strip()
    if not text:
        raise LLMError("failed", "réponse vide")
    usage = data.get("usage") or {}
    return {
        "text": text,
        "input_tokens": int(_num(usage, "input_tokens")),
        "output_tokens": int(_num(usage, "output_tokens")),
        "cache_read_tokens": int(_num(usage, "cache_read_input_tokens")),
        "cache_write_tokens": int(_num(usage, "cache_creation_input_tokens")),
        "tokens_include_cache": False,
        "latency_s": round(latency, 3),
        "model": spec.model,
        "provider": "claude-code",
        "backend": "claude",
    }


# ---------------------------------------------------------------- openrouter

OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
OPENROUTER_DEFAULT_MAX_TOKENS = 8192
_key_cache = {}


def openrouter_key():
    """Clé OpenRouter : variable d'environnement, sinon ~/.hermes/.env. Jamais journalisée."""
    if _key_cache.get("key"):
        return _key_cache["key"]
    key = (os.environ.get("OPENROUTER_API_KEY") or "").strip()
    if not key:
        path = os.path.expanduser("~/.hermes/.env")
        try:
            with open(path, encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if line.startswith("OPENROUTER_API_KEY=") and "=" in line:
                        key = line.split("=", 1)[1].strip().strip('"').strip("'")
                        break
        except OSError:
            pass
    if not key:
        raise LLMError("auth", "OPENROUTER_API_KEY absente (environnement et ~/.hermes/.env)")
    _key_cache["key"] = key
    return key


def _http_post_json(url, payload, headers, timeout_s):
    """Point d'injection pour les tests. Retourne (status, corps_texte, en-têtes)."""
    import urllib.error
    import urllib.request

    req = urllib.request.Request(
        url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST"
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as r:
            return int(r.status), r.read().decode("utf-8", "replace"), dict(r.headers)
    except urllib.error.HTTPError as e:
        return int(e.code), (e.read() or b"").decode("utf-8", "replace"), dict(e.headers or {})


def _retry_after(headers, body):
    for k, v in (headers or {}).items():
        if k.lower() == "retry-after":
            try:
                return int(str(v).strip())
            except ValueError:
                break
    return parse_wait_seconds(body or "")


def call_openrouter(spec, system, user, timeout_s, max_tokens=None):
    """Appel HTTP direct à OpenRouter. Facturé au token : jamais un défaut silencieux."""
    max_tokens = max_tokens or OPENROUTER_DEFAULT_MAX_TOKENS
    messages = []
    if system:
        messages.append({"role": "system", "content": system.strip()})
    messages.append({"role": "user", "content": user})
    # `usage.include` est indispensable : sans lui OpenRouter n'expose pas `usage.cost`
    # (montant réellement facturé), et le rapport retombe sur une estimation.
    payload = {
        "model": spec.model,
        "messages": messages,
        "max_tokens": int(max_tokens),
        "usage": {"include": True},
    }
    headers = {
        "Authorization": "Bearer " + openrouter_key(),
        "Content-Type": "application/json",
        "HTTP-Referer": "https://suppernote.com",
        "X-Title": "suppernote-content-evals",
    }
    t0 = time.time()
    try:
        status, body, resp_headers = _http_post_json(OPENROUTER_URL, payload, headers, timeout_s)
    except Exception as e:  # timeout réseau, DNS, socket
        raise LLMError("timeout", "openrouter : %s" % str(e)[:200])
    latency = time.time() - t0
    data = None
    try:
        data = json.loads(body)
    except (ValueError, TypeError):
        data = None
    err = (data or {}).get("error") if isinstance(data, dict) else None
    if status == 429 or (err and _THROTTLE_RE.search(json.dumps(err, ensure_ascii=False))):
        raise LLMError("throttle", "HTTP 429 : %s" % body[:200], _retry_after(resp_headers, body))
    if status in (401, 403):
        raise LLMError("auth", "HTTP %s : %s" % (status, body[:200]))
    if status >= 400 or err:
        msg = json.dumps(err, ensure_ascii=False) if err else body
        raise LLMError(classify_failure(msg), msg[:300], _retry_after(resp_headers, msg))
    choices = (data or {}).get("choices") or []
    message = (choices[0].get("message") if choices else {}) or {}
    text = (message.get("content") or "").strip()
    reasoning = message.get("reasoning") or message.get("reasoning_content") or ""
    if not text:
        # Piège vérifié : un raisonnement long peut consommer tout max_tokens et laisser content vide.
        raise LLMError(
            "failed",
            "content vide (finish_reason=%s, reasoning=%d car.) : augmenter max_tokens"
            % ((choices[0].get("finish_reason") if choices else "?"), len(str(reasoning))),
        )
    served = str((data or {}).get("model") or "")
    if served and normalize_model(served) != normalize_model(spec.model):
        raise LLMError("fallback", "demandé %s, servi par %s" % (spec.model, served))
    usage = (data or {}).get("usage") or {}
    details = usage.get("completion_tokens_details") or {}
    prompt_details = usage.get("prompt_tokens_details") or {}
    return {
        "text": text,
        "input_tokens": int(_num(usage, "prompt_tokens", "input_tokens")),
        "output_tokens": int(_num(usage, "completion_tokens", "output_tokens")),
        "reasoning_tokens": int(_num(details, "reasoning_tokens")),
        "cache_read_tokens": int(_num(prompt_details, "cached_tokens")),
        "cache_write_tokens": 0,
        "tokens_include_cache": True,
        "latency_s": round(latency, 3),
        "model": spec.model,
        "provider": "openrouter",
        "upstream": (data or {}).get("provider"),
        "backend": "openrouter",
        "billed_usd": usage.get("cost") if type(usage.get("cost")) in (int, float) else None,
    }


def call_model(spec, system, user, timeout_s=300, max_tokens=None):
    check_provider_allowed(spec)
    if spec.backend == "claude":
        return call_claude(spec, system, user, timeout_s)
    if spec.backend == "hermes":
        return call_hermes(spec, system, user, timeout_s)
    if spec.backend == "openrouter":
        return call_openrouter(spec, system, user, timeout_s, max_tokens=max_tokens)
    raise LLMError("failed", "backend inconnu : %s" % spec.backend)


def call_with_backoff(spec, system, user, timeout_s=300, max_wait_s=900, max_attempts=5, sleep=time.sleep, events=None, role="producer"):
    """Appelle le modèle ; sur 429/throttle attend (retry-after sinon backoff exponentiel).

    Une attente annoncée > max_wait_s lève LLMError('throttle_long') : le run s'arrête proprement
    et sera repris avec --resume. Tous les throttles sont consignés dans `events`.
    """
    events = events if events is not None else []
    for attempt in range(max_attempts):
        try:
            return call_model(spec, system, user, timeout_s)
        except LLMError as e:
            if e.kind != "throttle":
                raise
            wait = e.wait_s if e.wait_s is not None else min(30 * (2 ** attempt), 600)
            events.append({"role": role, "attempt": attempt + 1, "wait_s": wait, "announced": e.wait_s is not None, "message": e.message[:200]})
            if wait > max_wait_s:
                raise LLMError("throttle_long", "attente annoncée %ss > max %ss : %s" % (wait, max_wait_s, e.message[:120]), wait)
            sleep(wait + 1)
    raise LLMError("throttle", "toujours limité après %d tentatives" % max_attempts)


def probe(spec, timeout_s=90):
    """Test minimal de disponibilité. Retourne (ok, raison)."""
    try:
        r = call_model(spec, "Réponds par un seul mot.", "Réponds : ok", timeout_s)
        return True, "ok (%.1fs)" % r["latency_s"]
    except LLMError as e:
        return False, "%s: %s" % (e.kind, e.message[:160])


def estimate_cost_usd(pricing, model, resp):
    """Équivalent API théorique. None si le modèle n'a pas de prix connu."""
    p = (pricing.get("models") or {}).get(normalize_model(model))
    if not p:
        return None
    inp, out = resp.get("input_tokens", 0), resp.get("output_tokens", 0)
    cr, cw = resp.get("cache_read_tokens", 0), resp.get("cache_write_tokens", 0)
    plain = max(inp - cr - cw, 0) if resp.get("tokens_include_cache") else inp
    usd = plain * p["input"] + cr * p.get("cache_read", p["input"]) + cw * p.get("cache_write", p["input"]) + out * p["output"]
    return usd / 1e6
