import { setupDeviceLayout, isMobileLayout } from "./platform/Device";
import "./editor/style.css";
import "./editor/mobile.css";
import { Engine } from "./engine/Engine";
import { GameRuntime } from "./engine/GameRuntime";
import { Editor, SAMPLE_SCRIPT } from "./editor/Editor";

setupDeviceLayout();

// Boot the engine, runtime and editor.
const canvas = document.getElementById("scene") as HTMLCanvasElement;
const engine = new Engine(canvas);
const runtime = new GameRuntime(engine);

// Pre-fill the code editor with a working sample so the user sees it immediately.
const codeEditor = document.getElementById("codeEditor") as HTMLTextAreaElement;
codeEditor.value = SAMPLE_SCRIPT;

// A small editable starter scene makes the visual workflow discoverable.
const cube = runtime.addCube([0, 0.75, 0]);
engine.getObjectById(cube.id)!.root.scale.setScalar(1.5);
runtime.addSphere([2.3, 0.6, -1.2]);
engine.selectObject(cube.id);
const editor = new Editor(engine, runtime);

// Start rendering immediately so the viewport isn't blank.
engine.startRendering();
editor.log(
  isMobileLayout()
    ? "Мастерская готова. Объекты и свойства — снизу. Импорт — «Файлы», справка — «Ещё»."
    : "Мастерская готова. Создайте объект или перетащите карту в сцену. Справка — кнопка «?».",
  "ok"
);

// Expose for debugging in the browser console.
(window as any).engine = engine;
(window as any).game = runtime;
(window as any).editor = editor;
