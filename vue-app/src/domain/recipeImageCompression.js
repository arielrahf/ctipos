const MAX_COMPRESSED_IMAGE_BYTES = 250_000;
const MAX_IMAGE_DIMENSIONS = [1200, 1000, 800];
const WEBP_QUALITIES = [0.8, 0.72, 0.64, 0.56];

function loadImage(objectUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("File gambar tidak dapat dibuka."));
    image.src = objectUrl;
  });
}

function canvasToWebp(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob) {
        reject(new Error("Gambar gagal dikompres."));
        return;
      }
      if (blob.type !== "image/webp") {
        reject(new Error("Browser tidak mendukung kompresi gambar WebP."));
        return;
      }
      resolve(blob);
    }, "image/webp", quality);
  });
}

export async function compressRecipeMenuImage(file) {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    const originalMaxDimension = Math.max(image.naturalWidth, image.naturalHeight);
    if (!originalMaxDimension) {
      throw new Error("Dimensi gambar tidak valid.");
    }

    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Perangkat tidak dapat memproses gambar.");
    }

    const maxDimensions = [...new Set(
      MAX_IMAGE_DIMENSIONS.map(maxDimension =>
        Math.min(maxDimension, originalMaxDimension)
      )
    )];
    for (const maxDimension of maxDimensions) {
      const scale = maxDimension / originalMaxDimension;
      canvas.width = Math.max(1, Math.floor(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.floor(image.naturalHeight * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);

      for (const quality of WEBP_QUALITIES) {
        const compressedImage = await canvasToWebp(canvas, quality);
        if (compressedImage.size <= MAX_COMPRESSED_IMAGE_BYTES) {
          return compressedImage;
        }
      }
    }

    throw new Error("Gambar masih lebih dari 250 KB setelah dikompres. Coba pilih gambar lain.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
