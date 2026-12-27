# Yardage

Find a golf course, pick your tees, see where your handicap strokes fall, keep score, and look at each hole's map. Built on the [GolfKit](https://golfkit.dev) API.

- **Search** by name or place, or find courses near you.
- **Scorecard** for any tee set: yards, par, stroke index, Course Rating and Slope.
- **Handicap**: enter a Handicap Index to get your course handicap, the strokes you receive on each hole, and net and Stableford totals as you enter scores.
- **Hole maps**: fairway, green, bunkers, water and tee boxes drawn playing up the page.

- **Arccos stats** (`/stats`): import your Arccos rounds to see scoring, greens, fairways, putts, an estimate of strokes gained by part of the game, and club distances. Rounds are matched to their course, so your shots are drawn on the hole maps and any round can be put on the scorecard.

- **Track a round** (`/play/<course>`): mark where you hit each shot from, by tapping the hole map or using your location, pick the club, and add putts. Start it from "Track a round" on a course page.
- **What happened**: note a reason on any shot, tracked or imported (chunk, top, slice, tree, wrong club, or your own words). The stats page shows how often each one happens, with which club, and what it costs in strokes.
- **Swing** (`/swing`): film or choose a video of one swing and get a swing score, findings, what to work on and key frames, worked out on your device.

## Ball tracker

Works from one clip filmed side on, with the phone propped still three to five steps away and the first few yards of flight in the picture. You mark the ball while it's at rest; its size (or a length you mark, such as a club on the ground) sets the scale. The clip is then played to find the strike and stepped frame by frame to follow the ball. Everything runs in the browser and the video is never uploaded.

- **Film here** records inside the page at the fastest frame rate the camera gives the browser, and says what that rate is. A web page can't switch the phone's camera into its Slo-mo mode, and browsers commonly offer 60 frames a second or fewer, which gives a rougher reading from only a few frames of flight. A clip filmed with the phone's own camera in Slo-mo and then chosen here is more accurate.
- **Draw lines**: drag on the picture to draw lines that stay put as you step through the video frame by frame, each labelled with its angle from level. Useful for checking the club, spine or head against a reference.
- **What this shot says**: ball speed against the tour average for the club, launch angle against the usual window with the likely cause when it's outside, what a typical launch would be worth in carry, and, in a tracked round, the estimate against how far the ball actually went. These are rules of thumb in `lib/flight.ts`, not a swing analysis.
- **Analyze the swing too**: once a shot is tracked, the same clip can be read for swing analysis (see below), using the strike the tracker found as impact. It needs the whole body in the picture, filmed from the side you face.
- **Measured**: ball speed and launch angle, from the ball's straight run over the first few yards.
- **Estimated**: carry and peak height, from a flight model in `lib/flight.ts` that assumes backspin from the club (still air, level ground). A camera can't see spin, curve or direction, so there is no shot shape.
- **Scale**: setting it from the ball's size is only as good as the fit of the circle; a ball that is 20 pixels across read one pixel out moves the speed by 5%. Marking a known length is steadier.
- **Frame rate**: choose how the clip was filmed. A slo-mo clip that the phone has exported already slowed down (a 30 frames-a-second file) is read as 240 or 120 frames a second of real time. The strike has to be in the slowed part of the clip.
- At 30 frames a second the ball is in too few frames to follow.

`lib/balltrack.ts` holds the image work and `components/BallTracker.tsx` the video stepping. `npm test` checks both libraries. It has been tested on generated clips with a known speed and angle, in Chromium; it has not yet been tested on real footage or on an iPhone.

## Swing analysis

Runs in the browser; the video is not uploaded and there is no per-swing cost. Google's MediaPipe pose model finds the golfer's joints in about 150 frames of the clip, and `lib/swing.ts` does the rest with geometry: it finds the takeaway, top, impact and finish from the height of the hands, measures tempo, head movement, posture, hip movement, lead arm and an approximate shoulder turn (which of these depends on the camera angle), and turns anything outside the usual range into a finding with something to try. The score is this app's own scale, starting high and coming down for each finding.

- The thresholds are rules of thumb, not a trained golf model, and one camera gives a flat picture: turns are rough, and movement towards or away from the camera can't be seen.
- Tested on one real down-the-line swing and on generated stick figures for both angles; face-on has not been tried on real footage. Reading a swing took over a minute in a headless desktop browser without a graphics card; phones should be quicker but that hasn't been measured.
- The model (`public/models/pose_landmarker_full.task`, Apache 2.0) is in the repository, and `npm install` copies the MediaPipe runtime into `public/mediapipe`, so nothing is fetched from elsewhere at run time. `@mediapipe/tasks-vision` is pinned to 0.10.14 on purpose: the 1.5.0 release posts a usage log to a Google address when it runs.
- Swings analysed earlier by GolfKit are still listed on the page so they can be opened or deleted there; new ones are not sent.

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
