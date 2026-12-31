# Dead Country Club for iPhone

A native app for the part of Dead Country Club a web page can't do well: filming a shot at the camera's fastest frame rate (240 frames a second on recent iPhones) and measuring it on the phone.

- **Film**: the back camera at its fastest frame rate with a short shutter, up to a minute per clip.
- **Ball**: tap the ball at rest, then track it for ball speed, launch angle, and an estimate of carry and peak height.
- **Shot tracer**: film from behind instead, tap the ball and where you aimed, and the flight is drawn over the video with a yards counter, plus estimated carry, ball speed, launch and start direction.
- **Lines**: drag lines over the frames and step through the video; each line shows its angle from level.
- **Swing**: the main faults and what to work on, from the same clip, using Apple's Vision framework for body positions.

Everything runs on the phone. Nothing is uploaded and there is no account or server. Courses, scorecards and rounds are in the web app only.

## Run it on your phone

You need a Mac with Xcode 16 or later and an Apple ID.

```sh
brew install xcodegen
cd ios
xcodegen generate
open Yardage.xcodeproj
```

In Xcode, select the Yardage target, open Signing & Capabilities, and choose your team. Plug in the iPhone, pick it as the destination, and press Run. Run uses the optimised (Release) build, because tracking is many times slower without it. With a free Apple ID the app needs reinstalling every seven days.

## How it's put together

- `YardageCore/` is a Swift package with the logic: finding and following the ball (`BallTrack.swift`, `FollowBall.swift`), the flight model (`Flight.swift`), the shot tracer (`Tracer.swift`), the swing rules (`Swing.swift`), and reading frames and body positions from a video (`VideoFrames.swift`, `PoseReader.swift`). It mirrors the web app's `lib/` files of the same names.
- `App/` is the SwiftUI app: the camera (`Camera.swift`) and the shot screen (`Shot.swift`, `ShotScreen.swift`).
- `project.yml` describes the Xcode project; `xcodegen` turns it into `Yardage.xcodeproj`, which is not checked in.

## What has been checked

`.github/workflows/ios.yml` runs on a Mac whenever `ios/` changes. It runs the package's tests (`swift test`) and builds the app for the simulator.

The tests cover the flight model and swing rules, tracking a generated 240 frames-a-second clip with a known answer (it reads 132 to 136 mph against a true 138.7, and 12.8° against 13°), the same clip stored on its side as a phone held upright records it, reading a real down-the-line swing with Vision, a wedge reading the same distance wherever in a frame it was struck, and the shot tracer: fitting a flight to made-up sightings, and tracing a generated clip filmed from behind with a known flight.

Not checked, because it needs a real iPhone: the camera, the frame rate and shutter it actually gets, the screens, and how any of it does on real footage of a real shot.
