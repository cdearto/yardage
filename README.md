# Dead Country Club

Find a golf course, pick your tees, see where your handicap strokes fall, keep score, and look at each hole's map. Built on the [GolfKit](https://golfkit.dev) API.

- **Search** by name or place, or find courses near you.
- **Scorecard** for any tee set: yards, par, stroke index, Course Rating and Slope.
- **Handicap**: enter a Handicap Index to get your course handicap, the strokes you receive on each hole, and net and Stableford totals as you enter scores.
- **Hole maps**: fairway, green, bunkers, water and tee boxes drawn playing up the page.

- **Arccos stats** (`/stats`): import your Arccos rounds to see scoring, greens, fairways, putts, an estimate of strokes gained by part of the game, and club distances. Rounds are matched to their course, so your shots are drawn on the hole maps and any round can be put on the scorecard.

- **Track a round** (`/play/<course>`): mark where you hit each shot from, by tapping the hole map or using your location, pick the club, and add putts. Start it from "Track a round" on a course page.
- **What happened**: note a reason on any shot, tracked or imported (chunk, top, slice, tree, wrong club, or your own words). The stats page shows how often each one happens, with which club, and what it costs in strokes.
- **Swing and ball** (`/swing`): film or choose one clip of one shot. From a side-on slo-mo clip you get the ball's speed, launch angle and estimated carry; from the same clip, or one from down the line, you get the swing's main faults, what to work on and key frames. All worked out on your device. During a tracked round the ball numbers can be kept with the shot.

- **Games** (`/games`): play for a few dollars. Pick the players, the games and the wagers, keep everyone's score hole by hole, see who is up across every game, and keep a running ledger with a short list of payments to settle up.

An iPhone app that films at 240 frames a second and does the ball tracking and swing analysis natively is in [`ios/`](ios/README.md).

## Ball tracker

The ball tracker and the swing analysis share one page and one video: load a clip, then track the ball, read the swing, or both. When the ball has been tracked, the swing analysis uses that strike as impact.

### Shot tracer session, hands-free

"Start a session" on the Swing page is set up the way a launch monitor is, and needs no tapping per shot.

- **Set up once**: phone upright, two or three big steps behind the ball, pointing at the target. Tilt it until the yellow line sits on the horizon, and set the ball down inside the box. Those two guides stand in for the taps: the line gives level, the centre of the picture gives the aim.
- **Then just hit**: the ball is found where it sits (`lib/findball.ts`), filming starts by itself, the strike is noticed when the ball leaves, and the flight is fitted and played back with the tracer and a yards counter. Put down another ball and it's ready again.
- **Finding the moment of impact**: a phone camera only knows when the ball was struck to within a frame, and from behind that is enough to throw the ball's speed out by half. The fit therefore finds the moment of impact along with speed, launch and direction, and only considers speeds the chosen club can produce. On simulated shots with clutter, a slightly wrong lens and a slightly tilted horizon line, carry came out within about 7% for a wedge, 9% for a 7 iron and 13% for a driver (with one driver 31% short). Before this, the same shots read anywhere from 25% short to 60% long.
- **Read live**: once the ball leaves, every frame from the camera is compared with the picture just before the strike, and the flight is fitted to what moved. The result is up about two and a half seconds after impact, without re-reading a recording.
- **History**: every shot is listed with its club and numbers, and "Watch" replays its clip with the tracer over it. From there the clip can be saved, or its swing analyzed. The numbers and the most recent 40 clips are kept on this phone (`lib/shotstore.ts`).
- **Shots that couldn't be traced** are kept too, marked "Filmed, not traced", so there's a clip to look at when it goes wrong.
- **If the club covers the ball at address**, the session waits; the ball shows again in the backswing and the strike is caught from there.
- In a browser test with a simulated camera replaying one known shot (150 mph, 12°, 234 yd carry), three shots in a row read 151 mph, 12° and 236 yd with no input after setting the club. It has not been tried on a real course.

### Shot tracer from one clip, by hand

Choose "Behind (down the line)" and the tracker draws the ball's flight over the video with a yardage counter, the way broadcast tracers do.

- **Filming**: phone held still a few steps behind the ball, with the ball and the sky above the target in the picture. Ordinary video is fine.
- **Two taps**: the ball at rest, then a point on the ground far away where you aimed (the flag, the far end of the fairway). The ball's size gives how far the phone is from it; the far point gives level and the aim line.
- **How the line is made**: from behind, the ball is soon a pixel wide and then gone, so it can't be followed to the ground. The tracker finds it in the frames where it shows, then finds the one flight (speed, launch, start direction) whose path through this camera passes through those sightings (`lib/tracer.ts`). That flight is drawn on to where it would land.
- **How far to trust it**: on made-up test clips with a known flight the carry came out 6% short with no club chosen and 7% long with the right club chosen. Real clips will be rougher: it assumes the phone's main 1x camera, still air and level ground, and it has not been tried on a real course yet. It shows no curve, since side spin isn't measured.

Works from one clip filmed side on, with the phone propped still three to five steps away and the first few yards of flight in the picture. You mark the ball while it's at rest, and its size sets the scale. The clip is then played to find the strike and stepped frame by frame to follow the ball. Everything runs in the browser and the video is never uploaded.

