# القرآن الكريم — iPhone web app

Static PWA: open it in Safari → Share → **Add to Home Screen**. It must be served over HTTPS
(GitHub Pages, Netlify, Cloudflare Pages…) for offline support; any static host works.

- **Hafs** is drawn exactly like the 1441 Madani print with the KFGQPC QCF V2 per-page fonts
  (loaded from verses.quran.foundation as pages open, then cached offline).
- **Mushaf pages**: 604 pages × 15 lines, KFGQPC Uthmanic fonts and text for 8 riwayat
  (Hafs, Shu'bah, Warsh, Qalun, al-Duri, al-Susi, al-Bazzi, Qunbul), each with its own
  orthography, pause and rub' marks.
- **Landscape**: type fills the width and the page scrolls vertically.
- **On a computer** (a mouse, a window at least 900 px wide; `?desk` in the address asks for it
  anyway): the mushaf lies open, two facing pages as tall as the window (or one: `1` / `2`), the
  type made larger or smaller (`+` `−` `0`, Ctrl + wheel); a bar along the top with the search
  (`/`), a rail of the panels, the panel chosen and the tafsir standing beside the pages, a line
  under them to run through the mushaf by. The wheel and the arrow keys turn the pages, `↓` `↑`
  choose an aya, a click or the right button opens its card beside it, two clicks a word's;
  `?` lists every key. All of it is `desk.js` and `desk.css`, under `body.desk`.
- **Search**: surah names (Arabic/English, fuzzy), aya text (fuzzy, diacritics-insensitive),
  `2:255`, `البقرة ٢٥٥`, `baqara 255`, page numbers. Best match first; Enter jumps to it.
- **Tafsir As-Sa'di** per aya (data/tafsir/<surah>.json, from spa5k/tafsir_api), downloadable for offline.
  Others an aya at a time from the same source, chosen from the sheet's subtitle; with Ibn Juzayy's al-Tashil,
  his introduction as a folded note over it (data/juzay-intro.json, tools/juzay_intro.py).
- **Adhkar** (الأذكار): every chapter of Hisn al-Muslim (Sa'id al-Qahtani), text from the official
  hisnmuslim.com edition with each dhikr's source; morning, evening, after-prayer, sleep and waking
  adhkar are split one per card with their counts. Tap to count, swipe to move on, hold to finish one.
  Quranic passages use the KFGQPC Uthmani text; the rest is set in Amiri (SIL OFL).
  `data/adhkar.json` is built by `tools/adhkar.py` (see its docstring).
- **Sync** (optional, Settings → «المزامنة»): signed in with a Google account or an email and a
  password, the khatmas and their bookmarks, the recitation's record, the adhkar counted, the prayer
  settings and the theme follow the reader from device to device. `sync.js`, no SDK: Firebase's
  REST endpoints (project `quran-app-sync`: Auth, and Firestore at `users/<uid>/…`, readable and
  writable by that user alone). Nothing is sent before signing in.
- **الحفظ** (hifz.js): a lesson of a few ayas (changed at will) learned in four steps: listen on repeat,
  repeat after the reciter in silent pauses as long as each aya, link the ayas cumulatively, then recite with
  the words hidden (التسميع). «حفظتُ» marks it memorized (the same record التسميع keeps) and moves on;
  today's revision: the last week's ayas (السبقي) and a share of the older ones (المنزل, all of it every N days).
- **About a surah** (its name band → «عن السورة»): overview and names, topics (each a tap to its ayas),
  aims, virtue and the Prophet's practice with it.
  From الموسوعة القرآنية ([quranpedia.net](https://quranpedia.net), dump of 2026-11-07, free for use in apps),
  built by `tools/surahinfo.py` into `data/surah-info.json` and `data/asbab.json`.
- **سبب النزول** (causes of revelation): a tab of its own in every aya's sheet, beside the tafsir and the
  similar ayas (on a computer `A`), its count of narrations on it; an aya with none says so. From صحيح أسباب
  النزول (إبراهيم محمد العلي, via [asbab-al-nuzul-dataset](https://github.com/mostafaahmed97/asbab-al-nuzul-dataset),
  MIT; `tools/asbab.py` → `data/asbab-sahih.json`) and الموسوعة القرآنية (`data/asbab.json`): 327 ayas.
- **الحديث** (hadith.js, loaded only when its panel is opened): Sahih al-Bukhari, Sahih Muslim and
  Sunan Abi Dawud, by their standard numbers (Muslim also by Fuad Abd al-Baqi's) and kutub, and by
  subject across the three. A hadith: its matn, its grade (the two Sahihs as sahih and «متفق عليه» when
  both have it from the same companion; Abu Dawud as al-Albani and Shu'ayb al-Arna'ut graded it), its
  chain as narrators to tap, each with Ibn Hajar's grade, generation, dates, the critics' words, teachers
  and students; the Quran it quotes, a tap to the aya; where else it is narrated. Search by words (forms
  of a word too), a narrator's name, or a number («مسلم ٢٥٦٤») in a worker (hadith-worker.js).
  Data: data/hadith/, built by tools/hadith.py from «الجامع» Hadith Knowledge Graph
  (huggingface.co/datasets/emadjumaah/hadith-kg, CC-BY-4.0) and fawazahmed0/hadith-api (Unlicense).
- **Offline**: Settings → «تحميل الكل» saves the mushaf, tafsir, adhkar and (optionally) the recitation.
- **Audio**: every riwaya is recited by a reciter of that riwaya, played continuously with
  page follow and the aya highlighted:

  | Riwaya | Reciter | Source |
  |---|---|---|
  | Hafs | Yasser Al-Dosari (default) and 30 more (`HAFS_VOICES` in app.js) | everyayah.com, one file per aya; 19 of them (`HAFS_CONT`) from mp3quran.net, one continuous recording per surah, so the ayat run on as recited (Maher Al-Muaiqly's 1424-25 murattal timed by `tools/align.py` against his timed recording of 1440) |
  | Shu'bah | Ali Al-Hudhaifi | mp3quran.net, read 305 |
  | Warsh | Omar Al-Qazabri; also Al-Husary (120), Al-Uyun Al-Koushi (16), Yassin Al-Jazairi (14) | mp3quran.net, read 80 |
  | Qalun | Mahmoud Khalil Al-Husary; also Ali Al-Hudhaifi (75), Al-Dokali Muhammad Al-Alim (208) | mp3quran.net, read 270 |
  | al-Duri | Mahmoud Khalil Al-Husary | mp3quran.net, read 269 |
  | al-Susi | Abdul Rashid Sufi | mp3quran.net, read 65 |
  | al-Bazzi | Okasha Kameny | mp3quran.net, read 296 |
  | Qunbul | Ahmad Deban | mp3quran.net (no published timing: aligned by `tools/align.py`) |

  The reciter is chosen in Settings → القارئ (with a sample of each), or by tapping the
  reciter's name in the player. Further reciters of a riwaya are `data/audio/<riwaya>.<key>.json`
  (`EXTRA` in `tools/recitations.py`). mp3quran.net has one file per surah. `data/audio/<riwaya>.json` gives, in the riwaya's own
  count, when each aya starts (mp3quran.net's `ayat_timing`). The files are constant bitrate,
  so the app reads each aya with an HTTP range and joins the frames. Settings → the recitation
  card saves the current riwaya's recitation for offline use (1.3–3.3 GB a riwaya).

## Data

`data/*.json` is generated by `tools/build.py` from
[quran-data-kfgqpc](https://github.com/thetruetruth/quran-data-kfgqpc) (text, fonts, per-aya
page/line) plus quran.com v4 (`verses/by_page`, used for surah metadata and rub' al-hizb numbers).
KFGQPC gives only the first and last line of each aya, so word-level line breaks are solved
with a DP that balances line widths measured with HarfBuzz in each riwaya's font.

Run it with `uharfbuzz` installed; it expects the cloned repo in `dl/`, the quran.com pages in
`qcom/<page>.json` and `chapters.json` next to the script, and writes to the given directory:

    python3 tools/build.py data

`data/audio/` (when each aya starts in the recitations) is built by `tools/recitations.py`: it
reads mp3quran.net's `ayat_timing` for each reciter, checks every surah against the riwaya's
count of ayat in `data/<riwaya>.json` and the files' sizes. Qunbul's timing is first worked out
by `tools/align.py` (curl, ffmpeg, numpy, numba, librosa) from Ahmad Deban's recording and
Okasha Kameny's timed al-Bazzi:

    python3 tools/align.py data/audio/bazzi.json data/audio/qumbul.json
    python3 tools/recitations.py data

`data/words/` (the word card: a long press on a word, Hafs) is generated by `tools/words.py` from the
[Quranpedia.net](https://quranpedia.net/dumps) dumps, version 2026-10-31: `meanings.json.gz`
(word meanings from four books of غريب القرآن: السراج في بيان غريب القرآن, كلمات القرآن,
تذكرة الأريب, التبيان في تفسير غريب القرآن) and `morphology.json.gz` (roots, lemmas and grammar from
the [Quranic Arabic Corpus](https://corpus.quran.com), GNU GPL). Republished here with credit to
Quranpedia.net and the dump's version, as its license asks.

    python3 tools/words.py data/hafs.json meanings.json.gz morphology.json.gz data/words

## Tests

    node --test tests/                 # plans (plan.js), the data agreeing with itself, التسميع's matching
    node tools/check-sources.mjs       # the recordings, fonts and models loaded from other sites

Both run on GitHub Actions: the tests on every push (`tests.yml`), the sources every day (`sources.yml`;
a recording replaced by another, or gone, fails the run).

## License

The app's own code is under the GNU Affero General Public License v3.0 (`LICENSE`), as the speech
model التسميع runs on, [Muaalem](https://huggingface.co/sysofwan/hifzguide-muaalem-mini), is. The
rest keeps its own terms: the KFGQPC fonts and text (King Fahd Complex), Amiri (SIL OFL), Quranpedia's
data (free for use in apps, credited), the Quranic Arabic Corpus (GNU GPL), the tafsir
(spa5k/tafsir_api) and the recitations, which are streamed from everyayah.com and mp3quran.net and
not redistributed here.
