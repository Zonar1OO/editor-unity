import { isMobileLayout } from "../platform/Device";
interface Layout {
  left: boolean;
  right: boolean;
  console: boolean;
  leftWidth: number;
  rightWidth: number;
  consoleHeight: number;
}
const KEY = "editor-unity.workspace.v2";
export class Workspace {
  private app = document.getElementById("app")!;
  private state: Layout;
  private mobile = isMobileLayout();
  private maximized: Layout | null = null;

  constructor() {
    this.state = this.readState();
    window.addEventListener("device:layout", () => {
      this.mobile = isMobileLayout();
      this.maximized = null;
      this.state = this.readState();
      this.apply();
    });
    document.getElementById("btnMobileScene")!.onclick = () =>
      this.closePanels();
    document
      .querySelectorAll<HTMLButtonElement>("[data-expand-sheet]")
      .forEach((button) => {
        button.onclick = () => {
          const panel = document.getElementById(button.dataset.expandSheet!)!;
          const expanded = panel.classList.toggle("sheet-expanded");
          button.textContent = expanded ? "Уменьшить ↓" : "Развернуть ↑";
        };
      });
    this.apply();
    document
      .querySelectorAll<HTMLButtonElement>("[data-panel]")
      .forEach((button) =>
        button.addEventListener("click", () => {
          button.closest("dialog")?.close();
          this.restore();
          const name = button.dataset.panel as "left" | "right" | "console";
          this.state[name] = !this.state[name];
          if (this.mobile && this.state[name])
            for (const other of ["left", "right", "console"] as const)
              if (other !== name) this.state[other] = false;
          this.apply();
        })
      );
    document.getElementById("btnResetLayout")!.onclick = () => {
      document
        .querySelectorAll(".sheet-expanded")
        .forEach((panel) => panel.classList.remove("sheet-expanded"));
      document.querySelectorAll("[data-expand-sheet]").forEach((button) => {
        button.textContent = "Развернуть ↑";
      });
      this.maximized = null;
      this.state = this.defaults();
      this.apply();
    };
    document.getElementById("btnMaximize")!.onclick = () =>
      this.toggleMaximize();
    for (const name of ["left", "right", "console"] as const) {
      const handle = document.querySelector<HTMLElement>(`.resize-${name}`)!;
      handle.addEventListener("pointerdown", (event) => {
        handle.setPointerCapture(event.pointerId);
        const startX = event.clientX,
          startY = event.clientY,
          initial = { ...this.state };
        const move = (e: PointerEvent) => {
          if (name === "left")
            this.state.leftWidth = Math.max(
              180,
              Math.min(
                innerWidth * 0.35,
                initial.leftWidth + e.clientX - startX
              )
            );
          if (name === "right")
            this.state.rightWidth = Math.max(
              220,
              Math.min(
                innerWidth * 0.4,
                initial.rightWidth - e.clientX + startX
              )
            );
          if (name === "console")
            this.state.consoleHeight = Math.max(
              75,
              Math.min(
                innerHeight * 0.55,
                initial.consoleHeight - e.clientY + startY
              )
            );
          this.apply();
        };
        const end = () => {
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("lostpointercapture", end);
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("lostpointercapture", end);
      });
      handle.addEventListener("keydown", (event) => {
        const delta = (
          {
            ArrowLeft: -15,
            ArrowRight: 15,
            ArrowUp: 15,
            ArrowDown: -15,
          } as Record<string, number>
        )[event.key];
        if (!delta) return;
        event.preventDefault();
        if (name === "left")
          this.state.leftWidth = Math.max(
            180,
            Math.min(innerWidth * 0.35, this.state.leftWidth + delta)
          );
        if (name === "right")
          this.state.rightWidth = Math.max(
            220,
            Math.min(innerWidth * 0.4, this.state.rightWidth - delta)
          );
        if (name === "console")
          this.state.consoleHeight = Math.max(
            75,
            Math.min(innerHeight * 0.55, this.state.consoleHeight + delta)
          );
        this.apply();
      });
    }
    document
      .querySelectorAll<HTMLDetailsElement>("details[id]")
      .forEach((details) => {
        try {
          const value = localStorage.getItem(KEY + "." + details.id);
          if (value !== null) details.open = value === "true";
        } catch {
          /* optional persistence */
        }
        details.addEventListener("toggle", () => {
          try {
            localStorage.setItem(KEY + "." + details.id, String(details.open));
          } catch {
            /* optional persistence */
          }
        });
      });
  }
  private get storageKey() {
    return KEY + (this.mobile ? ".touch" : "");
  }
  private readState(): Layout {
    const defaults = this.defaults();
    try {
      const saved = JSON.parse(localStorage.getItem(this.storageKey) || "null");
      if (saved && typeof saved === "object") {
        for (const name of ["left", "right", "console"] as const)
          if (typeof saved[name] === "boolean") defaults[name] = saved[name];
        for (const name of [
          "leftWidth",
          "rightWidth",
          "consoleHeight",
        ] as const)
          if (Number.isFinite(saved[name]))
            defaults[name] = Math.max(100, Math.min(500, saved[name]));
      }
    } catch {
      /* Storage is optional. */
    }
    if (this.mobile) {
      defaults.left = false;
      defaults.right = false;
      defaults.console = false;
    }
    return defaults;
  }
  closePanels(): boolean {
    const open = this.state.left || this.state.right || this.state.console;
    if (this.maximized) this.restore();
    this.state.left = this.state.right = this.state.console = false;
    this.apply();
    return open;
  }
  expand(name: "left" | "right" | "console") {
    if (this.mobile) {
      document.getElementById(name)!.classList.add("sheet-expanded");
      document.querySelector(`[data-expand-sheet="${name}"]`)!.textContent =
        "Уменьшить ↓";
    }
  }
  private defaults(): Layout {
    const mobile = this.mobile;
    return {
      left: !mobile,
      right: !mobile,
      console: !mobile,
      leftWidth: innerWidth < 1100 ? 215 : 248,
      rightWidth: innerWidth < 1100 ? 250 : 290,
      consoleHeight: mobile ? 110 : 150,
    };
  }
  show(name: "left" | "right" | "console") {
    this.restore();
    this.state[name] = true;
    if (this.mobile)
      for (const other of ["left", "right", "console"] as const)
        if (other !== name) this.state[other] = false;
    this.apply();
  }
  toggleMaximize() {
    if (this.maximized) {
      this.restore();
      return;
    }
    this.maximized = { ...this.state };
    this.state = { ...this.state, left: false, right: false, console: false };
    this.apply(false);
  }
  private restore() {
    if (!this.maximized) return;
    this.state = this.maximized;
    this.maximized = null;
    this.apply();
  }
  private apply(save = true) {
    document
      .getElementById("btnMobileScene")!
      .setAttribute(
        "aria-pressed",
        String(!this.state.left && !this.state.right && !this.state.console)
      );
    const root = document.documentElement;
    root.style.setProperty("--left", `${this.state.leftWidth}px`);
    root.style.setProperty("--right", `${this.state.rightWidth}px`);
    root.style.setProperty("--bottom", `${this.state.consoleHeight}px`);
    for (const name of ["left", "right", "console"] as const) {
      this.app.classList.toggle("hide-" + name, !this.state[name]);
      document
        .querySelectorAll<HTMLButtonElement>(`[data-panel="${name}"]`)
        .forEach((button) =>
          button.setAttribute("aria-pressed", String(this.state[name]))
        );
    }
    document.getElementById("btnMaximize")!.textContent = this.maximized
      ? "⤢ Вернуть панели"
      : "⤢ Развернуть";
    if (save && !this.maximized)
      try {
        localStorage.setItem(this.storageKey, JSON.stringify(this.state));
      } catch {
        /* storage may be disabled */
      }
  }
}