- **Film here** records inside the page at the fastest frame rate the camera gives the browser, and says what that rate is. A web page can't switch the phone's camera into its Slo-mo mode, and browsers commonly offer 60 frames a second or fewer, which gives a rougher reading from only a few frames of flight. A clip filmed with the phone's own camera in Slo-mo and then chosen here is more accurate. While filming, the camera takes over the whole screen, with its controls laid over the picture: side or behind, the club, the frame rate, a framing tip and the record button.
- **Draw lines**: drag on the picture to draw lines that stay put as you step through the video frame by frame, each labelled with its angle from level. Useful for checking the club, spine or head against a reference.
- **What this shot says**: ball speed against the tour average for the club, launch angle against the usual window with the likely cause when it's outside, what a typical launch would be worth in carry, and, in a tracked round, the estimate against how far the ball actually went. These are rules of thumb in `lib/flight.ts`, not a swing analysis.
- **Measured**: ball speed and launch angle, from the ball's straight run over the first few yards.
- **Estimated**: carry and peak height, from a flight model in `lib/flight.ts` that assumes backspin from the club (still air, level ground). A camera can't see spin, curve or direction, so there is no shot shape.
- **Scale**: it comes from the ball's size, so it's only as good as the fit of the circle; a ball that is 20 pixels across read one pixel out moves the speed by 5%.
- **Frame rate**: choose how the clip was filmed. A slo-mo clip that the phone has exported already slowed down (a 30 frames-a-second file) is read as 240 or 120 frames a second of real time. The strike has to be in the slowed part of the clip.
- At 30 frames a second the ball is in too few frames to follow.

`lib/balltrack.ts` holds the image work, `lib/followball.ts` the video stepping, `components/FilmHere.tsx` the in-page camera and `components/BallTracker.tsx` the screen. `npm test` checks the libraries. It has been tested on generated clips with a known speed and angle, in Chromium; it has not yet been tested on real footage or on an iPhone.

## Games

Games, courses and your stats are one thing, not three:

- **Start a game from a course** ("Play a money game here" on a course page, or "Add a money game to this round" on the hole map). The game takes the course's name and its real pars from the scorecard.
- **Score it on the hole map.** While you track a round, each hole shows the game under your shots: your own score comes from the shots and putts you've tracked, the others' go in with a tap, and the Hog and Bingo Bango Bongo choices are asked there. What you're up or down sits in the header.
- **Finishing the round settles the games** onto the ledger, and the round's row in My stats shows what you won or lost on it, with a running total.
- A game set up on the Games page can pick a course you've tracked before, to get the same link.

Eight games, any mix on one round, each with its own wager: Skins, Match play, Nassau, Vegas, Stableford, Stroke play, Hog and Bingo Bango Bongo. `lib/games.ts` holds the rules and works every game out from the scores; `npm test` checks each one and that the money always sums to zero.

- **On the first tee**: when a round has Hog or a two-against-two game, the Hog order (drag to reorder) and the teams are set before the first score and stay fixed.
- **Hog**: a different player is the Hog on each hole, in that order. The Hog either plays it Hog, one against three, or picks a partner. Hog and winning is 3 points; losing gives the other three 1 each; with a partner it is 1 point each to the winning pair.
- **Sitting out**: a player can play the round without being in the money games.
- **Ledger**: finished rounds add up per player, with a short list of payments that squares everyone. The app keeps the tally; it never moves money.
- Scores are gross: handicap strokes aren't applied yet. Nassau has no presses. Match play, Nassau, Vegas and Hog need four players.

Rounds and the ledger are kept in this browser, so for now one phone holds the round and enters every score. Posting a round to a group, grabbing an open spot, text messages, and each player entering their own score all need accounts and a server, which Dead Country Club doesn't have yet.

## Swing analysis

Runs in the browser; the video is not uploaded and there is no per-swing cost. Google's MediaPipe pose model finds the golfer's joints in about 150 frames of the clip, and `lib/swing.ts` does the rest with geometry: it finds the takeaway, top, impact and finish from the height of the hands, measures tempo, head movement, posture, hip movement and the lead arm (which of these depends on the camera angle), and turns anything outside the usual range into a finding with something to try.

- The thresholds are rules of thumb, not a trained golf model, and one camera gives a flat picture: movement towards or away from the camera can't be seen.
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

## How it looks

Dark glass laid over the course at dusk, whatever the phone's own light or dark setting. Behind every screen is a soft, out-of-focus aerial of fairway, green, sand and water; the header, panels and controls are frosted panes on top of it. One type family, Archivo, is used throughout: its normal width for reading and its condensed widths for headings, labels and numbers. Yellow marks whatever is picked out. All of it is in `app/globals.css`. Browsers without backdrop blur get more opaque panes. The font is fetched when the app is built and served by the app itself.

## How it works

- `app/api/golf/[tool]/route.ts` is the only place the API key is used. The browser calls this route, which forwards an allowlist of cheap read-only GolfKit tools and has a small per-client rate limit.
- `lib/golfkit.ts` is the browser client. Responses are cached in `sessionStorage` for up to 24 hours, which is what GolfKit's terms allow; course data is never stored longer.
- `lib/whs.ts` does the World Handicap System arithmetic locally, so changing your index costs no API calls.
- Scores, your tee choice and your index are saved in `localStorage` and never leave the browser.
- `lib/arccos.ts` holds the round model for both tracked and imported rounds: it parses Arccos export files, stores rounds in IndexedDB and computes the stats. Tracked rounds store your shot positions and distances, not course data. `lib/match.ts` links an Arccos course to its GolfKit course by location and name.

Rough API cost: about 2 cents to open a course, and under a cent per hole map.

## Trying it on a phone

The ball tracker, swing analysis and games need no server, so `.github/workflows/test-site.yml` builds just those pages as plain files and puts them on GitHub Pages at `https://<owner>.github.io/yardage/`. Turn Pages on for the repository with "GitHub Actions" as the source; it then updates on each push. Course search and scorecards are not in that copy, because they need the server and its GolfKit key.

## Deploying

Any Node host that runs Next.js works. Set `GOLFKIT_API_KEY` as a server-side environment variable. The rate limiter is in-memory, so put a shared limiter in front if you run more than one instance.
