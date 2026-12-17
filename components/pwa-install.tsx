"use client";

import { useEffect, useState } from "react";
import { Icon } from "./icons";
import { Modal } from "./ui";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<() => void>();

function notifyPromptListeners() {
  for (const listener of promptListeners) listener();
}

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia?.("(display-mode: standalone)").matches) return true;
  return Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
}

function isIosSafari(): boolean {
  if (typeof window === "undefined") return false;
  const ua = window.navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua) || (ua.includes("Mac") && "ontouchend" in document);
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  return isIos && isSafari;
}

/**
 * Mounted once in RootLayout so `/sw.js` registers on every route and
 * `beforeinstallprompt` is captured even if the user lands on `/` or `/login`.
 */
export function PwaRegistrar() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
        /* ignore registration errors in unsupported/private modes */
      });
    }

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      deferredInstallPrompt = event as BeforeInstallPromptEvent;
      notifyPromptListeners();
    };

    const onInstalled = () => {
      deferredInstallPrompt = null;
      notifyPromptListeners();
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  return null;
}

export function InstallAppButton({
  compact = false,
  className,
}: {
  compact?: boolean;
  className?: string;
}) {
  const [canPrompt, setCanPrompt] = useState(false);
  const [iosGuide, setIosGuide] = useState(false);
  const [iosEligible, setIosEligible] = useState(false);
  const [standalone, setStandalone] = useState(true);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    const sync = () => {
      const installed = isStandaloneMode();
      setStandalone(installed);
      setCanPrompt(Boolean(deferredInstallPrompt));
      setIosEligible(!installed && isIosSafari());
    };
    sync();
    promptListeners.add(sync);
    return () => {
      promptListeners.delete(sync);
    };
  }, []);

  if (standalone || (!canPrompt && !iosEligible)) return null;

  async function handleInstall() {
    if (deferredInstallPrompt) {
      setInstalling(true);
      try {
        await deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice.outcome === "accepted") {
          deferredInstallPrompt = null;
          notifyPromptListeners();
        }
      } catch {
        /* ignore cancelled prompt */
      } finally {
        setInstalling(false);
      }
      return;
    }
    if (iosEligible) {
      setIosGuide(true);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={handleInstall}
        disabled={installing}
        className={
          className ??
          (compact
            ? "btn btn-secondary btn-sm"
            : "flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors hover:bg-[var(--surface-3)]")
        }
        style={
          className || compact
            ? undefined
            : { borderColor: "var(--border)", color: "var(--primary)", backgroundColor: "var(--primary-soft)" }
        }
      >
        <Icon name="download" size={compact ? 14 : 15} />
        {compact ? "Install" : "Install app"}
      </button>

      <Modal
        open={iosGuide}
        onClose={() => setIosGuide(false)}
        title="Install Fux your JEE"
        description="Add it to your Home Screen for full-screen mocks and quick launch."
        size="sm"
        footer={
          <button type="button" className="btn btn-primary w-full sm:w-auto" onClick={() => setIosGuide(false)}>
            Got it
          </button>
        }
      >
        <ol className="space-y-3 text-sm">
          <li className="flex items-start gap-2.5">
            <span
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold"
              style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}
            >
              1
            </span>
            <span>
              Tap the <strong>Share</strong> icon in Safari&apos;s toolbar at the bottom of your screen.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <span
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold"
              style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}
            >
              2
            </span>
            <span>
              Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
            </span>
          </li>
        </ol>
      </Modal>
    </>
  );
}
