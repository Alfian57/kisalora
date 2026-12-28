"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import css from "../../production.module.css";

type Marker = {
  id: string;
  label: string;
  kind: "anchor" | "actor";
  x: number;
  y: number;
};

type Point = { x: number; y: number };

const CANVAS_W = 640;
const CANVAS_H = 360;

export function SpatialMapDrawer({
  open,
  universeId,
  onClose,
}: {
  open: boolean;
  universeId: string;
  onClose: () => void;
}) {
  const isId = useLocale() === "id";
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [tool, setTool] = useState<"anchor" | "actorA" | "actorB" | "camera">("camera");
  const [markers, setMarkers] = useState<Marker[]>([
    { id: "anchor", label: "Anchor", kind: "anchor", x: 320, y: 180 },
    { id: "actorA", label: "Char A", kind: "actor", x: 210, y: 210 },
    { id: "actorB", label: "Char B", kind: "actor", x: 430, y: 150 },
  ]);
  const [cameraPath, setCameraPath] = useState<Point[]>([
    { x: 140, y: 300 },
    { x: 320, y: 315 },
    { x: 500, y: 250 },
  ]);
  const [drawing, setDrawing] = useState(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Neutral studio gray backdrop with subtle grid
    ctx.fillStyle = "#16191C";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    ctx.strokeStyle = "rgba(241, 239, 231, 0.08)";
    ctx.lineWidth = 1;
    for (let x = 40; x < CANVAS_W; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, CANVAS_H);
      ctx.stroke();
    }
    for (let y = 40; y < CANVAS_H; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(CANVAS_W, y);
      ctx.stroke();
    }

    // Dashed camera path
    if (cameraPath.length > 1) {
      ctx.save();
      ctx.strokeStyle = "#DFBE78";
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(cameraPath[0]!.x, cameraPath[0]!.y);
      for (let i = 1; i < cameraPath.length; i += 1) {
        ctx.lineTo(cameraPath[i]!.x, cameraPath[i]!.y);
      }
      ctx.stroke();
      ctx.restore();

      const start = cameraPath[0]!;
      const end = cameraPath[cameraPath.length - 1]!;
      ctx.fillStyle = "#DFBE78";
      ctx.beginPath();
      ctx.arc(start.x, start.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#101214";
      ctx.font = "bold 10px sans-serif";
      ctx.fillText("CAM", start.x - 11, start.y - 10);

      ctx.fillStyle = "#DFBE78";
      ctx.beginPath();
      ctx.arc(end.x, end.y, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Spatial Anchor & Character markers
    for (const m of markers) {
      if (m.kind === "anchor") {
        ctx.fillStyle = "#DFBE78";
        ctx.fillRect(m.x - 16, m.y - 16, 32, 32);
        ctx.fillStyle = "#101214";
        ctx.font = "bold 11px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("A", m.x, m.y + 4);
      } else {
        ctx.fillStyle = "#10251F";
        ctx.strokeStyle = "#8EC4A0";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(m.x, m.y, 16, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#F1EFE7";
        ctx.font = "bold 11px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(m.label, m.x, m.y + 4);
      }
    }
    ctx.textAlign = "left";
  }, [markers, cameraPath, open]);

  function getPoint(e: PointerEvent<HTMLCanvasElement>): Point {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.round(((e.clientX - rect.left) / rect.width) * CANVAS_W),
      y: Math.round(((e.clientY - rect.top) / rect.height) * CANVAS_H),
    };
  }

  function handlePointerDown(e: PointerEvent<HTMLCanvasElement>) {
    const pt = getPoint(e);
    if (tool === "camera") {
      setDrawing(true);
      setCameraPath([pt]);
      return;
    }
    const id = tool;
    const label = tool === "anchor" ? "Anchor" : tool === "actorA" ? "Char A" : "Char B";
    const kind = tool === "anchor" ? "anchor" : "actor";
    setMarkers((prev) => [...prev.filter((m) => m.id !== id), { id, label, kind, x: pt.x, y: pt.y }]);
  }

  function handlePointerMove(e: PointerEvent<HTMLCanvasElement>) {
    if (!drawing || tool !== "camera") return;
    const pt = getPoint(e);
    setCameraPath((prev) => {
      const last = prev[prev.length - 1];
      if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 10) return prev;
      return [...prev.slice(-40), pt];
    });
  }

  async function saveMapToLibrary() {
    const canvas = canvasRef.current;
    if (!canvas || uploading) return;
    setUploading(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Canvas export failed");
      const form = new FormData();
      form.append("file", new File([blob], `spatial-map-${Date.now()}.png`, { type: "image/png" }));
      form.append("title", "Top-Down Spatial Map");
      form.append("folder", "Blocking & Previs");
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/uploads`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal menyimpan Denah Spasial ke Media Library." : "Failed to save Spatial Map to Media Library.");
        return;
      }
      notifySuccess(
        isId
          ? "Denah Top-Down tersimpan di Media Library (0 kredit)! Pasang sebagai referensi jalur kamera."
          : "Top-Down Spatial Map saved to Media Library (0 credits)! Attach as a camera path reference.",
      );
      router.refresh();
      onClose();
    } catch {
      notifyError(isId ? "Gagal mengekspor gambar denah." : "Failed to export spatial map image.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <WorkspaceDialog
      ref={dialogRef}
      size="xl"
      title={isId ? "2D Top-Down Spatial Map (Blocking & Jalur Kamera)" : "2D Top-Down Spatial Map (Blocking & Camera Path)"}
      onClose={onClose}
    >
      <div style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {(["anchor", "actorA", "actorB", "camera"] as const).map((item) => (
            <button
              key={item}
              type="button"
              className={tool === item ? css.primary : css.btn}
              onClick={() => setTool(item)}
            >
              {item === "anchor"
                ? (isId ? "Tempatkan Anchor" : "Place Anchor")
                : item === "actorA"
                  ? (isId ? "Karakter A" : "Character A")
                  : item === "actorB"
                    ? (isId ? "Karakter B" : "Character B")
                    : (isId ? "Gambar Jalur Kamera" : "Draw Camera Path")}
            </button>
          ))}
          <button type="button" className={css.btn} onClick={() => setCameraPath([])}>
            {isId ? "Hapus Jalur" : "Clear Path"}
          </button>
        </div>

        <canvas
          ref={canvasRef}
          width={CANVAS_W}
          height={CANVAS_H}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={() => setDrawing(false)}
          onPointerLeave={() => setDrawing(false)}
          style={{
            width: "100%",
            aspectRatio: "16 / 9",
            borderRadius: 8,
            border: "1px solid rgba(223, 190, 120, 0.35)",
            cursor: "crosshair",
            touchAction: "none",
          }}
        />

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className={css.btn} onClick={onClose}>
            {isId ? "Tutup" : "Close"}
          </button>
          <button type="button" className={css.primary} disabled={uploading} onClick={() => void saveMapToLibrary()}>
            {uploading
              ? (isId ? "Menyimpan..." : "Saving...")
              : (isId ? "Simpan ke Media Library (0 cr)" : "Save to Media Library (0 cr)")}
          </button>
        </div>
      </div>
    </WorkspaceDialog>
  );
}
