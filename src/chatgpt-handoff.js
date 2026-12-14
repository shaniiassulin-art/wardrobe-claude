// Getting a character look made in ChatGPT instead of through the site: the
// written request (the same rules the site gives the image model), and the photos
// numbered in the same order, either as separate files or as one board picture.

// The photos in order: the character, then the products, then the reference
export function orderedPhotos(photos) {
  return [
    ...photos.character.map((photo) => ({ ...photo, role: "character" })),
    ...photos.products.map((photo) => ({ ...photo, role: "product" })),
    ...photos.reference.map((photo) => ({ ...photo, role: "reference" })),
  ];
}

export function chatGPTPrompt(photos, { notes = "", extras = "", keepRest = true } = {}) {
  const list = orderedPhotos(photos);
  const numbers = (role) => list.map((photo, index) => (photo.role === role ? index + 1 : null)).filter(Boolean);
  const label = (nums) => (nums.length === 1 ? `Image ${nums[0]}` : `Images ${nums[0]}-${nums[nums.length - 1]}`);
  const character = numbers("character");
  const reference = numbers("reference");
  const products = numbers("product");
  const hasProducts = products.length > 0;
  const keep = reference.length > 0 && (keepRest || !hasProducts);
  const added = extras.trim();
  const lines = [
    "Create one photorealistic fashion photo of my character, 4:5 portrait.",
    "",
    `${label(character)}: my character. Copy her face exactly (face shape, eyes and eye colour, brows, nose, lips, smile, skin tone, freckles, moles), her hair colour and length, height and body. Ignore any text, numbers, arrows, measurements and frames in these photos, and the clothes she wears in them.`,
  ];
  list.forEach((photo, index) => {
    if (photo.role !== "product") return;
    lines.push(`Image ${index + 1}: a real product she wears. ${photo.note ? `Take only: ${photo.note}.` : "Take only the clothing item, not the model or background."}`);
  });
  if (hasProducts) {
    lines.push(
      "",
      `THE PRODUCTS MUST BE COPIED EXACTLY, like a product photo for an online shop (${label(products)}). They are real items that exist; do not redesign, simplify or "improve" them. Before drawing, study each product and keep every detail:`,
      "- exact colour and shade, and the fabric and its texture (knit, ribbing, denim wash, sheen, sheerness)",
      "- the exact cut and fit, the length (where it ends on the body), sleeve length and shape, neckline, collar, waistband, slits and hem",
      "- every print, pattern, stripe and check, at the same scale, spacing and direction",
      "- every button, zip, pocket, seam, pleat, ruffle, lace, embroidery, logo, buckle, strap and hardware, in the same number and the same place",
      "Do not add, remove, move or change any detail, and do not merge two products into one.",
      "If my products include a jacket, blazer or coat but no top (shirt, T-shirt, top or dress), she wears that jacket fully closed (buttoned or zipped), with no top visible under it.",
    );
  }
  if (reference.length) {
    lines.push("", `Image ${reference[0]}: the reference. Take the camera angle, pose, hairstyle (not hair colour), background, lighting and mood. ${keep
      ? hasProducts ? "Keep the rest of its outfit; each product replaces only its matching piece." : "She wears its whole outfit exactly as shown."
      : "Do not take any clothes, shoes, bag or accessories from it."} Never copy that person's face or body.`);
  }
  if (added) {
    lines.push("", `Add these (they replace whatever the reference shows for the same thing; for example, if I name a hairstyle or a bag, do not use the reference's hairstyle or bag): ${added}`);
  }
  lines.push(
    "",
    `Do not add anything that is not in the photos${added ? ", the additions" : ""} or my notes (no extra jewellery, bags, hats, belts or layers).`,
    "Priorities: her identity first, then the products exactly, then the additions and notes, then the reference.",
  );
  if (notes.trim()) lines.push("", `My notes: ${notes.trim()}`);
  if (hasProducts) lines.push("", "Before you finish, compare each product in your image with its photo, detail by detail, and fix anything that is different.");
  return lines.join("\n");
}

const loadImage = (src) => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = reject;
  image.src = src;
});

export async function photoFiles(photos) {
  const list = orderedPhotos(photos);
  return Promise.all(list.map(async (photo, index) => {
    const blob = await (await fetch(photo.url)).blob();
    return new File([blob], `${index + 1}-${photo.role}.jpg`, { type: blob.type || "image/jpeg" });
  }));
}

// One picture with every photo, numbered, for apps that take a single image.
// Photos keep a good size (each cell 900 px tall) so faces stay clear.
export async function boardFile(photos) {
  const list = orderedPhotos(photos);
  const images = await Promise.all(list.map((photo) => loadImage(photo.url)));
  const cellH = 900;
  const gap = 24;
  const labelH = 64;
  const widths = images.map((image) => Math.round(image.naturalWidth * (cellH / image.naturalHeight)));
  // Rows of at most 3, so the board stays readable on a phone
  const rows = [];
  for (let i = 0; i < images.length; i += 3) rows.push([i, Math.min(i + 3, images.length)]);
  const rowWidth = ([from, to]) => widths.slice(from, to).reduce((sum, w) => sum + w, 0) + gap * (to - from - 1);
  const width = Math.max(...rows.map(rowWidth)) + gap * 2;
  const height = rows.length * (cellH + labelH + gap) + gap;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  const roleName = { character: "character", product: "product", reference: "reference" };
  rows.forEach(([from, to], rowIndex) => {
    let x = gap;
    const y = gap + rowIndex * (cellH + labelH + gap);
    for (let i = from; i < to; i++) {
      ctx.fillStyle = "#1c1c1c";
      ctx.font = "bold 40px sans-serif";
      ctx.textBaseline = "top";
      ctx.fillText(`${i + 1} · ${roleName[list[i].role]}`, x, y + 8);
      ctx.drawImage(images[i], x, y + labelH, widths[i], cellH);
      x += widths[i] + gap;
    }
  });
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  return new File([blob], "look-photos.jpg", { type: "image/jpeg" });
}

// Share files through the phone's share sheet (to the ChatGPT app), or download them
export async function shareOrDownload(files, text) {
  if (navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files });
      return "shared";
    } catch (err) {
      if (err?.name === "AbortError") return "cancelled";
    }
  }
  for (const file of files) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  }
  return text ? "downloaded" : "downloaded";
}
