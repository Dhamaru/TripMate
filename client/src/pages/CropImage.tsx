import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as Press,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Field, PageHead } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { friendlyMessage, apiRequest } from "@/lib/queryClient";
import { useAuthStore } from "@/store";
import "./profile.css";

export default function CropImagePage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();

  const srcParam = useMemo(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      return sp.get("src") || "";
    } catch {
      return "";
    }
  }, []);

  const [imageUrl, setImageUrl] = useState<string>(
    srcParam || user?.avatar || user?.profileImageUrl || "",
  );
  const [resolvedImageUrl, setResolvedImageUrl] = useState<string>("");
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 480, h: 480 });
  const [imageLoading, setImageLoading] = useState<boolean>(false);
  const editorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const imageUrlRef = useRef<string>("");
  const [crop, setCrop] = useState<{ x: number; y: number; w: number; h: number }>({
    x: 60,
    y: 60,
    w: 360,
    h: 360,
  });
  const [dragging, setDragging] = useState<boolean>(false);
  const [dragHandle, setDragHandle] = useState<string>("");
  const [startPt, setStartPt] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [startCrop, setStartCrop] = useState<{ x: number; y: number; w: number; h: number }>({
    x: 0,
    y: 0,
    w: 0,
    h: 0,
  });
  const [aspect] = useState<"square" | "circle" | "free">("circle");
  const [rotation, setRotation] = useState<number>(0);
  const [flipH, setFlipH] = useState<boolean>(false);
  const [flipV, setFlipV] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(1);
  const brightness = 0;
  const contrast = 0;
  const saturation = 100;
  const [isSaving, setIsSaving] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    const url = imageUrl || "";
    const sameOrigin =
      url.startsWith("/") ||
      url.startsWith(window.location.origin) ||
      url.startsWith("blob:") ||
      url.startsWith("data:");
    if (!url) {
      setResolvedImageUrl("");
      return;
    }
    if (sameOrigin) {
      setResolvedImageUrl(url);
      return;
    }
    const proxied = `/api/v1/proxy-image?url=${encodeURIComponent(url)}`;
    if (!cancelled) setResolvedImageUrl(proxied);
    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  // Draws the already-loaded source image onto the display (editor) canvas
  // and derives the circular preview from it. Pure function of current
  // transform/crop state — never fetches or decodes the image itself, so it
  // can safely re-run on every crop/zoom/rotation change without racing
  // concurrent image loads.
  const drawToCanvas = () => {
    const img = loadedImageRef.current;
    const canvas = editorCanvasRef.current;
    const preview = previewCanvasRef.current;
    if (!img || !canvas || !preview) return;
    const ctx = canvas.getContext("2d");
    const pctx = preview.getContext("2d");
    if (!ctx || !pctx) return;

    const containerW = containerRef.current?.clientWidth || canvasSize.w;
    const desiredW = Math.min(720, Math.max(200, Math.floor(containerW)));
    const desiredH = desiredW;
    if (canvasSize.w !== desiredW || canvasSize.h !== desiredH) {
      setCanvasSize({ w: desiredW, h: desiredH });
      // Start inside the picture: a fixed 420px box hung off a phone's canvas.
      const size = Math.round(desiredW * 0.76);
      const edge = Math.round((desiredW - size) / 2);
      setCrop({ x: edge, y: edge, w: size, h: size });
      return; // re-render on the next effect pass once canvasSize settles
    }
    canvas.width = desiredW;
    canvas.height = desiredH;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    ctx.filter = `brightness(${brightness + 100}%) contrast(${contrast + 100}%) saturate(${saturation}%)`;
    const baseScale =
      Math.min(canvas.width / img.naturalWidth, canvas.height / img.naturalHeight) * zoom;
    ctx.drawImage(
      img,
      (-img.naturalWidth * baseScale) / 2,
      (-img.naturalHeight * baseScale) / 2,
      img.naturalWidth * baseScale,
      img.naturalHeight * baseScale,
    );
    ctx.restore();

    // Pixel-perfect preview: extract exact crop region from canvas
    pctx.clearRect(0, 0, preview.width, preview.height);
    pctx.save();

    // Extract the exact cropped region from the main canvas
    const srcX = crop.x;
    const srcY = crop.y;
    const srcW = crop.w;
    const srcH = crop.h;

    // Calculate scale to fit crop into preview circle
    const scale = preview.width / Math.max(srcW, srcH);
    const scaledW = srcW * scale;
    const scaledH = srcH * scale;

    // Center the scaled crop in the preview
    const offsetX = (preview.width - scaledW) / 2;
    const offsetY = (preview.height - scaledH) / 2;

    // Draw the exact cropped region from canvas to preview
    pctx.drawImage(
      canvas, // source canvas
      srcX,
      srcY,
      srcW,
      srcH, // source rectangle (crop region)
      offsetX,
      offsetY,
      scaledW,
      scaledH, // destination rectangle (centered in preview)
    );

    pctx.restore();
  };

  // Loads the source image exactly once per resolvedImageUrl change. Decoding
  // is decoupled from drawing so crop/zoom/rotation changes never re-fetch or
  // re-decode the image, and a stale in-flight load can't win a race against
  // a newer one.
  useEffect(() => {
    if (!resolvedImageUrl) {
      loadedImageRef.current = null;
      setImageLoading(false);
      return;
    }
    let cancelled = false;
    setImageLoading(true);
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      loadedImageRef.current = img;
      setImageLoading(false);
      drawToCanvas();
    };
    img.onerror = () => {
      if (cancelled) return;
      loadedImageRef.current = null;
      setImageLoading(false);
      toast({
        title: "That photo didn't open",
        description: "Pick a different one.",
        variant: "destructive",
      });
    };
    img.src = resolvedImageUrl;
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedImageUrl]);

  useEffect(() => {
    drawToCanvas();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crop, aspect, rotation, flipH, flipV, zoom, brightness, contrast, saturation, canvasSize]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      // Prevent scrolling while dragging
      e.preventDefault();
      const dx = e.clientX - startPt.x;
      const dy = e.clientY - startPt.y;
      if (dragHandle === "move") {
        setCrop((c) => ({
          ...c,
          x: Math.max(0, Math.min(canvasSize.w - c.w, startCrop.x + dx)),
          y: Math.max(0, Math.min(canvasSize.h - c.h, startCrop.y + dy)),
        }));
      } else {
        const sc = { ...startCrop };
        let nx = sc.x,
          ny = sc.y,
          nw = sc.w,
          nh = sc.h;
        if (dragHandle.includes("n")) {
          ny = Math.max(0, Math.min(sc.y + dy, sc.y + sc.h - 50));
          nh = sc.h + (sc.y - ny);
        }
        if (dragHandle.includes("s")) {
          nh = Math.max(50, Math.min(sc.h + dy, canvasSize.h - sc.y));
        }
        if (dragHandle.includes("w")) {
          nx = Math.max(0, Math.min(sc.x + dx, sc.x + sc.w - 50));
          nw = sc.w + (sc.x - nx);
        }
        if (dragHandle.includes("e")) {
          nw = Math.max(50, Math.min(sc.w + dx, canvasSize.w - sc.x));
        }
        let next = { x: nx, y: ny, w: nw, h: nh };
        if (aspect !== "free") {
          // Maintain square aspect ratio
          const size = Math.min(next.w, next.h);
          if (dragHandle.includes("n") && dragHandle.includes("w")) {
            next.x = nx + (nw - size);
            next.y = ny + (nh - size);
          } else if (dragHandle.includes("n") && dragHandle.includes("e")) {
            next.y = ny + (nh - size);
          } else if (dragHandle.includes("s") && dragHandle.includes("w")) {
            next.x = nx + (nw - size);
          }
          next.w = size;
          next.h = size;
        }
        setCrop(next);
      }
    };
    const onUp = () => {
      setDragging(false);
      setDragHandle("");
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [dragging, dragHandle, startPt, startCrop, canvasSize]);

  const openFileDialog = () => {
    document.getElementById("fileInput")?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const allowed = ["image/jpeg", "image/jpg", "image/png", "image/gif", "image/webp"];
      const maxSize = 5 * 1024 * 1024;
      if (!allowed.includes(file.type) || file.size > maxSize) {
        toast({
          title: "That file won't work",
          description: "Pick a JPEG, PNG, GIF or WEBP up to 5MB.",
          variant: "destructive",
        });
        e.currentTarget.value = "";
        return;
      }
      if (imageUrlRef.current.startsWith("blob:")) URL.revokeObjectURL(imageUrlRef.current);
      const url = URL.createObjectURL(file);
      setImageUrl(url);
      e.currentTarget.value = "";
    }
  };

  // Track the current imageUrl in a ref (for revocation) and revoke any
  // stale blob: URL left over from a previous file selection once React has
  // moved on to a new one.
  useEffect(() => {
    imageUrlRef.current = imageUrl;
  }, [imageUrl]);

  useEffect(() => {
    return () => {
      // The one handed over by the profile page may be opened again (Back, or
      // StrictMode's second mount), so it lives until the tab closes.
      if (imageUrlRef.current !== srcParam && imageUrlRef.current.startsWith("blob:"))
        URL.revokeObjectURL(imageUrlRef.current);
    };
  }, [srcParam]);

  const saveCropped = async () => {
    if (isSaving) return;

    setIsSaving(true);
    try {
      const img = loadedImageRef.current;
      const canvas = editorCanvasRef.current;
      if (!img || !canvas) throw new Error("no_image");

      // Re-render the full transform pipeline at native source resolution
      // instead of reading pixels back from the viewport-sized display
      // canvas — otherwise the export is capped at whatever size the
      // editor happened to be laid out at (e.g. 480px) regardless of how
      // high-resolution the source photo actually is.
      const S = Math.max(img.naturalWidth, img.naturalHeight) / canvas.width;
      const renderW = Math.round(canvas.width * S);
      const renderH = Math.round(canvas.height * S);
      const renderCanvas = document.createElement("canvas");
      renderCanvas.width = renderW;
      renderCanvas.height = renderH;
      const ctx = renderCanvas.getContext("2d");
      if (!ctx) throw new Error("no_render_ctx");
      ctx.save();
      ctx.translate(renderW / 2, renderH / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
      ctx.filter = `brightness(${brightness + 100}%) contrast(${contrast + 100}%) saturate(${saturation}%)`;
      const baseScale = Math.min(renderW / img.naturalWidth, renderH / img.naturalHeight) * zoom;
      ctx.drawImage(
        img,
        (-img.naturalWidth * baseScale) / 2,
        (-img.naturalHeight * baseScale) / 2,
        img.naturalWidth * baseScale,
        img.naturalHeight * baseScale,
      );
      ctx.restore();

      const cx = Math.round(crop.x * S);
      const cy = Math.round(crop.y * S);
      const cw = Math.round(crop.w * S);
      const ch = Math.round(crop.h * S);

      // Get raw cropped data at native resolution
      const imageData = ctx.getImageData(cx, cy, cw, ch);

      // Put on temp canvas
      const tempCanvas = document.createElement("canvas");
      tempCanvas.width = cw;
      tempCanvas.height = ch;
      const tctx = tempCanvas.getContext("2d");
      if (!tctx) throw new Error("no_temp_ctx");
      tctx.putImageData(imageData, 0, 0);

      // Create export canvas (enforcing min size)
      const exportCanvas = document.createElement("canvas");
      exportCanvas.width = Math.max(300, cw);
      exportCanvas.height = Math.max(300, ch);
      const ex = exportCanvas.getContext("2d");
      if (!ex) throw new Error("no_ctx");

      // Draw temp canvas scaled to export canvas
      ex.imageSmoothingEnabled = true;
      ex.imageSmoothingQuality = "high";
      ex.drawImage(tempCanvas, 0, 0, exportCanvas.width, exportCanvas.height);
      // Optimize output size and format; apply scaling to BOTH circle and rectangle
      const maxDim = aspect === "circle" ? 512 : 1024;
      const scale = Math.min(1, maxDim / Math.max(exportCanvas.width, exportCanvas.height));
      const outCanvas = document.createElement("canvas");
      outCanvas.width = Math.round(exportCanvas.width * scale);
      outCanvas.height = Math.round(exportCanvas.height * scale);
      const octx = outCanvas.getContext("2d");
      if (!octx) throw new Error("no_out_ctx");
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = "high";
      octx.drawImage(exportCanvas, 0, 0, outCanvas.width, outCanvas.height);

      // The Avatar component already clips to a circle via CSS
      // (border-radius: 9999px + overflow-hidden), so a client-side
      // circular PNG mask serves no visual purpose and only bloats the
      // upload (a transparent PNG runs 4-8x larger than an equivalent
      // JPEG for a photographic image). JPEG for both aspects.
      const finalBlob = (await new Promise((resolve, reject) =>
        outCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("blob_fail"))),
          "image/jpeg",
          0.85,
        ),
      )) as Blob;
      const fd = new FormData();
      fd.append("image", finalBlob, "avatar.jpg");
      const res = await apiRequest("POST", "/api/v1/auth/user/avatar", fd);
      const updated = await res.json().catch(() => null);
      // apiRequest never throws on non-2xx — without this check a failed
      // upload's error envelope ({success:false, error, code}) would get
      // written into the user-profile cache as if it were the user object,
      // wiping the avatar field and showing the fallback letter while
      // still reporting success below.
      if (!res.ok) throw new Error(updated?.error || friendlyMessage(res.status, ""));
      queryClient.setQueryData(["/api/v1/auth/user"], updated);
      // The sidebar/topbar/bottom-nav read the Zustand authStore, not this
      // query cache — refresh it so the new picture shows everywhere, not
      // just on the Profile card after a reload.
      await useAuthStore.getState().checkSession();
      toast({ title: "Photo saved" });
      navigate("/app/profile");
    } catch (e: any) {
      const msg = String(e?.message || e || "error");
      toast({
        title: "Photo not saved",
        description: msg === "no_image" ? "Choose a photo first." : msg,
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const grab = (handle: string) => (e: Press) => {
    e.preventDefault();
    e.stopPropagation();
    setDragHandle(handle);
    setDragging(true);
    setStartPt({ x: e.clientX, y: e.clientY });
    setStartCrop(crop);
  };
  // Arrows move the circle, plus and minus resize it.
  const nudge = (e: KeyboardEvent) => {
    const step = 10;
    const move: Record<string, [number, number, number]> = {
      ArrowLeft: [-step, 0, 0],
      ArrowRight: [step, 0, 0],
      ArrowUp: [0, -step, 0],
      ArrowDown: [0, step, 0],
      "+": [0, 0, step],
      "=": [0, 0, step],
      "-": [0, 0, -step],
    };
    const by = move[e.key];
    if (!by) return;
    e.preventDefault();
    setCrop((c) => {
      const size = Math.max(50, Math.min(c.w + by[2], canvasSize.w, canvasSize.h));
      return {
        x: Math.max(0, Math.min(canvasSize.w - size, c.x + by[0])),
        y: Math.max(0, Math.min(canvasSize.h - size, c.y + by[1])),
        w: size,
        h: size,
      };
    });
  };

  return (
    <div className="page">
      <Link href="/app/profile" className="link">
        Back to profile
      </Link>
      <PageHead title="Your photo" className="mt-2" />
      <div className="mt-6 grid gap-8 md:grid-cols-[minmax(0,1fr)_20rem] md:gap-12">
        <div ref={containerRef} className="crop-frame self-start">
          <canvas
            ref={editorCanvasRef}
            width={canvasSize.w}
            height={canvasSize.h}
            aria-label="Your photo, being cropped"
          />
          {resolvedImageUrl && !imageLoading && loadedImageRef.current && (
            <div
              className="crop-box"
              role="group"
              tabIndex={0}
              aria-label="Crop circle. Arrow keys move it, plus and minus resize it."
              style={{ left: crop.x, top: crop.y, width: crop.w, height: crop.h }}
              onPointerDown={grab("move")}
              onKeyDown={nudge}
            >
              {(["nw", "ne", "sw", "se"] as const).map((at) => (
                <span
                  key={at}
                  className="crop-grip"
                  style={{
                    top: at[0] === "n" ? "14.6%" : "85.4%",
                    left: at[1] === "w" ? "14.6%" : "85.4%",
                    cursor: `${at}-resize`,
                  }}
                  onPointerDown={grab(at)}
                />
              ))}
            </div>
          )}
          {(imageLoading || !loadedImageRef.current) && (
            <p className="absolute inset-0 grid place-items-center p-6 text-center">
              {imageLoading ? "Opening your photo" : "Choose a photo to start."}
            </p>
          )}
        </div>
        <div className="grid content-start gap-5">
          <div className="flex items-end gap-4">
            <canvas
              ref={previewCanvasRef}
              width={300}
              height={300}
              className="crop-preview"
              aria-label="How it will look"
            />
            <input
              id="fileInput"
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
              aria-label="Photo"
            />
            <Button variant="outline" onClick={openFileDialog}>
              {imageUrl ? "Change photo" : "Choose photo"}
            </Button>
          </div>
          <Field id="crop-zoom" label={`Zoom, ${zoom.toFixed(1)} times`}>
            <input
              id="crop-zoom"
              type="range"
              min="0.5"
              max="3"
              step="0.05"
              value={zoom}
              onChange={(e) => setZoom(parseFloat(e.target.value))}
            />
          </Field>
          <Field id="crop-turn" label={`Turn, ${rotation} degrees`}>
            <input
              id="crop-turn"
              type="range"
              min="-180"
              max="180"
              step="1"
              value={rotation}
              onChange={(e) => setRotation(parseInt(e.target.value))}
            />
          </Field>
          <div className="flex flex-wrap gap-2.5">
            <Button
              variant="outline"
              size="sm"
              aria-pressed={flipH}
              onClick={() => setFlipH((f) => !f)}
            >
              Mirror
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-pressed={flipV}
              onClick={() => setFlipV((f) => !f)}
            >
              Upside down
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setRotation(0);
                setZoom(1);
                setFlipH(false);
                setFlipV(false);
              }}
            >
              Reset
            </Button>
          </div>
          <Button onClick={saveCropped} disabled={isSaving || !resolvedImageUrl}>
            {isSaving ? "Saving" : "Save photo"}
          </Button>
        </div>
      </div>
    </div>
  );
}
