import { Hono } from "hono";
import type { UploadApiResponse } from "cloudinary";
import { prisma } from "../db";
import { requireAdmin, type AppEnv } from "../auth";
import { getCloudinary, isCloudinaryConfigured } from "../lib/cloudinary";

/** Returns true if the buffer's magic bytes match a known safe media type. */
function isAllowedMediaType(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  // GIF: 47 49 46 38
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return true;
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) return true;
  // MP4/MOV: ftyp at offset 4
  if (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) return true;
  // WebM/MKV: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true;
  return false;
}

// POST /api/upload — upload an image/video to Cloudinary (admin)
export const uploadRouter = new Hono<AppEnv>();

uploadRouter.post("/", requireAdmin, async (c) => {
  if (!isCloudinaryConfigured()) {
    return c.json(
      { error: "Cloudinary is not configured. Set CLOUDINARY_* environment variables." },
      501,
    );
  }

  const body = await c.req.parseBody();
  const file = body["file"];
  if (!(file instanceof File)) {
    return c.json({ error: "No file provided (expected multipart field 'file')." }, 400);
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  // Server-side magic-byte check — reject files that don't match allowed media
  // types regardless of what the client claims in Content-Type.
  if (!isAllowedMediaType(buffer)) {
    return c.json(
      { error: "Unsupported file type. Allowed: JPEG, PNG, GIF, WebP, MP4, MOV, WebM." },
      415,
    );
  }

  // Stream the buffer to Cloudinary instead of building a base64 data URI.
  // This avoids the 100MB data-URI limit and the ~33% base64 memory overhead,
  // which matters for video uploads (and the pm2 memory cap in production).
  let result: UploadApiResponse;
  try {
    result = await new Promise<UploadApiResponse>((resolve, reject) => {
      const stream = getCloudinary().uploader.upload_stream(
        { folder: "powerapps-blog", resource_type: "auto", chunk_size: 6_000_000 },
        (error, uploaded) => {
          if (error) reject(error);
          else if (uploaded) resolve(uploaded);
          else reject(new Error("Cloudinary returned no result."));
        },
      );
      stream.end(buffer);
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Upload to Cloudinary failed.";
    return c.json({ error: message }, 502);
  }

  const type = result.resource_type === "video" ? ("VIDEO" as const) : ("IMAGE" as const);
  const asset = await prisma.mediaAsset.create({
    data: { url: result.secure_url, publicId: result.public_id, type },
  });

  return c.json({ id: asset.id, url: result.secure_url, publicId: result.public_id, type }, 201);
});

// /api/media — list + delete uploaded assets (admin)
export const mediaRouter = new Hono<AppEnv>();

mediaRouter.use("*", requireAdmin);

mediaRouter.get("/", async (c) => {
  const media = await prisma.mediaAsset.findMany({ orderBy: { createdAt: "desc" } });
  return c.json({ media });
});

mediaRouter.delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid id" }, 400);

  const asset = await prisma.mediaAsset.findUnique({ where: { id } });
  if (!asset) return c.json({ error: "Not found" }, 404);

  if (asset.publicId && isCloudinaryConfigured()) {
    try {
      await getCloudinary().uploader.destroy(asset.publicId, {
        resource_type: asset.type === "VIDEO" ? "video" : "image",
      });
    } catch (err) {
      console.error("Cloudinary destroy failed", err);
    }
  }

  await prisma.mediaAsset.delete({ where: { id } });
  return c.json({ ok: true });
});
