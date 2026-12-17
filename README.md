# Yardage

Find a golf course, pick your tees, see where your handicap strokes fall, keep score, and look at each hole's map. Built on the [GolfKit](https://golfkit.dev) API.

- **Search** by name or place, or find courses near you.
- **Scorecard** for any tee set: yards, par, stroke index, Course Rating and Slope.
- **Handicap**: enter a Handicap Index to get your course handicap, the strokes you receive on each hole, and net and Stableford totals as you enter scores.
- **Hole maps**: fairway, green, bunkers, water and tee boxes drawn playing up the page.

- **Arccos stats** (`/stats`): import your Arccos rounds to see scoring, greens, fairways, putts, an estimate of strokes gained by part of the game, and club distances. Rounds are matched to their course, so your shots are drawn on the hole maps and any round can be put on the scorecard.

- **Track a round** (`/play/<course>`): mark where you hit each shot from, by tapping the hole map or using your location, pick the club, and add putts. Start it from "Track a round" on a course page.
- **What happened**: note a reason on any shot, tracked or imported (chunk, top, slice, tree, wrong club, or your own words). The stats page shows how often each one happens, with which club, and what it costs in strokes.
- **Swing** (`/swing`): film or choose a video of one swing and get GolfKit's swing score, findings, coaching and key frames.

## Swing analysis

The video is sent through this app's server to GolfKit. Grassy keeps swing videos and results and may use them to improve its models, so the page asks for consent first; a swing can be deleted from the page, which deletes it at GolfKit too. Each analysis costs about 5 cents of GolfKit credit, including videos that can't be analyzed. `app/api/swing/route.ts` limits uploads to five per ten minutes per client and 150 MB per video; hosts with small request-body limits (Vercel's is about 4.5 MB) will need a different upload path.

## Importing from Arccos

Arccos has no export button or public API, so the stats page reads the files written by the open-source [arccos-export](https://github.com/skhavari/arccos-export) tool, which you run on your own computer with your Arccos sign-in. Choose its `data` folder on the stats page. The files are parsed in the browser and kept in IndexedDB; they are never uploaded, and this app never sees your Arccos password. The exporter relies on an unofficial Arccos interface and may break if Arccos changes it.

Strokes gained is worked out here from shot positions against a published PGA Tour baseline. The export has no per-shot lie, so lies are inferred and the figures are an estimate, not Arccos's own.

## Run it

```sh
cp .env.example .env.local   # then add your GolfKit key
npm install
npm run dev
```

Open http://localhost:3000.

## How it works

- `app/api/golf/[tool]/route.ts` is the only place the API key is used. The browser calls this route, which forwards an allowlist of cheap read-only GolfKit tools and has a small per-client rate limit.
- `lib/golfkit.ts` is the browser client. Responses are cached in `sessionStorage` for up to 24 hours, which is what GolfKit's terms allow; course data is never stored longer.
- `lib/whs.ts` does the World Handicap System arithmetic locally, so changing your index costs no API calls.
- Scores, your tee choice and your index are saved in `localStorage` and never leave the browser.
- `lib/arccos.ts` holds the round model for both tracked and imported rounds: it parses Arccos export files, stores rounds in IndexedDB and computes the stats. Tracked rounds store your shot positions and distances, not course data. `lib/match.ts` links an Arccos course to its GolfKit course by location and name.

Rough API cost: about 2 cents to open a course, and under a cent per hole map.

## Deploying

Any Node host that runs Next.js works. Set `GOLFKIT_API_KEY` as a server-side environment variable. The rate limiter is in-memory, so put a shared limiter in front if you run more than one instance.
