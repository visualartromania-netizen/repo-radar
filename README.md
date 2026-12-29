# repo-radar

Urmărește zilnic o listă de repo-uri AI de pe GitHub: stele, versiuni, licență, arhivare și alerte de securitate. Caută și repo-uri noi. Nu șterge nimic din listă.

Rulează în GitHub Actions la 07:12, ora României. Sâmbăta rulează și [last30days](https://github.com/mvanhorn/last30days-skill), la o versiune fixată. Nu are nevoie de chei API și nu are dependențe npm.

## Date

| Fișier | Conține |
|---|---|
| `data/latest.json` | starea curentă, evenimentele din ultimele 14 zile, candidații |
| `data/watchlist.json` | lista urmărită; se adaugă, nu se șterge |
| `data/events.jsonl` | jurnalul complet |
| `data/last30.json` | discuțiile găsite sâmbăta de last30days, pe surse |
| `data/history/` | stelele din fiecare zi |
| `data/manual.txt` | adăugări manuale, câte un `owner/repo` pe linie |

## Când intră un repo nou

Trebuie să aibă semnale din cel puțin două grupe:

- stele: minimum 50 pe zi de la lansare sau prezență în GitHub Trending;
- discuții: minimum 30 de puncte pe Hacker News sau linkuri găsite de last30days în afara GitHub;
- adoptare: minimum 5 contributori, 50 de fork-uri și un release.

Intră cel mult 3 pe zi. Cele cu un singur semnal rămân candidați.

## Risc

- Ridicat: vulnerabilitate gravă recentă, vulnerabilitate gravă în ultima versiune publicată sau alt repo la aceeași adresă.
- Mediu: alte alerte din ultimele 90 de zile, licență sau proprietar schimbat, comenzi periculoase apărute în `SKILL.md`, hook-uri sau scripturi de instalare.
- Nicio alertă găsită: verificările au mers și nu au găsit nimic. Nu înseamnă că repo-ul e sigur.
- Neverificat: cel puțin o verificare nu a mers.

## Hype (0-100)

50 de puncte vin din creșterea relativă pe 7 zile, 20 din accelerare, 20 din discuții și 10 din activitatea recentă a codului. Apare după 7 zile de istoric.
