"""Simulation de ressemblance entre voisins : 1 000 maisons fictives, 100 quartiers inégaux.
Tout est hypothèse (traits, règle de confusion, penchant des choix). Lancer : python3 simulation-voisinage.py"""
import random, statistics

N, QUARTIERS, ESSAIS = 1000, 100, 40
CARACTERES, COULEURS, FONDS, STRUCTURES = 8, 12, 2, 10


def poids(k, penchant):  # 0 = tirage égal ; 1 = loi en 1/rang (quelques choix raflent tout)
    return [1 / (i + 1) ** penchant for i in range(k)]


def confusables(a, b):
    """Même caractère, teinte voisine et même fond ; ou trois traits sur quatre identiques."""
    voisine = min((a[1] - b[1]) % COULEURS, (b[1] - a[1]) % COULEURS) <= 1
    return (a[0] == b[0] and voisine and a[2] == b[2]) or sum(x == y for x, y in zip(a, b)) >= 3


def monde(graine, penchant, controle):
    rng = random.Random(graine)
    tailles = [rng.lognormvariate(0, 0.8) for _ in range(QUARTIERS)]
    quartiers = [[] for _ in range(QUARTIERS)]
    sans_solution = 0
    for _ in range(N):
        q = quartiers[rng.choices(range(QUARTIERS), tailles)[0]]
        # Les faits d'une maison n'autorisent qu'une partie des choix.
        car, coul = rng.sample(range(CARACTERES), 4), rng.sample(range(COULEURS), 6)
        for _essai in range(ESSAIS if controle else 1):
            c = (rng.choices(car, [poids(CARACTERES, penchant)[i] for i in car])[0],
                 rng.choices(coul, [poids(COULEURS, penchant)[i] for i in coul])[0],
                 rng.choices(range(FONDS), [1 + penchant * 3, 1])[0],
                 rng.choices(range(STRUCTURES), poids(STRUCTURES, penchant))[0])
            if not controle or not any(confusables(c, v) for v in q):
                break
        else:
            sans_solution += 1
        q.append(c)
    genees = sum(any(confusables(a, b) for j, b in enumerate(q) if i != j)
                 for q in quartiers for i, a in enumerate(q))
    return 100 * genees / N, 100 * sans_solution / N, max(map(len, quartiers))


print('cas | maisons ayant un voisin confusable | sans solution | plus gros quartier')
for nom, penchant, controle in [('choix libres et penchés', 1, False), ('tirage égal', 0, False),
                                ('penchés + contrôle du voisinage', 1, True),
                                ('tirage égal + contrôle du voisinage', 0, True)]:
    r = [monde(g, penchant, controle) for g in range(20)]
    a, b, c = (statistics.mean(x[i] for x in r) for i in range(3))
    print(f'{nom} | {a:.1f} % | {b:.1f} % | {c:.0f}')
