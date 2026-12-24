import json
import os
import subprocess
import unittest
from unittest import mock

import helpers
import llm

HERMES = llm.ModelSpec("hermes", "gpt-6.1-terra", "openai-codex")
CLAUDE = llm.ModelSpec("claude", "claude-haiku-5-5", None)


def usage_for(model="gpt-6.1-terra", provider="openai-codex", **kw):
    u = {"input_tokens": 1000, "output_tokens": 50, "cache_read_tokens": 0, "cache_write_tokens": 0, "model": model,
         "provider": provider, "completed": True, "failed": False, "api_calls": 1}
    u.update(kw)
    return u


def fake_hermes(out="réponse", usage=None, rc=0, capture=None):
    def _run(cmd, input_text, env, cwd, timeout):
        if capture is not None:
            capture.update({"cmd": cmd, "env": env, "cwd": cwd})
        path = cmd[cmd.index("--usage-file") + 1]
        if usage is not None:
            with open(path, "w", encoding="utf-8") as f:
                json.dump(usage, f)
        return rc, out, ""

    return _run


class Parsing(unittest.TestCase):
    def test_attente_dans_le_message_hermes(self):
        self.assertEqual(llm.parse_wait_seconds("HTTP 429: The usage limit has been reached\n\nLimit resets at 22:39 (in 49m)."), 49 * 60)
        self.assertEqual(llm.parse_wait_seconds("Limit resets (in 1h 5m)"), 3900)

    def test_retry_after(self):
        self.assertEqual(llm.parse_wait_seconds("429 Too Many Requests, retry-after: 30"), 30)
        self.assertEqual(llm.parse_wait_seconds("please retry in 45 seconds"), 45)

    def test_attente_approximative_avec_tilde(self):
        self.assertEqual(llm.parse_wait_seconds("its usage limit resets in ~37 min. Send /retry after that"), 37 * 60)

    def test_pas_de_delai(self):
        self.assertIsNone(llm.parse_wait_seconds("boom"))

    def test_classification(self):
        self.assertEqual(llm.classify_failure("Failed to authenticate: OAuth session expired and could not be refreshed"), "auth")
        self.assertEqual(llm.classify_failure("HTTP 429: The usage limit has been reached"), "throttle")
        self.assertEqual(llm.classify_failure("The 'gpt-5' model is not supported"), "failed")


class Isolation(unittest.TestCase):
    def test_commande_hermes_sans_outils_ni_config(self):
        cap = {}
        with mock.patch.object(llm, "_run", fake_hermes(usage=usage_for(), capture=cap)):
            llm.call_model(HERMES, "SYS", "USER", 30)
        cmd = cap["cmd"]
        for flag in ("--ignore-user-config", "--ignore-rules", "--safe-mode"):
            self.assertIn(flag, cmd)
        i = cmd.index("-t")
        self.assertEqual(cmd[i + 1], "")  # aucun toolset
        self.assertEqual(cmd[cmd.index("--provider") + 1], "openai-codex")
        self.assertNotEqual(os.path.realpath(cap["cwd"]), os.path.realpath(os.getcwd()))  # pas de AGENTS.md du dépôt
        prompt = cmd[cmd.index("-z") + 1]
        self.assertIn("SYS", prompt)
        self.assertFalse(prompt.startswith("-"))

    def test_commande_claude_sans_outils_avec_systeme(self):
        cmd = llm.claude_command(CLAUDE, "SYS")
        self.assertEqual(cmd[:2], ["claude", "-p"])
        self.assertEqual(cmd[cmd.index("--tools") + 1], "")
        self.assertEqual(cmd[cmd.index("--system-prompt") + 1], "SYS")
        for flag in ("--safe-mode", "--no-session-persistence", "--disable-slash-commands", "--strict-mcp-config"):
            self.assertIn(flag, cmd)

    def test_cles_api_retirees_de_l_environnement(self):
        cap = {}
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "x", "ANTHROPIC_AUTH_TOKEN": "y", "OPENAI_API_KEY": "z"}):
            with mock.patch.object(llm, "_run", fake_hermes(usage=usage_for(), capture=cap)):
                llm.call_model(HERMES, None, "USER", 30)
        for k in llm.SCRUBBED_ENV:
            self.assertNotIn(k, cap["env"])

    def test_providers_factures_refuses(self):
        for provider in ("anthropic", "openrouter", "openai"):
            with self.assertRaises(llm.LLMError) as cm:
                llm.call_model(llm.ModelSpec("hermes", "m", provider), None, "u", 5)
            self.assertEqual(cm.exception.kind, "provider_refused")


