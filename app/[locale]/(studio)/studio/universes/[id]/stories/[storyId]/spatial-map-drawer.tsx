"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import dialogStyles from "@/app/dialog.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import {
  analyzeSpatialShot,
  type ShotSpatialBlocking,
  type SpatialStageLayout,
  type StageLandmark,
} from "@/modules/story/spatial-math";
import css from "../../production.module.css";
import toolCss from "./storyboard-tools.module.css";

const CANVAS_W = 640;
const CANVAS_H = 360;

const DEFAULT_STAGE: SpatialStageLayout = {
  widthMeters: 30,
  depthMeters: 30,
  landmarks: [
    { id: "anchor-1", name: "Main Anchor", kind: "structure", x: 50, y: 38, width: 10, depth: 8, height: 4, blocksCamera: false },
    { id: "pillar-1", name: "Stone Pillar", kind: "structure", x: 35, y: 55, width: 5, depth: 5, height: 6, blocksCamera: true },
  ],
  paths: [
    { id: "path-1", name: "Main Route", points: [{ x: 15, y: 50 }, { x: 85, y: 50 }], width: 4 },
  ],
  defaultAxisSide: "left",
};

const DEFAULT_BLOCKING: ShotSpatialBlocking = {
  cameraX: 50,
  cameraY: 84,
  targetX: 50,
  targetY: 42,
  fovDeg: 50,
  actors: [
    { name: "Lead", x: 46, y: 54, facingDeg: 90, posture: "standing", satchelSide: "right" },
  ],
};

type ToolMode = "camera" | "target" | "actor" | "landmark" | "blocker";

