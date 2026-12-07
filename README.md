# Editor Unity — lightweight 3D game engine + editor

A **lightweight, browser-based 3D game engine and editor** — a Unity-like
toolchain that runs **without installing Unity**, built for weak PCs and also
working as a native **Android** app. Games are written in **plain JavaScript**.

## Features

- 🎨 **3D models** — import **glTF/GLB, OBJ, FBX** (any free asset), by URL or
  local file. Normalized to size, centered, shadow-ready.
- 🗺️ **Mаaps / scenes** — 3D viewport with orbit camera, add primitives,
  lights, click-to-select, live properties panel.
- 🏔️ **Procedural terrain** — heightmap terrain generated from layered fractal
  noise with vertex-color shading.
- 🎞️ **Animations** — skeletal/model clip playback + hand-rolled tweens.
- ⚡ **Physics** — gravity, ground/terrain collision, jumping, impulses.
- 💾 **Scene save/load** — serialize the whole scene to JSON and restore it.
- 📜 **Code-first** — write the game in plain JS via a simple API, no inspector.
- 📱 **Android / mobile** — responsive UI, touch controls, and APK packaging
  via Capacitor.

## Quick start

```bash
npm install
npm run dev      # open the printed URL (live editor in the browser)
```

## Building for Android

The engine is a web app; Capacitor wraps it into a native Android app:

```bash
npm run build            # build the web app to dist/
npx cap add android      # add the Android platform (needs Android SDK)
npx cap sync             # copy dist/ into the Android project
npx cap open android     # open in Android Studio, then Run

# or build the debug APK directly (needs Android SDK + Gradle):
npm run cap:android
# output: android/app/build/outputs/apk/debug/app-debug.apk
```

> The Android SDK / Android Studio must be installed on your machine to build
> the APK. The web app itself runs on any Android browser with no build step.

## Writing a game (code)

The code editor runs JS against the `engine` API:

```js
// terrain + a dynamic character
engine.addTerrain({ size: 50, height: 8, seed: 7 });

const player = engine.addCube([0, 2, 0]);
engine.makeDynamic(player, 0.6);

// jump on tap (mobile button) / input
engine.jump(player, 9);

// move with impulses each frame
engine.onUpdate((dt) => {
  if (engine.isOnGround(player)) engine.jump(player, 9);
});

// animations & tweens
engine.animate(player, { position: [0, 3, 0] }, 1000);

// load a free model + play its animation
engine.loadModel("hero.glb").then((h) => engine.playAnimation(h, "run"));
```

### API reference

| Category | Methods |
|----------|---------|
| Scene | `addCube`, `addSphere`, `addPlane`, `addLight`, `addTerrain`, `remove` |
| Models | `loadModel(urlOrFile)` |
| Transform | `setPosition`, `setScale`, `setRotation`, `rotate`, `animate` |
| Animation | `playAnimation`, `stopAnimation` |
| Physics | `makeDynamic`, `makeStatic`, `jump`, `applyImpulse`, `isOnGround` |
| Scene IO | `saveScene`, `loadScene`, `loadSceneFile` |
| Loop | `onUpdate(fn)`, `log`, `isRunning` |

## Architecture

```
src/
  engine/
    Engine.ts          render loop, renderer, camera, physics step
    Scene.ts           scene graph, lighting, selection
    Loaders.ts         glTF/OBJ/FBX import, primitives, terrain rebuild
    Terrain.ts         procedural heightmap terrain + height sampling
    Physics.ts         gravity + ground/terrain collision
    SceneSerializer.ts save/load scenes as JSON
    GameRuntime.ts     the scripting API exposed to user code
  editor/
    Editor.ts          panels, viewport, selection, console, touch controls
  main.ts              boot
```

## Tech

**TypeScript + Three.js + Vite**, running in the browser (WebGL). Android via
**Capacitor**. No Unity, no heavy installs — runs on weak hardware.
