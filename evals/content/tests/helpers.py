"""Aides communes aux tests. Les fixtures ci-dessous sont des FIXTURES DE TEST, pas des cas d'éval."""
import json
import os
import sys

TESTS_DIR = os.path.dirname(os.path.abspath(__file__))
CONTENT_DIR = os.path.dirname(TESTS_DIR)
if CONTENT_DIR not in sys.path:
    sys.path.insert(0, CONTENT_DIR)

import llm  # noqa: E402


def fixture(name):
    with open(os.path.join(TESTS_DIR, "fixtures", name), encoding="utf-8") as f:
        return json.load(f)


def rubric():
    with open(os.path.join(CONTENT_DIR, "rubric.json"), encoding="utf-8") as f:
        return json.load(f)


def pricing():
    with open(os.path.join(CONTENT_DIR, "pricing.json"), encoding="utf-8") as f:
        return json.load(f)


GOOD_EMAIL = (
    "Objet : Votre essai se termine dans 3 jours\n\n"
    "Bonjour,\n\n"
    "L'essai de Chez Marco se termine dans 3 jours. Pour continuer sans interruption, "
    "choisissez votre formule ici : https://app.example.test/essai\n\n"
    "Cordialement,\nL'équipe Suppernote"
)

GOOD_SMS = "Chez Marco : votre essai Suppernote se termine dans 3 jours. Choisissez votre formule : https://app.example.test/essai STOP au 36000"

ALL_PASS_JUDGE = json.dumps(
    {k: {"verdict": "PASS", "evidence": "ok"} for k in ("M3_aucune_invention", "M4_un_seul_cta", "M5_mentions_obligatoires", "W1_ton_marque", "W3_informations_cles")}
)


def fake_resp(text, **kw):
    r = {
        "text": text, "input_tokens": 1000, "output_tokens": 200, "cache_read_tokens": 0, "cache_write_tokens": 0,
        "tokens_include_cache": True, "latency_s": 0.01, "model": "m", "provider": "p", "backend": "hermes",
    }
    r.update(kw)
    return r


def write_case_dir(root, dev=(), heldout=()):
    for split, cases in (("dev", dev), ("heldout", heldout)):
        d = os.path.join(root, split)
        os.makedirs(d, exist_ok=True)
        for c in cases:
            with open(os.path.join(d, c["id"] + ".json"), "w", encoding="utf-8") as f:
                json.dump(c, f, ensure_ascii=False)


__all__ = ["llm"]
