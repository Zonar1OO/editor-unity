import { Capacitor } from "@capacitor/core";

export const nativeAndroid =
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
export const mobileQuery =
  "(max-width: 760px), (pointer: coarse) and (max-width: 1280px)";
export const isMobileLayout = () =>
  nativeAndroid || matchMedia(mobileQuery).matches;

/** One shared breakpoint for JS and CSS, including phones held in landscape. */
export function setupDeviceLayout() {
  const media = matchMedia(mobileQuery);
  const apply = () => {
    const mobile = isMobileLayout();
    const changed =
      document.documentElement.classList.contains("mobile-layout") !== mobile;
    document.documentElement.classList.toggle("mobile-layout", mobile);
    document.documentElement.classList.toggle("native-android", nativeAndroid);
    if (changed) window.dispatchEvent(new Event("device:layout"));
    updateViewport();
  };
  const updateViewport = () => {
    const height = window.visualViewport?.height || innerHeight;
    document.documentElement.style.setProperty("--app-height", `${height}px`);
    const keyboard =
      /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "") &&
      height < screen.height * 0.72;
    document.documentElement.classList.toggle("keyboard-open", keyboard);
  };
  media.addEventListener("change", apply);
  window.addEventListener("resize", updateViewport);
  window.visualViewport?.addEventListener("resize", updateViewport);
  document.addEventListener("focusin", updateViewport);
  document.addEventListener("focusout", () => setTimeout(updateViewport, 100));
  apply();
}
