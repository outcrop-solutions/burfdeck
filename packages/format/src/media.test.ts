// Telling a video or sound file from a picture by its address, and reading a clip's part.
import { describe, expect, it } from "vitest";
import { clipPart, mediaFile, mediaKind, onTheWeb, unplayable, youtubeId } from "./media.js";

describe("media files", () => {
  it("tells videos and sound from pictures by the file's extension, in any case, ignoring a clip's part", () => {
    expect(mediaKind("media/cells.mp4")).toBe("video");
    expect(mediaKind("media/Cells.WEBM#t=3")).toBe("video");
    expect(mediaKind("sound/bell.ogg")).toBe("audio");
    expect(mediaKind("pictures/chart.png")).toBeUndefined();
    expect(mediaKind("no-extension")).toBeUndefined();
  });

  it("names the kinds that do not play, and nothing else", () => {
    expect(unplayable("talk.MOV")).toBe("QuickTime video");
    expect(unplayable("talk.mp4")).toBeUndefined();
    expect(unplayable("chart.png")).toBeUndefined();
  });

  it("reads a clip's start and end from #t=, either left out", () => {
    expect(clipPart("a.mp4")).toEqual({ start: 0 });
    expect(clipPart("a.mp4#t=12")).toEqual({ start: 12 });
    expect(clipPart("a.mp4#t=12,40.5")).toEqual({ start: 12, end: 40.5 });
    expect(clipPart("a.mp4#t=,40")).toEqual({ start: 0, end: 40 });
    expect(mediaFile("media/a.mp4#t=12,40")).toBe("media/a.mp4");
  });

  it("finds a YouTube video's id in every form of link YouTube gives out, and only on YouTube", () => {
    for (const link of [
      "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
      "https://youtube.com/watch?feature=share&v=aqz-KE-bpKQ",
      "https://youtu.be/aqz-KE-bpKQ?si=abc",
      "https://www.youtube.com/shorts/aqz-KE-bpKQ",
      "https://www.youtube.com/embed/aqz-KE-bpKQ",
      "https://m.youtube.com/watch?v=aqz-KE-bpKQ",
      "//www.youtube-nocookie.com/embed/aqz-KE-bpKQ",
    ]) {
      expect(youtubeId(link), link).toBe("aqz-KE-bpKQ");
    }
    expect(youtubeId("https://example.com/watch?v=aqz-KE-bpKQ")).toBeUndefined();
    expect(youtubeId("https://www.youtube.com/channel/UCabc")).toBeUndefined();
    expect(youtubeId("media/youtu.be.mp4")).toBeUndefined();
    expect(mediaKind("https://youtu.be/aqz-KE-bpKQ")).toBe("video");
    expect(mediaKind("https://example.com/talk.webm")).toBe("video");
    expect(onTheWeb("https://youtu.be/x")).toBe(true);
    expect(onTheWeb("//example.com/x.mp4")).toBe(true);
    expect(onTheWeb("media/x.mp4")).toBe(false);
  });

  it("reads a YouTube link's own start and end, in seconds or as 1m30s, with #t= winning", () => {
    expect(clipPart("https://youtu.be/aqz-KE-bpKQ?t=90")).toEqual({ start: 90 });
    expect(clipPart("https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=1m30s")).toEqual({ start: 90 });
    expect(clipPart("https://www.youtube.com/embed/aqz-KE-bpKQ?start=30&end=45")).toEqual({ start: 30, end: 45 });
    expect(clipPart("https://youtu.be/aqz-KE-bpKQ?t=90#t=10,20")).toEqual({ start: 10, end: 20 });
    expect(clipPart("https://youtu.be/aqz-KE-bpKQ")).toEqual({ start: 0 });
  });
});