class Failures(unittest.TestCase):
    def test_hermes_429_rc0_detecte_via_usage_file(self):
        msg = "ChatGPT or Codex rejected.\n\nProvider said: HTTP 429: The usage limit has been reached\n\nLimit resets at 22:39 (in 49m)."
        with mock.patch.object(llm, "_run", fake_hermes(out=msg, usage=usage_for(completed=False, failed=True, input_tokens=None))):
            with self.assertRaises(llm.LLMError) as cm:
                llm.call_model(HERMES, None, "u", 5)
        self.assertEqual(cm.exception.kind, "throttle")
        self.assertEqual(cm.exception.wait_s, 49 * 60)

    def test_usage_file_absent_est_un_echec(self):
        with mock.patch.object(llm, "_run", fake_hermes(out="réponse", usage=None)):
            with self.assertRaises(llm.LLMError):
                llm.call_model(HERMES, None, "u", 5)

    def test_repli_silencieux_sur_un_autre_modele_refuse(self):
        with mock.patch.object(llm, "_run", fake_hermes(usage=usage_for(model="free-model", provider="openrouter"))):
            with self.assertRaises(llm.LLMError) as cm:
                llm.call_model(HERMES, None, "u", 5)
        self.assertEqual(cm.exception.kind, "fallback")

    def test_hermes_ok(self):
        with mock.patch.object(llm, "_run", fake_hermes(out="Objet : x", usage=usage_for())):
            r = llm.call_model(HERMES, None, "u", 5)
        self.assertEqual((r["text"], r["input_tokens"], r["output_tokens"]), ("Objet : x", 1000, 50))

    def test_claude_session_expiree(self):
        def run(cmd, input_text, env, cwd, timeout):
            return 1, "Failed to authenticate: OAuth session expired and could not be refreshed", ""

        with mock.patch.object(llm, "_run", run):
            with self.assertRaises(llm.LLMError) as cm:
                llm.call_model(CLAUDE, "s", "u", 5)
        self.assertEqual(cm.exception.kind, "auth")
        with mock.patch.object(llm, "_run", run):
            ok, why = llm.probe(CLAUDE)
        self.assertFalse(ok)
        self.assertIn("auth", why)

    def test_claude_json_ok(self):
        payload = json.dumps({"type": "result", "is_error": False, "result": "Bonjour", "usage": {"input_tokens": 10, "output_tokens": 3, "cache_read_input_tokens": 5}})
        with mock.patch.object(llm, "_run", lambda *a, **k: (0, payload, "")):
            r = llm.call_model(CLAUDE, "s", "u", 5)
        self.assertEqual((r["text"], r["input_tokens"], r["cache_read_tokens"]), ("Bonjour", 10, 5))

    def test_claude_is_error_429(self):
        payload = json.dumps({"type": "result", "is_error": True, "result": "API Error: 429 rate limit"})
        with mock.patch.object(llm, "_run", lambda *a, **k: (1, payload, "")):
            with self.assertRaises(llm.LLMError) as cm:
                llm.call_model(CLAUDE, "s", "u", 5)
        self.assertEqual(cm.exception.kind, "throttle")

    def test_timeout(self):
        def run(*a, **k):
            raise subprocess.TimeoutExpired("hermes", 1)

        with mock.patch.object(llm, "_run", run):
            with self.assertRaises(llm.LLMError) as cm:
                llm.call_model(HERMES, None, "u", 1)
        self.assertEqual(cm.exception.kind, "timeout")


class Backoff(unittest.TestCase):
    def test_429_puis_succes_attend_le_delai_annonce(self):
        outcomes = [llm.LLMError("throttle", "429", 20), helpers.fake_resp("ok")]
        slept, events = [], []

        def fake(spec, system, user, timeout_s):
            o = outcomes.pop(0)
            if isinstance(o, Exception):
                raise o
            return o

        with mock.patch.object(llm, "call_model", fake):
            r = llm.call_with_backoff(HERMES, None, "u", sleep=slept.append, events=events)
        self.assertEqual(r["text"], "ok")
        self.assertEqual(slept, [21])
        self.assertEqual(events[0]["wait_s"], 20)
        self.assertTrue(events[0]["announced"])

    def test_backoff_exponentiel_sans_delai_annonce(self):
        slept = []
        errs = [llm.LLMError("throttle", "429") for _ in range(3)]

        def fake(spec, system, user, timeout_s):
            if errs:
                raise errs.pop(0)
            return helpers.fake_resp("ok")

        with mock.patch.object(llm, "call_model", fake):
            llm.call_with_backoff(HERMES, None, "u", sleep=slept.append)
        self.assertEqual(slept, [31, 61, 121])

    def test_attente_trop_longue_arrete_proprement(self):
        slept = []

        def fake(spec, system, user, timeout_s):
            raise llm.LLMError("throttle", "usage limit", 49 * 60)

        with mock.patch.object(llm, "call_model", fake):
            with self.assertRaises(llm.LLMError) as cm:
                llm.call_with_backoff(HERMES, None, "u", max_wait_s=900, sleep=slept.append)
        self.assertEqual(cm.exception.kind, "throttle_long")
        self.assertEqual(slept, [])

    def test_auth_non_reessaye(self):
        calls = []

        def fake(spec, system, user, timeout_s):
            calls.append(1)
            raise llm.LLMError("auth", "expired")

        with mock.patch.object(llm, "call_model", fake):
            with self.assertRaises(llm.LLMError):
                llm.call_with_backoff(CLAUDE, "s", "u", sleep=lambda s: None)
        self.assertEqual(len(calls), 1)


class Cost(unittest.TestCase):
    def test_cout_hermes_tokens_incluant_le_cache(self):
        pricing = helpers.pricing()
        resp = {"input_tokens": 1000, "output_tokens": 100, "cache_read_tokens": 0, "cache_write_tokens": 0, "tokens_include_cache": True}
        # gpt-6.1-terra : 1.00 $/M entrée, 5.00 $/M sortie
        self.assertAlmostEqual(llm.estimate_cost_usd(pricing, "gpt-6.1-terra", resp), 0.0015, places=7)

    def test_modele_sans_prix_donne_none_pas_zero(self):
        self.assertIsNone(llm.estimate_cost_usd(helpers.pricing(), "modele-inconnu", {"input_tokens": 1, "output_tokens": 1}))


if __name__ == "__main__":
    unittest.main()
