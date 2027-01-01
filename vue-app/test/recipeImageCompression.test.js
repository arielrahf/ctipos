import assert from "node:assert/strict";
import { test } from "node:test";
import { compressRecipeMenuImage } from "../src/domain/recipeImageCompression.js";

test("recipe image compression creates a bounded WebP at a maximum 1200px edge", async () => {
  const originalImage = globalThis.Image;
  const originalDocument = globalThis.document;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  const qualities = [];
  let drawnDimensions;
  let revokedObjectUrl = "";

  globalThis.Image = class {
    naturalWidth = 2400;
    naturalHeight = 1600;

    set src(value) {
      this.onload();
    }
  };
  globalThis.document = {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage(_image, _x, _y, width, height) {
            drawnDimensions = { width, height };
          }
        }),
        toBlob(callback, type, quality) {
          qualities.push(quality);
          const bytes = quality === 0.8 ? 260_000 : 200_000;
          callback(new Blob([new Uint8Array(bytes)], { type }));
        }
      };
    }
  };
  URL.createObjectURL = () => "blob:recipe-image";
  URL.revokeObjectURL = value => {
    revokedObjectUrl = value;
  };

  try {
    const compressed = await compressRecipeMenuImage(
      new Blob(["source"], { type: "image/jpeg" })
    );

    assert.equal(compressed.type, "image/webp");
    assert.ok(compressed.size <= 250_000);
    assert.deepEqual(drawnDimensions, { width: 1200, height: 800 });
    assert.deepEqual(qualities, [0.8, 0.72]);
    assert.equal(revokedObjectUrl, "blob:recipe-image");
  } finally {
    globalThis.Image = originalImage;
    globalThis.document = originalDocument;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  }
});
