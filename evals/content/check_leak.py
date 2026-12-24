"""Anti-fuite held-out : échoue si un cas held-out apparaît dans un prompt ou un skill référencé.

Usage : python3 evals/content/check_leak.py [--prompt prompts/baseline.md] [--extra chemin ...]
Sortie 0 = propre, 1 = fuite, 2 = erreur d'usage ou entrée non contrôlable.
Un fichier fourni explicitement (--prompt, --extra) introuvable ou illisible est une erreur (2) :
il n'a pas été contrôlé, l'absence de fuite ne serait pas démontrée. Seules les références
*.md citées dans le texte d'un prompt restent facultatives quand elles n'existent pas.
Lit les cas held-out uniquement pour les comparer au texte des prompts ; rien n'est transmis à un modèle.
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import sys
import unicodedata

import loader

MIN_WORDS = 8


class LeakInputError(OSError):
    """Entrée à contrôler introuvable, illisible ou invalide : le contrôle n'a pas eu lieu."""


def _read(path, explicit):
    if not os.path.isfile(path):
        what = "fichier fourni introuvable ou n'est pas un fichier" if explicit else "n'est pas un fichier"
        raise LeakInputError("%s : %s" % (what, path))
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except (OSError, UnicodeDecodeError) as e:
        raise LeakInputError("fichier illisible : %s (%s)" % (path, e))


def _words(text):
    t = unicodedata.normalize("NFD", text.lower().replace("’", "'"))
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return re.findall(r"[a-z0-9]+", t)


def _norm(text):
    return " ".join(_words(text))


def _strings(value):
    if isinstance(value, dict):
        for v in value.values():
            for s in _strings(v):
                yield s
    elif isinstance(value, (list, tuple)):
        for v in value:
            for s in _strings(v):
                yield s
    elif isinstance(value, str):
        yield value


def _windows(words, n):
    return {" ".join(words[i:i + n]) for i in range(0, max(len(words) - n + 1, 0))}


def find_leaks(heldout_cases, texts, min_words=MIN_WORDS):
    """texts : {nom: contenu}. Retourne une liste de dicts {file, case, kind, snippet}."""
    leaks = []
    for name, text in texts.items():
        norm = _norm(text)
        padded = " %s " % norm
        words = norm.split()
        win = _windows(words, min_words)
        low = text.lower()
        for case in heldout_cases:
            cid = case["id"]
            if cid.lower() in low:
                leaks.append({"file": name, "case": cid, "kind": "id", "snippet": cid})
            for kind in ("reference", "brief"):
                value = case.get(kind) or ""
                nv = _norm(value)
                if nv and (" %s " % nv) in padded:
                    leaks.append({"file": name, "case": cid, "kind": kind + " (texte entier)", "snippet": value[:80]})
                    continue
                shared = win & _windows(nv.split(), min_words)
                if shared:
                    leaks.append({"file": name, "case": cid, "kind": "%s (phrase >= %d mots)" % (kind, min_words), "snippet": sorted(shared)[0]})
            for s in _strings(case.get("data", {})):
                if len(_norm(s).split()) >= min_words and win & _windows(_norm(s).split(), min_words):
                    leaks.append({"file": name, "case": cid, "kind": "data (phrase >= %d mots)" % min_words, "snippet": s[:80]})
    return leaks


def referenced_files(text, base_dirs):
    """Chemins *.md cités dans un prompt (skills, annexes), s'ils existent."""
    found = []
    for m in re.finditer(r"[\w~./-]+\.md\b", text):
        ref = os.path.expanduser(m.group(0))
        for base in base_dirs:
            p = ref if os.path.isabs(ref) else os.path.join(base, ref)
            if os.path.isfile(p) and p not in found:
                found.append(os.path.abspath(p))
    return found


def collect_texts(prompt_path=None, extra_paths=(), prompts_dir=None):
    """Lit les prompts du dossier, le prompt et les --extra explicites, puis les *.md qu'ils citent.

    Un fichier explicite (prompt_path, extra_paths) absent ou illisible lève LeakInputError.
    Une référence citée dans un texte mais inexistante est ignorée : c'est de la prose, pas une entrée.
    Une référence existante mais illisible lève LeakInputError : elle ne peut pas être contrôlée.
    """
    prompts_dir = prompts_dir or os.path.join(loader.HERE, "prompts")
    paths = sorted(glob.glob(os.path.join(prompts_dir, "*.md")))
    if prompt_path:
        paths.append(os.path.abspath(prompt_path))
    paths += [os.path.abspath(p) for p in extra_paths]
    texts, queue = {}, list(dict.fromkeys(paths))
    depth = {p: 0 for p in queue}
    explicit = set(queue)
    while queue:
        p = queue.pop(0)
        if p in texts:
            continue
        texts[p] = _read(p, p in explicit)
        if depth[p] < 2:
            for r in referenced_files(texts[p], [os.path.dirname(p), loader.HERE, os.path.expanduser("~")]):
                depth.setdefault(r, depth[p] + 1)
                queue.append(r)
    return texts


def check(prompt_path=None, extra_paths=(), cases_dir=None, prompts_dir=None):
    heldout = loader.load_split("heldout", cases_dir)
    texts = collect_texts(prompt_path, extra_paths, prompts_dir)
    return find_leaks(heldout, texts), len(heldout), len(texts)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--prompt")
    ap.add_argument("--extra", nargs="*", default=[])
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)
    prompt = a.prompt
    if prompt and not os.path.isabs(prompt) and not os.path.exists(prompt):
        prompt = os.path.join(loader.HERE, prompt)  # comme run.py : relatif à evals/content (cf. README)
    try:
        leaks, n_cases, n_files = check(prompt, a.extra)
    except (OSError, ValueError, loader.CaseError) as e:
        print("ERREUR anti-fuite : contrôle impossible, entrée non vérifiée : %s" % e, file=sys.stderr)
        return 2
    if a.json:
        print(json.dumps(leaks, ensure_ascii=False, indent=2))
    if leaks:
        for l in leaks:
            print("FUITE held-out : %s dans %s [%s] « %s »" % (l["case"], l["file"], l["kind"], l["snippet"]), file=sys.stderr)
        return 1
    print("OK : aucune fuite (%d cas held-out comparés à %d fichier(s))" % (n_cases, n_files))
    return 0


if __name__ == "__main__":
    sys.exit(main())
