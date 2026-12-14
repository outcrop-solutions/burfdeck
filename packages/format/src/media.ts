// Video and sound in a page (summary, section 11, "Transitions, builds, video and sound").
//
// A video is written as a picture is, `![Cells dividing](media/mitosis.mp4)`, and the file's
// extension is what says it is a video. A part of it is named as browsers already understand, at
// the end of the address: `media/mitosis.mp4#t=12,40` plays from 12 seconds to 40.
//
// The kinds listed are those Electron's Chromium plays, checked on 10 December 2026 with Electron
// 45: MP4 (H.264, HEVC or AV1) and WebM video; MP3, AAC, Ogg, Opus, WAV and FLAC sound. A kind it
// does not play is named, so the author converts the file at their desk rather than finding a
// blank box in front of the room.
//
// A video may also be on the web: a YouTube link, or the address of a video file. It plays only in
// a deck that says its videos may stream (`stream-videos = true` in deck.toml), because it needs
// the network in the room; everywhere else it is drawn as a placeholder, so fitting and exporting
// never reach the network (CLAUDE.md, rule 4).
//
// This runs in Node (the server) and in Chromium (the checks run in both), so it must not use Node.

/** Video files, by extension. */
export const VIDEO_EXTENSIONS = ["mp4", "m4v", "webm"] as const;

/** Sound files, by extension. */
export const AUDIO_EXTENSIONS = ["mp3", "m4a", "aac", "ogg", "oga", "opus", "wav", "flac", "weba"] as const;

/** Video and sound files Electron's Chromium does not play, with what they are, for the warning. */
export const UNPLAYABLE: Record<string, string> = {
  mov: "QuickTime video",
  avi: "AVI video",
  wmv: "Windows Media video",
  flv: "Flash video",
  ogv: "Ogg Theora video",
  mpg: "MPEG-1 or MPEG-2 video",
  mpeg: "MPEG-1 or MPEG-2 video",
  "3gp": "3GP video",
  wma: "Windows Media sound",
  aiff: "AIFF sound",
  aif: "AIFF sound",
};

/** A media file's address without its fragment (`#t=…`) or query: the file itself. */
export function mediaFile(url: string): string {
  return url.replace(/[#?].*$/, "");
}

/** The file's extension, lower case, or "" for none. */
function extensionOf(url: string): string {
  return /\.([A-Za-z0-9]+)$/.exec(mediaFile(url))?.[1]?.toLowerCase() ?? "";
}

/** Whether an address is on the web (`https://…`, `http://…`, or `//…`) rather than a file of the deck. */
export function onTheWeb(url: string): boolean {
  return /^(https?:)?\/\//i.test(url);
}

/** The YouTube hosts a link to a video may be on. */
const YOUTUBE_HOSTS = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtube-nocookie.com", "youtube-nocookie.com"];

/**
 * The video's id when `url` links to one on YouTube, in any of the forms YouTube gives out:
 * `youtube.com/watch?v=<id>`, `youtu.be/<id>`, `youtube.com/shorts/<id>`, `/embed/<id>` or `/live/<id>`.
 */
export function youtubeId(url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url.startsWith("//") ? `https:${url}` : url);
  } catch {
    return undefined;
  }
  if (!/^https?:$/.test(parsed.protocol) || !YOUTUBE_HOSTS.includes(parsed.hostname.toLowerCase())) return undefined;
  const id =
    parsed.hostname.toLowerCase() === "youtu.be"
      ? parsed.pathname.slice(1).split("/")[0]
      : parsed.pathname === "/watch"
        ? parsed.searchParams.get("v")
        : /^\/(?:shorts|embed|live)\/([^/]+)/.exec(parsed.pathname)?.[1];
  return id !== undefined && id !== null && /^[A-Za-z0-9_-]{6,}$/.test(id) ? id : undefined;
}

/** Whether an address written as a picture is a video, a sound clip, or neither (a picture). */
export function mediaKind(url: string): "video" | "audio" | undefined {
  if (youtubeId(url) !== undefined) return "video";
  const extension = extensionOf(url);
  if ((VIDEO_EXTENSIONS as readonly string[]).includes(extension)) return "video";
  if ((AUDIO_EXTENSIONS as readonly string[]).includes(extension)) return "audio";
  return undefined;
}

/** What an unplayable file is ("QuickTime video"), or undefined for one that plays or is a picture. */
export function unplayable(url: string): string | undefined {
  return UNPLAYABLE[extensionOf(url)];
}

/**
 * Where a clip starts and ends, in seconds, from its address's `#t=start,end` (either may be left
 * out, as in `#t=,40`); from the start to the end without one. A YouTube link may say it as
 * YouTube's own links do instead, `?t=1m30s` or `&start=90&end=120`; `#t=` wins when both are there.
 */
export function clipPart(url: string): { start: number; end?: number } {
  const match = /#t=(\d*(?:\.\d+)?)(?:,(\d*(?:\.\d+)?))?/.exec(url);
  if (match === null && youtubeId(url) !== undefined) {
    const query = new URL(url.startsWith("//") ? `https:${url}` : url).searchParams;
    const start = seconds(query.get("t") ?? query.get("start")) ?? 0;
    const end = seconds(query.get("end"));
    return { start, ...(end === undefined ? {} : { end }) };
  }
  const start = match?.[1] === undefined || match[1] === "" ? 0 : Number(match[1]);
  const end = match?.[2] === undefined || match[2] === "" ? undefined : Number(match[2]);
  return { start, ...(end === undefined ? {} : { end }) };
}

/** A time as YouTube writes it, `90`, `90s` or `1h2m3s`, in seconds. */
function seconds(written: string | null): number | undefined {
  if (written === null || written === "") return undefined;
  if (/^\d+(\.\d+)?$/.test(written)) return Number(written);
  const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(written);
  if (parts === null) return undefined;
  return Number(parts[1] ?? 0) * 3600 + Number(parts[2] ?? 0) * 60 + Number(parts[3] ?? 0);
}
