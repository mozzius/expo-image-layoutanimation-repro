# expo-image + LayoutAnimation repro (iOS)

On iOS (New Architecture), an `expo-image` `<Image>` that mounts inside a
`LayoutAnimation` stays blank until the layout animation finishes. The image
restarts its network load on every animation frame, so the download can't
finish until the frames stop.

Android doesn't have this problem.

## Versions

- expo 58.1.1, expo-image 58.0.19, expo-modules-core 58.2.1
- react-native 0.88.1 (New Architecture, the default), react 19.3.0
- iOS 27.2 simulator (iPhone 18 Pro Max), Xcode 27.2

## Steps

```sh
npm install
npx expo run:ios
```

1. Leave "Use LayoutAnimation" on and tap "Reveal images". This calls
   `LayoutAnimation.configureNext()` with a 3 s `easeInEaseOut` opacity
   animation, then mounts three `<Image>`s. Each one loads a 1200×1200 picsum
   image with a cache-busting seed and `cachePolicy="none"`.
2. Watch the counters under the button. They show how many times each image
   fired `onLoadStart`, `onLoad` and `onError`, and when `onLoad` arrived.
3. Tap "Hide images", turn "Use LayoutAnimation" off, and reveal again to
   compare.

Each reveal also logs one summary line to the Metro console:

```
[repro] layoutAnimation=true animationMs=3000  :: onLoadStart=5264 onLoad=1 onError=0 loadAt=3296ms | ...
```

Setting `AUTO_RUN = true` in `App.tsx` makes the app do the reveals by itself
(with LayoutAnimation, without, with, without) and log the results.

## Expected

The animation doesn't matter. Each image fires `onLoadStart` once, and it shows
as soon as its download finishes, while the opacity animation is still running.

## Actual

With LayoutAnimation, each image fires `onLoadStart` **thousands of times**
during the 3 s animation. `onLoad` only arrives after the animation ends, so the
images fade in as empty grey boxes and pop in at about 3.3 s.

## Results

Measured with `AUTO_RUN`. "Load time" is from the reveal to `onLoad`; a
download alone takes about 0.1–0.6 s.

| Build | LayoutAnimation | `onLoadStart` per image | Load time |
| --- | --- | --- | --- |
| stock expo-image 58.0.19 | on (3000 ms) | **4411 – 5276** | **3.17 – 3.72 s** (after the animation ends) |
| stock expo-image 58.0.19 | off | 1 | 0.09 – 1.57 s |
| with the fix below | on (3000 ms) | **1** | **0.19 – 0.49 s** (during the animation) |
| with the fix below | off | 1 | 0.17 – 0.39 s |

Notes:

- The counts are identical across the three images in a reveal. They work out
  to about 1,300–1,650 reloads per second per image, which is more than one per
  display frame. I haven't tracked down why there are several per frame. Each
  `reload()` fires `onLoadStart` exactly once, so this is the real number of
  reloads.
- Sometimes an animated reveal never loaded at all. With stock expo-image built
  from source (the same build mode as the fix), the second animated reveal timed
  out in all 3 auto runs: no `onLoad` and no `onError`, even 5 s after the
  animation ended. In 2 of those runs, the next reveal without LayoutAnimation
  also hung after its single `onLoadStart`. That didn't happen in the 4 animated
  reveals with the prebuilt stock binary, or in any run with the fix. My guess is
  that the thousands of cancelled requests back up SDWebImage's downloader, but
  I haven't verified that. These runs are left out of the table above.

## Root cause

1. Fabric's `LayoutAnimationKeyFrameManager` gives every inserted view an
   opacity keyframe. On each animation frame, it sends an Update mutation with
   freshly interpolated props for that view.
2. expo-modules-core's `ExpoFabricViewObjC.mm` `finalizeUpdates` diffs the Expo
   props, finds nothing changed, and still calls `viewDidUpdateProps`
   unconditionally.
3. expo-image's `ImageModule.swift` has
   `OnViewDidUpdateProps { view in view.reload() }`. `ImageView.reload()` calls
   `cancelPendingOperation()`, fires `onLoadStart`, and starts a new SDWebImage
   load. So the download restarts on every update and can only finish after the
   updates stop.

Android's `OnViewDidUpdateProps` calls `rerenderIfNeeded()`, which skips the
reload when no load-affecting prop changed.

## Trying the fix

`expo-image-reload-if-needed.patch` makes iOS do what Android does:

- `ImageView` gets `var needsReload = true` and `reloadIfNeeded()`.
- Every `Prop` setter sets `view.needsReload = true`.
- `reload()` clears the flag once it gets past the `lockResource` check.
- `OnViewDidUpdateProps` calls `view.reloadIfNeeded()` instead of
  `view.reload()`.

This is the same change as https://github.com/expo/expo/pull/54925, ported to
expo-image 58.0.19.

In SDK 58 the generated `Podfile` turns on precompiled Expo modules by default
(`EXPO_USE_PRECOMPILED_MODULES`), and this app uses the prebuilt React Native
core, so expo-image is linked as a precompiled XCFramework. Editing its Swift
sources has no effect until you build it from source:

```sh
patch -p1 -d node_modules/expo-image < expo-image-reload-if-needed.patch
# then add this to package.json:
#   "expo": {"autolinking": {"ios": {"buildFromSource": ["expo-image"]}}}
(cd ios && pod install)
npx expo run:ios
```

Precompiled modules need the prebuilt React Native core. Apps that build React
Native from source (`ios.buildReactNativeFromSource` in `expo-build-properties`)
already build every Expo module from source, so they only need the patch.
