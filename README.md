# Konwerter śpiewników OpenSong → VisioBible

Strona do przenoszenia śpiewników z **OpenSong** do **VisioBible** (moduły pieśni `.vbm`).
Wczytujesz folder `Songs` z OpenSonga, przeglądasz ostrzeżenia, poprawiasz i akceptujesz układy pieśni,
a na końcu pobierasz gotowe pliki `.vbm` do folderu `Modules` programu VisioBible.

- **Strona:** GitHub Pages (folder `site/`)
- **Serwer:** Cloudflare Worker (folder `worker/`): logowanie hasłem, automatyczny zapis pracy (KV), AI przez Gemini z kluczem tylko po stronie serwera
- Bez logowania strona też działa: konwertuje i pobiera pliki, ale nie zapisuje pracy i nie używa AI.

## Co robi konwerter

- Każdy podfolder `Songs/<nazwa>` staje się osobnym śpiewnikiem.
- Rozpoznaje części: `[V1]`, `[1]`, `[C]`, `[c]`, `[R]`, `[B]`, `[P]`, `[T]`, `[V1/2]`, a nawet błędne `[CCCV1]`. Linie typu `[:tekst:]` zostają tekstem.
- Układa części w kolejności z pola `presentation`, a literówki w kolejności mapuje na nieużyte części tego samego typu.
  Gdy kolejności brak, układa: zwrotka, refren, zwrotka, refren…
- Wycina akordy (wiersze od kropki), komentarze i etykiety „Ref.:”. `|` to nowy wers, `||` to nowy slajd.
- Przenosi numer z tytułu („Boże Ojcze 209”, „223. Bez zasług…”) do pola „numer w wydaniu”, ale „Psalm 23” zostawia w spokoju.
- **Inteligentny podział wersów:** dzieli długą jednolinijkową część po interpunkcji przed wielką literą,
  a tekst łamany w środku zdań skleja i dzieli od nowa.
- Każda wątpliwa decyzja to ostrzeżenie do akceptacji. Pieśni da się filtrować po typie ostrzeżenia i akceptować hurtem.

Format `.vbm` jest opisany w `site/js/vbm.js`. Odczyt i ponowny zapis plików z programu daje identyczne bajty.

## Uruchomienie (jednorazowo)

### 1. Cloudflare
1. Panel Cloudflare → **My Profile → API Tokens → Create Token** → szablon **„Edit Cloudflare Workers”**.
   Szablon obejmuje Workers i KV.
2. Skopiuj **Account ID** z prawej kolumny strony głównej panelu („Workers & Pages”).

### 2. Sekrety w GitHubie
Repozytorium → **Settings → Secrets and variables → Actions → New repository secret**:

| Sekret | Co to |
|---|---|
| `CLOUDFLARE_API_TOKEN` | token z kroku 1 |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID |
| `APP_USER` | nazwa użytkownika do logowania na stronie |
| `APP_PASSWORD` | hasło do logowania na stronie |
| `GEMINI_API_KEY` | klucz Gemini (opcjonalny, bez niego AI jest wyłączone) |

### 3. Wdrożenie serwera
**Actions → „Serwer (Cloudflare Worker)” → Run workflow**. Workflow sam utworzy przestrzeń KV, wdroży Workera
i wgra sekrety. Adres serwera (`https://visiobible-konwerter.<konto>.workers.dev`) pojawi się w podsumowaniu uruchomienia.

### 4. Strona
1. **Settings → Pages → Source: GitHub Actions**.
2. **Settings → Secrets and variables → Actions → Variables → New variable**: `VB_API_URL` = adres serwera z kroku 3.
3. **Actions → „Strona (GitHub Pages)” → Run workflow**.

Strona będzie pod adresem `https://andrish97.github.io/visiobible-konwerter/`.

Każdy push do `main` wdraża automatycznie to, co się zmieniło. Zmiana hasła albo klucza: popraw sekret w GitHubie
i uruchom ponownie workflow serwera.

## Ustawienia serwera (`worker/wrangler.toml`)

- `ALLOWED_ORIGINS`: adresy strony, które mogą korzystać z API (localhost jest zawsze dozwolony)
- `GEMINI_MODEL`: model Gemini (domyślnie `gemini-3.5-flash-lite`)
- `AI_DAILY_LIMIT`: dzienny limit wywołań AI (domyślnie 500)

Po 10 nieudanych próbach logowania z jednego adresu serwer blokuje logowanie na godzinę.

## Praca lokalna

```bash
npm install
npm test                      # testy konwersji i zapisu .vbm
npm run dev                   # strona na http://localhost:8080
echo 'APP_PASSWORD=test' > worker/.dev.vars
npm run worker:dev            # serwer na http://localhost:8787
```
