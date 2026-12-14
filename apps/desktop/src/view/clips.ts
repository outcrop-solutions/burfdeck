// Videos while presenting (summary, section 11, "Transitions, builds, video and sound").
//
// The engine draws a video as a still of its first frame, at the size the page was fitted with
// (packages/engine/src/stills.ts); a video on the web, as a placeholder of a widescreen video's
// shape. The slide keeps showing that still. V plays the video full screen in place of the slide,
// as D shows a demo's terminal, and Ctrl ] goes back to the slide.
//
// Full screen was chosen over playing the video inside the slide's box, which was built first:
// a clip in a box a third of the screen is small for a lecture hall, and YouTube's player could not
// live in the drawing at all, because the slide is drawn again on every key press and a frame moved
// in the page loads again from its start. Shown full screen, the player sits in a part of the
// window that is never redrawn while it plays.
//
// A video on the web plays only in a deck that allows streaming (`stream-videos = true`), and only
// while the computer is online: otherwise V leaves it out.
import { clipPart, onTheWeb, youtubeId } from "@burfdeck/format";

/**
 * The addresses of a drawn screen's videos that will play, in the order the page is written. A
 * video on the web counts only when `stream` (the deck allows it, and the computer is online).
 */
export function videosOf(canvas: HTMLElement, stream: boolean): string[] {
  const lineOf = (still: HTMLImageElement): number => Number(still.closest<HTMLElement>("[data-source-line]")?.dataset.sourceLine ?? "0");
  return [...canvas.querySelectorAll<HTMLImageElement>("img[data-video]")]
    .filter((still) => stream || !onTheWeb(still.dataset.video ?? ""))
    .sort((a, b) => lineOf(a) - lineOf(b))
    .map((still) => still.dataset.video ?? "");
}

/** Whether the deck's videos on the web can play now: the deck allows it, and there is a network. */
export const streaming = (allowed: boolean | undefined): boolean => allowed === true && navigator.onLine;

