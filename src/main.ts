import { Engine } from "./engine/Engine";
import { GameRuntime } from "./engine/GameRuntime";
import { Editor, SAMPLE_SCRIPT } from "./editor/Editor";

// Boot the engine, runtime and editor.
const canvas = document.getElementById("scene") as HTMLCanvasElement;
const engine = new Engine(canvas);
const runtime = new GameRuntime(engine);

// Pre-fill the code editor with a working sample so the user sees it immediately.
const codeEditor = document.getElementById("codeEditor") as HTMLTextAreaElement;
codeEditor.value = SAMPLE_SCRIPT;

const editor = new Editor(engine, runtime);

// Start rendering immediately so the viewport isn't blank.
engine.start();
editor.log("Editor Unity ready — add objects or run the sample script.", "ok");

// Expose for debugging in the browser console.
(window as any).engine = engine;
(window as any).game = runtime;
(window as any).editor = editor;
