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
- **Ball tracker** (`/tracker`, or from any shot in a round): film a shot in slo-mo from the side and get its ball speed, launch angle and an estimate of its carry. During a tracked round the numbers are kept with that shot, next to how far it actually went.

## Ball tracker

Works from one clip filmed side on, with the phone propped still three to five steps away and the first few yards of flight in the picture. You mark the ball while it's at rest; its size (or a length you mark, such as a club on the ground) sets the scale. The clip is then played to find the strike and stepped frame by frame to follow the ball. Everything runs in the browser and the video is never uploaded.

- **Film here** records inside the page at the fastest frame rate the camera gives the browser, and says what that rate is. A web page can't switch the phone's camera into its Slo-mo mode, and browsers commonly offer 60 frames a second or fewer, which gives a rougher reading from only a few frames of flight. A clip filmed with the phone's own camera in Slo-mo and then chosen here is more accurate.
- **Draw lines**: drag on the picture to draw lines that stay put as you step through the video frame by frame, each labelled with its angle from level. Useful for checking the club, spine or head against a reference.
- **What this shot says**: ball speed against the tour average for the club, launch angle against the usual window with the likely cause when it's outside, what a typical launch would be worth in carry, and, in a tracked round, the estimate against how far the ball actually went. These are rules of thumb in `lib/flight.ts`, not a swing analysis.
- **Analyze the swing too**: once a shot is tracked, the same clip can be sent for GolfKit's swing analysis (see below; same consent and cost). It needs the whole body and club in the picture, filmed from the side you face. A long or slowed clip is first cut in the browser to the few seconds around the strike and brought back to life speed. The swing also appears under Your swings on the Swing page.
- **Measured**: ball speed and launch angle, from the ball's straight run over the first few yards.
- **Estimated**: carry and peak height, from a flight model in `lib/flight.ts` that assumes backspin from the club (still air, level ground). A camera can't see spin, curve or direction, so there is no shot shape.
- **Scale**: setting it from the ball's size is only as good as the fit of the circle; a ball that is 20 pixels across read one pixel out moves the speed by 5%. Marking a known length is steadier.
- **Frame rate**: choose how the clip was filmed. A slo-mo clip that the phone has exported already slowed down (a 30 frames-a-second file) is read as 240 or 120 frames a second of real time. The strike has to be in the slowed part of the clip.
- At 30 frames a second the ball is in too few frames to follow.

`lib/balltrack.ts` holds the image work and `components/BallTracker.tsx` the video stepping. `npm test` checks both libraries. It has been tested on generated clips with a known speed and angle, in Chromium; it has not yet been tested on real footage or on an iPhone.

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