/** Seconds as m:ss. */
export const clipTime = (seconds: number): string => {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

/** One clip's player, whichever kind. */
interface Player {
  readonly element: HTMLElement;
  /** Plays, from the clip's start again if it had played to its end. */
  play(): void;
  pause(): void;
  /** Where it is, from the clip's start, and how long the clip is, in seconds; and whether paused. */
  now(): { at: number; length: number; paused: boolean };
  /** Stops it for good and lets its file or stream go. */
  stop(): void;
}

/** A video file, in the deck's folder or on the web, played by a <video>. */
class FilePlayer implements Player {
  readonly element: HTMLVideoElement;
  private readonly start: number;
  private readonly end: number | undefined;

  constructor(url: string, muted: boolean) {
    ({ start: this.start, end: this.end } = clipPart(url));
    const video = document.createElement("video");
    video.muted = muted;
    video.preload = "auto";
    video.playsInline = true;
    video.disablePictureInPicture = true;
    // The address keeps its `#t=start,end`, which the browser plays as just that part. The end is
    // also kept here, should a file's timing let it run on past it.
    const end = this.end;
    if (end !== undefined) video.addEventListener("timeupdate", () => video.currentTime >= end && video.pause());
    video.src = url;
    this.element = video;
  }

  play(): void {
    const video = this.element;
    if (video.ended || (this.end !== undefined && video.currentTime >= this.end - 0.05)) video.currentTime = this.start;
    void video.play().catch(() => undefined);
  }

  pause(): void {
    this.element.pause();
  }

  now(): { at: number; length: number; paused: boolean } {
    const video = this.element;
    return { at: video.currentTime - this.start, length: (this.end ?? video.duration) - this.start, paused: video.paused };
  }

  stop(): void {
    this.element.pause();
    this.element.removeAttribute("src");
    this.element.load();
  }
}

/**
 * A YouTube video, in YouTube's own player, steered by the messages its player understands (its
 * "IFrame API", spoken directly, so the app loads no script from the web). The player is
 * youtube-nocookie.com's, which sets no tracking cookies until the video plays. It needs to be told
 * where it is embedded, which a page loaded from a file cannot say; the app's main process adds that
 * to its request (main.ts, `streamingVideo`).
 */
class YouTubePlayer implements Player {
  readonly element: HTMLIFrameElement;
  private readonly start: number;
  private readonly end: number | undefined;
  private ready = false;
  /** Whether the clip should be playing: done as soon as the player is ready, and again if it reloads. */
  private wanted: "play" | "pause" = "pause";
  /** YouTube's state: -1 not started, 0 ended, 1 playing, 2 paused, 3 loading, 5 cued. */
  private state = -1;
  private time = 0;
  private duration = Number.NaN;
  private readonly listen = (event: MessageEvent): void => this.heard(event);

  constructor(id: string, url: string, muted: boolean) {
    ({ start: this.start, end: this.end } = clipPart(url));
    const frame = document.createElement("iframe");
    const settings = new URLSearchParams({
      enablejsapi: "1",
      // Nothing of YouTube's to click or to show over the picture: no controls, no related videos
      // at the end from other channels, no notes over the picture, no keys of its own.
      controls: "0",
      rel: "0",
      iv_load_policy: "3",
      disablekb: "1",
      fs: "0",
      playsinline: "1",
      start: String(Math.floor(this.start)),
      ...(this.end === undefined ? {} : { end: String(Math.ceil(this.end)) }),
      ...(muted ? { mute: "1" } : {}),
    });
    frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?${settings.toString()}`;
    frame.allow = "autoplay; encrypted-media";
    frame.title = "YouTube video";
    // The keyboard stays with presenting: a click or a focus inside YouTube's player would take
    // K and Ctrl ] away from it.
    frame.tabIndex = -1;
    frame.style.pointerEvents = "none";
    // A load is a new player, which must say it is ready again before it hears anything.
    frame.addEventListener("load", () => {
      this.ready = false;
      this.post({ event: "listening", id: 1, channel: "widget" });
    });
    addEventListener("message", this.listen);
    this.element = frame;
  }

  play(): void {
    this.wanted = "play";
    if (!this.ready) return;
    if (this.state === 0) this.command("seekTo", [this.start, true]);
    this.command("playVideo");
  }

  pause(): void {
    this.wanted = "pause";
    if (this.ready) this.command("pauseVideo");
  }

  now(): { at: number; length: number; paused: boolean } {
    return { at: this.time - this.start, length: (this.end ?? this.duration) - this.start, paused: this.state !== 1 };
  }

  stop(): void {
    removeEventListener("message", this.listen);
    this.element.src = "about:blank";
  }

  private command(func: string, args: unknown[] = []): void {
    this.post({ event: "command", func, args });
  }

  private post(message: object): void {
    this.element.contentWindow?.postMessage(JSON.stringify(message), "https://www.youtube-nocookie.com");
  }

  /** The player's news: ready, its state, where it is. */
  private heard(event: MessageEvent): void {
    if (event.source !== this.element.contentWindow || typeof event.data !== "string") return;
    let message: { event?: string; info?: { playerState?: number; currentTime?: number; duration?: number } | null };
    try {
      message = JSON.parse(event.data) as typeof message;
    } catch {
      return;
    }
    if (message.event === "onReady") {
      this.ready = true;
      // Ready again after a reload: back to where it was, then playing or not as wanted.
      if (this.time > this.start + 1) this.command("seekTo", [this.time, true]);
      if (this.wanted === "play") this.play();
      else this.pause();
    }
    const info = message.info ?? undefined;
    if (info?.playerState !== undefined) this.state = info.playerState;
    if (info?.currentTime !== undefined) this.time = info.currentTime;
    if (info?.duration !== undefined) this.duration = info.duration;
  }
}

/** The video on show in place of the slide, in one presenting window. */
export class VideoStage {
  /** Where the video is shown: put in place of the slide while a video is on show. */
  readonly root: HTMLElement;
  private player: Player | undefined;
  private url: string | undefined;

  /**
   * `muted`: the presenter view plays the video without sound, in step with the room's, so the
   * presenter sees what the room sees and the sound comes from one place.
   */
  constructor(private readonly muted: boolean) {
    this.root = document.createElement("div");
    this.root.className = "video-stage";
  }

  /**
   * Shows the video at `url`, playing unless `paused`. The same video shown again carries on where
   * it is; another one starts afresh. Call it with `root` already in the window.
   */
  show(url: string, paused: boolean): void {
    if (url !== this.url) {
      this.stop();
      const id = youtubeId(url);
      this.player = id === undefined ? new FilePlayer(url, this.muted) : new YouTubePlayer(id, url, this.muted);
      this.url = url;
      this.root.replaceChildren(this.player.element);
    }
    if (paused) this.player?.pause();
    else this.player?.play();
  }

  /** The video on show, for the presenter view's time. */
  current(): { at: number; length: number; paused: boolean } | undefined {
    return this.player?.now();
  }

  /** Stops the video and lets it go: back to the slide. */
  stop(): void {
    this.player?.stop();
    this.player = undefined;
    this.url = undefined;
    this.root.replaceChildren();
  }
}
