// A video in a page is drawn as a picture of its first frame (summary, section 11, "Transitions,
// builds, video and sound").
//
// Everything that measures, splits, exports and shows a page beside the editor already knows how
// to draw a picture: its size comes from the picture once it is decoded. Drawing a video as a
// still of its first frame (or of where its clip starts, `#t=12`) gives that picture the video's
// own size, so the page is fitted around it as around any picture, and a PDF export shows the frame
// the room sees first. The slide keeps the still even while presenting: V plays the video full
// screen in place of the slide (apps/desktop/src/view/clips.ts).
//
// The obvious alternative, drawing a <video> element everywhere, fails twice: a video's size is
// known only once its file has loaded, which every place that waits for pictures would have to
// learn separately, and a <video> prints as a blank box in a PDF.
import { clipPart, mediaFile, mediaKind, onTheWeb } from "@burfdeck/format";

/** Each video's still, by its address: made once, then used by every page and screen that shows it. */
const stills = new Map<string, Promise<string>>();
/** The stills already made, so a page drawn again shows its still at once, without waiting. */
const made = new Map<string, string>();

/** How long a video may take to give its first frame before a stand-in is drawn instead. */
const STILL_TIMEOUT = 10_000;

/**
 * Marks a drawn `<img>` whose address is a video: it is drawn as the video's still, at once when the
 * still is already made, and as soon as it is otherwise. Whatever measures the page waits for it
 * with `picturesDecoded`; the window beside the editor just shows it when it comes. `url` is the
 * video's full address, its `#t=` part included. Pictures are left alone (false).
 */
export function markVideo(picture: HTMLImageElement, url: string): boolean {
  if (mediaKind(url) !== "video") return false;
  picture.dataset.video = url;
  const still = made.get(onTheWeb(url) ? "web video" : url);
  if (still !== undefined) {
    picture.src = still;
    return true;
  }
  picture.removeAttribute("src");
  void stillOf(picture.ownerDocument, url).then((address) => {
    if (!picture.hasAttribute("src")) picture.src = address;
  });
  return true;
}

/**
 * Waits until every picture in `root` is decoded, a video's still included, since a picture's
 * height is unknown until then. Everything that measures or captures a drawn page waits on this.
 */
export async function picturesDecoded(root: ParentNode): Promise<void> {
  const pictures = [...root.querySelectorAll("img")];
  await Promise.all(
    pictures.map(async (picture) => {
      const video = picture.dataset.video;
      if (video !== undefined && !picture.hasAttribute("src")) picture.src = await stillOf(picture.ownerDocument, video);
      await picture.decode().catch(() => undefined);
      // A figure's picture is drawn at its fitted size once its shape is known (boxes.ts). Its load
      // event normally gives the shape, but nothing promises that event comes before this point, so
      // the shape is taken here too: whatever captures the page after waiting here sees it fitted.
      if (picture.dataset.fitted !== undefined) takeShape(picture);
    }),
  );
}

/**
 * Writes a figure's picture's shape, its width over its height, on it for the rules that size it
 * (draw.ts), once it has loaded. Does nothing for a picture with no size of its own.
 */
export function takeShape(picture: HTMLImageElement): void {
  if (picture.naturalWidth <= 0 || picture.naturalHeight <= 0) return;
  picture.style.setProperty("--burfdeck-shape", String(picture.naturalWidth / picture.naturalHeight));
  picture.dataset.shape = "";
}

/**
 * The still of the video at `url`, as an address a picture can show. A video on the web (YouTube,
 * or a file's web address) gets the same placeholder, the shape of a widescreen video, without
 * fetching anything: fitting and exporting must never need the network (CLAUDE.md, rule 4), and
 * the placeholder's size, not the video's, is what the page is fitted with.
 */
export function stillOf(document: Document, url: string): Promise<string> {
  const key = onTheWeb(url) ? "web video" : url;
  let still = stills.get(key);
  if (still === undefined) {
    still = (key === "web video" ? pictureOf(webPlaceholder(document)) : makeStill(document, url)).then((address) => {
      made.set(key, address);
      return address;
    });
    stills.set(key, still);
  }
  return still;
}

/**
 * Loads the video, goes to where its clip starts, and draws that frame into a picture. A video that
 * cannot be loaded (a missing file, a kind this browser does not play) gets a grey stand-in the
 * shape of a widescreen video, with a play mark: the page's checks say what is wrong, and the page
 * still fits around a box of a sensible size.
 */
async function makeStill(document: Document, url: string): Promise<string> {
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timed out")), STILL_TIMEOUT);
      video.addEventListener("loadeddata", () => (clearTimeout(timer), resolve()), { once: true });
      video.addEventListener("error", () => (clearTimeout(timer), reject(new Error("cannot load"))), { once: true });
      video.src = mediaFile(url);
    });
    const { start } = clipPart(url);
    if (start > 0) {
      await new Promise<void>((resolve) => {
        video.addEventListener("seeked", () => resolve(), { once: true });
        video.currentTime = start;
      });
    }
    // A file with sound and no picture has no frame to draw.
    if (video.videoWidth === 0 || video.videoHeight === 0) throw new Error("no picture");
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    return await pictureOf(canvas);
  } catch {
    return await pictureOf(standIn(document));
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

/**
 * A grey widescreen box with a play mark, for a video that cannot be loaded. Small, so it fits most
 * boxes as it is: the page already warns that the file is missing, and a second warning that the
 * stand-in was drawn smaller would only be noise.
 */
function standIn(document: Document): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 270;
  const context = canvas.getContext("2d");
  if (context !== null) {
    context.fillStyle = "#5a5a5a";
    context.fillRect(0, 0, 480, 270);
    context.fillStyle = "#d8d8d8";
    context.beginPath();
    context.moveTo(210, 99);
    context.lineTo(282, 135);
    context.lineTo(210, 171);
    context.closePath();
    context.fill();
  }
  return canvas;
}

/**
 * The placeholder for a video on the web: a dark 16:9 box with a play mark in a ring. 960 by 540,
 * the size a web video's player is usually embedded at, so it fills most text boxes' width without
 * being drawn smaller.
 */
function webPlaceholder(document: Document): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 540;
  const context = canvas.getContext("2d");
  if (context !== null) {
    context.fillStyle = "#1e1e1e";
    context.fillRect(0, 0, 960, 540);
    context.strokeStyle = "#d8d8d8";
    context.lineWidth = 8;
    context.beginPath();
    context.arc(480, 270, 80, 0, Math.PI * 2);
    context.stroke();
    context.fillStyle = "#d8d8d8";
    context.beginPath();
    context.moveTo(455, 225);
    context.lineTo(520, 270);
    context.lineTo(455, 315);
    context.closePath();
    context.fill();
  }
  return canvas;
}

/** A canvas as a PNG picture's address. */
async function pictureOf(canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  return blob === null ? canvas.toDataURL("image/png") : URL.createObjectURL(blob);
}