export function SpatialMapDrawer({
  open,
  universeId,
  shotId,
  onClose,
}: {
  open: boolean;
  universeId: string;
  shotId?: string;
  onClose: () => void;
}) {
  const isId = useLocale() === "id";
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [tool, setTool] = useState<ToolMode>("camera");
  const [stage, setStage] = useState<SpatialStageLayout>(DEFAULT_STAGE);
  const [blocking, setBlocking] = useState<ShotSpatialBlocking>(DEFAULT_BLOCKING);
  const [locationName, setLocationName] = useState<string | null>(null);
  const [newLandmarkName, setNewLandmarkName] = useState("");
  const [actorFacing, setActorFacing] = useState(90);
  const [actorSatchel, setActorSatchel] = useState<"right" | "left" | "none">("right");
  const [savingDb, setSavingDb] = useState(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (!open || !shotId) return;
    let active = true;
    fetch(`/api/v1/shots/${encodeURIComponent(shotId)}/spatial-stage`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { data?: { locationName?: string | null; spatialStage?: SpatialStageLayout | null; spatialBlocking?: ShotSpatialBlocking | null } } | null) => {
        if (!active || !json?.data) return;
        setLocationName(json.data.locationName ?? null);
        if (json.data.spatialStage) setStage(json.data.spatialStage);
        if (json.data.spatialBlocking) {
          setBlocking(json.data.spatialBlocking);
          const firstActor = json.data.spatialBlocking.actors[0];
          if (firstActor) {
            setActorFacing(firstActor.facingDeg ?? 90);
            setActorSatchel(firstActor.satchelSide ?? "right");
          }
        }
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [open, shotId]);

  const analysis = useMemo(() => analyzeSpatialShot(stage, blocking, ""), [stage, blocking]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const toPxX = (x: number) => (x / 100) * CANVAS_W;
    const toPxY = (y: number) => (y / 100) * CANVAS_H;

    ctx.fillStyle = "#141917";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Grid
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

    // Paths / 180-degree axis line
    for (const p of stage.paths) {
      if (p.points.length < 2) continue;
      ctx.save();
      ctx.strokeStyle = "rgba(214, 181, 110, 0.35)";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(toPxX(p.points[0]!.x), toPxY(p.points[0]!.y));
      for (let i = 1; i < p.points.length; i += 1) {
        ctx.lineTo(toPxX(p.points[i]!.x), toPxY(p.points[i]!.y));
      }
      ctx.stroke();
      ctx.restore();
    }

    // Camera FOV Cone
    const camX = toPxX(blocking.cameraX);
    const camY = toPxY(blocking.cameraY);
    const tgtX = toPxX(blocking.targetX);
    const tgtY = toPxY(blocking.targetY);
    const aimAngle = Math.atan2(tgtY - camY, tgtX - camX);
    const halfFov = ((blocking.fovDeg ?? 50) / 2) * (Math.PI / 180);
    const coneLen = 420;
    ctx.save();
    ctx.fillStyle = "rgba(214, 181, 110, 0.14)";
    ctx.strokeStyle = "rgba(214, 181, 110, 0.55)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(camX, camY);
    ctx.lineTo(camX + Math.cos(aimAngle - halfFov) * coneLen, camY + Math.sin(aimAngle - halfFov) * coneLen);
    ctx.lineTo(camX + Math.cos(aimAngle + halfFov) * coneLen, camY + Math.sin(aimAngle + halfFov) * coneLen);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Landmarks
    const visibleIds = new Set(analysis.visibleLandmarks.map((l) => l.id));
    for (const lm of stage.landmarks) {
      const lx = toPxX(lm.x);
      const ly = toPxY(lm.y);
      const w = Math.max(18, (lm.width / 100) * CANVAS_W);
      const h = Math.max(18, (lm.depth / 100) * CANVAS_H);
      ctx.fillStyle = lm.blocksCamera
        ? "rgba(207, 116, 99, 0.65)"
        : visibleIds.has(lm.id)
          ? "rgba(214, 181, 110, 0.8)"
          : "rgba(142, 166, 189, 0.35)";
      ctx.fillRect(lx - w / 2, ly - h / 2, w, h);
      ctx.fillStyle = "#F1EFE7";
      ctx.font = "bold 10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(lm.name.slice(0, 16), lx, ly - h / 2 - 4);
    }

    // Actors + facing arrows
    for (const actor of blocking.actors) {
      const ax = toPxX(actor.x);
      const ay = toPxY(actor.y);
      const rad = (actor.facingDeg * Math.PI) / 180;
      ctx.fillStyle = "#122B22";
      ctx.strokeStyle = "#76B08A";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(ax, ay, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Facing arrow
      ctx.strokeStyle = "#F1EFE7";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax + Math.cos(rad) * 22, ay + Math.sin(rad) * 22);
      ctx.stroke();

      ctx.fillStyle = "#F1EFE7";
      ctx.font = "bold 10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(actor.name.slice(0, 12), ax, ay + 24);
    }

    // Camera & target markers
    ctx.fillStyle = "#DFBE78";
    ctx.beginPath();
    ctx.arc(camX, camY, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#101214";
    ctx.font = "bold 9px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("CAM", camX, camY + 3);

    ctx.strokeStyle = "#DFBE78";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(tgtX, tgtY, 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.textAlign = "left";
  }, [stage, blocking, analysis, open]);

  function handleCanvasClick(e: PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(2, Math.min(98, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
    const y = Math.max(2, Math.min(98, Math.round(((e.clientY - rect.top) / rect.height) * 100)));

    if (tool === "camera") {
      setBlocking((prev) => ({ ...prev, cameraX: x, cameraY: y }));
    } else if (tool === "target") {
      setBlocking((prev) => ({ ...prev, targetX: x, targetY: y }));
    } else if (tool === "actor") {
      setBlocking((prev) => {
        const current = prev.actors[0];
        const nextActor = {
          ...(current ?? { name: "Lead" }),
          x,
          y,
          facingDeg: actorFacing,
          satchelSide: actorSatchel,
        };
        return { ...prev, actors: [nextActor, ...prev.actors.slice(1)] };
      });
    } else if (tool === "landmark" || tool === "blocker") {
      const label = newLandmarkName.trim() || (tool === "blocker" ? `Pillar ${stage.landmarks.length + 1}` : `Landmark ${stage.landmarks.length + 1}`);
      const lm: StageLandmark = {
        id: `lm-${Date.now().toString(36)}`,
        name: label.slice(0, 80),
        kind: "structure",
        x,
        y,
        width: tool === "blocker" ? 5 : 10,
        depth: tool === "blocker" ? 5 : 8,
        height: tool === "blocker" ? 6 : 4,
        blocksCamera: tool === "blocker",
      };
      setStage((prev) => ({ ...prev, landmarks: [...prev.landmarks.slice(-24), lm] }));
      setNewLandmarkName("");
    }
  }

  async function saveStageToDb() {
    if (!shotId || savingDb) return;
    setSavingDb(true);
    try {
      const res = await fetch(`/api/v1/shots/${encodeURIComponent(shotId)}/spatial-stage`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          spatialStage: stage,
          spatialBlocking: {
            ...blocking,
            actors: blocking.actors.map((a, idx) => (idx === 0 ? { ...a, facingDeg: actorFacing, satchelSide: actorSatchel } : a)),
          },
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal menyimpan Panggung Spasial ke DB." : "Failed to save Spatial Stage to DB.");
        return;
      }
      notifySuccess(
        isId
          ? "Panggung Spasial & Blocking tersimpan! Prompt Compiler & Preflight sekarang membaca frustum kamera."
          : "Spatial Stage & Blocking saved! Prompt Compiler & Preflight now enforce visible vs off-screen landmarks.",
      );
      router.refresh();
    } finally {
      setSavingDb(false);
    }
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
      form.append("title", locationName ? `${locationName} · Spatial Map` : "Top-Down Spatial Map");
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
          ? "Denah Top-Down tersimpan di Media Library (0 kredit)!"
          : "Top-Down Spatial Map saved to Media Library (0 credits)!",
      );
      router.refresh();
    } finally {
      setUploading(false);
    }
  }

  return (
    <StudioActionDialog
      open={open}
      size="xl"
      title={
        locationName
          ? `${isId ? "Panggung Spasial 2D:" : "2D Spatial Stage:"} ${locationName}`
          : (isId ? "Panggung Spasial 2D (Frustum, Poros 180° & Blocking)" : "2D Spatial Stage (Frustum, 180° Axis & Blocking)")
      }
      onClose={onClose}
    >
      <div className={toolCss.gridMed}>
        <div className={toolCss.rowCompact}>
          {(["camera", "target", "actor", "landmark", "blocker"] as const).map((item) => (
            <button
              key={item}
              type="button"
              className={css.tab}
              aria-pressed={tool === item}
              onClick={() => setTool(item)}
            >
              {item === "camera"
                ? (isId ? "Posisi Kamera" : "Camera Pos")
                : item === "target"
                  ? (isId ? "Arah Bidik" : "Aim Target")
                  : item === "actor"
                    ? (isId ? "Posisi Aktor" : "Actor Pos")
                    : item === "landmark"
                      ? (isId ? "+ Landmark" : "+ Landmark")
                      : (isId ? "+ Pilar Penghalang" : "+ Blocking Pillar")}
            </button>
          ))}
          <button
            type="button"
            className={css.btn}
            onClick={() => setStage((prev) => ({ ...prev, landmarks: prev.landmarks.slice(0, -1) }))}
          >
            {isId ? "Hapus Landmark Terakhir" : "Undo Landmark"}
          </button>
        </div>

        <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
          <label>
            <FieldCaption>{isId ? `FOV Kamera (${blocking.fovDeg}°)` : `Camera FOV (${blocking.fovDeg}°)`}</FieldCaption>
            <input
              type="range"
              min={20}
              max={100}
              value={blocking.fovDeg}
              onChange={(e) => setBlocking((prev) => ({ ...prev, fovDeg: Number(e.target.value) }))}
            />
          </label>
          <label>
            <FieldCaption>{isId ? `Arah Hadap Aktor (${actorFacing}°)` : `Actor Facing (${actorFacing}°)`}</FieldCaption>
            <input
              type="range"
              min={0}
              max={355}
              step={5}
              value={actorFacing}
              onChange={(e) => {
                const deg = Number(e.target.value);
                setActorFacing(deg);
                setBlocking((prev) => ({
                  ...prev,
                  actors: prev.actors.map((a, idx) => (idx === 0 ? { ...a, facingDeg: deg } : a)),
                }));
              }}
            />
          </label>
          <label>
            <FieldCaption>{isId ? "Sisi Tas/Selempang Anatomis" : "Anatomical Satchel Side"}</FieldCaption>
            <select
              value={actorSatchel}
              onChange={(e) => {
                const side = e.target.value as "right" | "left" | "none";
                setActorSatchel(side);
                setBlocking((prev) => ({
                  ...prev,
                  actors: prev.actors.map((a, idx) => (idx === 0 ? { ...a, satchelSide: side } : a)),
                }));
              }}
            >
              <option value="right">{isId ? "Bahu/Pinggul Kanan" : "Anatomical Right"}</option>
              <option value="left">{isId ? "Bahu/Pinggul Kiri" : "Anatomical Left"}</option>
              <option value="none">{isId ? "Tanpa Tas" : "None"}</option>
            </select>
          </label>
          {(tool === "landmark" || tool === "blocker") && (
            <label>
              <FieldCaption>{isId ? "Nama Landmark Baru" : "New Landmark Name"}</FieldCaption>
              <input
                value={newLandmarkName}
                maxLength={60}
                onChange={(e) => setNewLandmarkName(e.target.value)}
                placeholder={isId ? "mis. Gerbang Batu, Menara" : "e.g. Stone Arch, Watchtower"}
              />
            </label>
          )}
        </div>

        <canvas
          ref={canvasRef}
          width={CANVAS_W}
          height={CANVAS_H}
          className={toolCss.spatialCanvas}
          onPointerDown={handleCanvasClick}
        />

        <div style={{ display: "grid", gap: 4, fontSize: 12, padding: "8px 10px", borderRadius: 8, background: "rgba(255,255,255,0.03)", border: "1px solid var(--border)" }}>
          <div>
            <strong>{isId ? "TERLIHAT di Frame:" : "VISIBLE in Frame:"}</strong>{" "}
            {analysis.visibleLandmarks.length > 0
              ? analysis.visibleLandmarks.map((l) => `${l.name} (${l.framePosition}, ${l.depthBand})`).join(" · ")
              : (isId ? "Tidak ada" : "None")}
          </div>
          <div>
            <strong>{isId ? "DI LUAR LAYAR (Dilarang Muncul):" : "OFF-SCREEN / BEHIND CAMERA (Excluded):"}</strong>{" "}
            {analysis.offScreenLandmarks.length > 0
              ? analysis.offScreenLandmarks.map((l) => l.name).join(", ")
              : (isId ? "Tidak ada" : "None")}
          </div>
          {analysis.anatomicalHints[0] && (
            <div>
              <strong>{isId ? "Kunci Kiri/Kanan Anatomis:" : "Anatomical Screen Lock:"}</strong>{" "}
              {analysis.anatomicalHints[0].directive}
            </div>
          )}
          {analysis.occlusionRisks.length > 0 && (
            <div style={{ color: "#cf7463" }}>
              <strong>{isId ? "Peringatan Okulasi Foreground:" : "Foreground Occlusion Warning:"}</strong>{" "}
              {`${analysis.occlusionRisks[0]!.occluderName} -> ${analysis.occlusionRisks[0]!.actorName}`}
            </div>
          )}
        </div>

        <div className={dialogStyles.actions}>
          <button type="button" className={css.btn} onClick={onClose}>
            {isId ? "Tutup" : "Close"}
          </button>
          <button type="button" className={css.btn} disabled={uploading} onClick={() => void saveMapToLibrary()}>
            {uploading
              ? (isId ? "Menyimpan PNG..." : "Saving PNG...")
              : (isId ? "Ekspor PNG ke Library (0 cr)" : "Export PNG to Library (0 cr)")}
          </button>
          {shotId && (
            <button type="button" className={css.primary} disabled={savingDb} onClick={() => void saveStageToDb()}>
              {savingDb
                ? (isId ? "Menyimpan..." : "Saving...")
                : (isId ? "Simpan Panggung & Blocking (0 cr)" : "Save Stage & Blocking (0 cr)")}
            </button>
          )}
        </div>
      </div>
    </StudioActionDialog>
  );
}
