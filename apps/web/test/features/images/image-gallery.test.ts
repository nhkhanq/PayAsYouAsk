import { describe, expect, it } from "vitest";
import {
  createMemoryImageGallery,
  MAX_SAVED_IMAGES,
  readSavedImage,
  type SavedImage,
} from "#src/features/images/image-gallery.ts";

const image = (id: string, createdAtMs: number): SavedImage => ({
  id,
  model: "flux",
  prompt: `sky ${id}`,
  createdAtMs,
  blob: new Blob(["png"], { type: "image/png" }),
  imageType: "image/png",
});

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("image gallery", () => {
  it("reads what was kept, newest first, and keeps a new picture at the top", async () => {
    const gallery = createMemoryImageGallery([image("a", 1), image("b", 2)]);
    await settle();
    expect(gallery.list().map((saved) => saved.id)).toEqual(["b", "a"]);
    await gallery.save(image("c", 3));
    expect(gallery.list().map((saved) => saved.id)).toEqual(["c", "b", "a"]);
    await gallery.remove("b");
    expect(gallery.list().map((saved) => saved.id)).toEqual(["c", "a"]);
  });

  it("keeps the newest pictures only", async () => {
    const gallery = createMemoryImageGallery();
    await settle();
    for (let index = 0; index <= MAX_SAVED_IMAGES; index += 1) {
      await gallery.save(image(String(index), index));
    }
    expect(gallery.list()).toHaveLength(MAX_SAVED_IMAGES);
    expect(gallery.list()[0]?.id).toBe(String(MAX_SAVED_IMAGES));
  });

  it("reads back only entries this app wrote", () => {
    expect(readSavedImage(image("a", 1))?.id).toBe("a");
    expect(readSavedImage({ id: "a", prompt: "x" })).toBeUndefined();
  });
});
