"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import dialogStyles from "@/app/dialog.module.css";
import controls from "./graybox-previs.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { ShotSpatialBlocking, SpatialStageLayout } from "@/modules/story/spatial-math";

type MotionPreset = "orbit" | "dolly" | "push_in" | "handheld_chase" | "manual_still";

const LENS_FOV_MAP: Record<string, number> = {
  "24mm": 64,
  "35mm": 48,
  "50mm": 36,
  "85mm": 24,
  "135mm": 16,
};

export function GrayboxPrevisStudio({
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
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [preset, setPreset] = useState<MotionPreset>("orbit");
  const [lensMm, setLensMm] = useState<"24mm" | "35mm" | "50mm" | "85mm" | "135mm">("35mm");
  const [manualYaw, setManualYaw] = useState(0);
  const [manualHeight, setManualHeight] = useState(1.8);
  const [manualDist, setManualDist] = useState(6.5);
  const [handheldGrit, setHandheldGrit] = useState(true);
  const [gyroEnabled, setGyroEnabled] = useState(false);
  const [actorSpacing, setActorSpacing] = useState(2.2);
  const [stageLayout, setStageLayout] = useState<SpatialStageLayout | null>(null);
  const [shotBlocking, setShotBlocking] = useState<ShotSpatialBlocking | null>(null);
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);

  const presetRef = useRef<MotionPreset>(preset);
  const lensRef = useRef(lensMm);
  const manualRef = useRef({ yaw: manualYaw, height: manualHeight, dist: manualDist });
  const gritRef = useRef(handheldGrit);
  const spacingRef = useRef(actorSpacing);
  const gyroOffsetRef = useRef({ yaw: 0, pitch: 0 });

  useEffect(() => {
    presetRef.current = preset;
    lensRef.current = lensMm;
    manualRef.current = { yaw: manualYaw, height: manualHeight, dist: manualDist };
    gritRef.current = handheldGrit;
    spacingRef.current = actorSpacing;
  }, [preset, lensMm, manualYaw, manualHeight, manualDist, handheldGrit, actorSpacing]);

  useEffect(() => {
    if (!open || !shotId) return;
    let active = true;
    fetch(`/api/v1/shots/${encodeURIComponent(shotId)}/spatial-stage`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { data?: { spatialStage?: SpatialStageLayout | null; spatialBlocking?: ShotSpatialBlocking | null } } | null) => {
        if (!active || !json?.data) return;
        setStageLayout(json.data.spatialStage ?? null);
        setShotBlocking(json.data.spatialBlocking ?? null);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [open, shotId]);

  useEffect(() => {
    if (!open || !gyroEnabled) return;
    function onOrient(ev: DeviceOrientationEvent) {
      const beta = typeof ev.beta === "number" ? ev.beta : 0;
      const gamma = typeof ev.gamma === "number" ? ev.gamma : 0;
      gyroOffsetRef.current = {
        yaw: Math.max(-0.5, Math.min(0.5, (gamma / 90) * 0.5)),
        pitch: Math.max(-0.35, Math.min(0.35, ((beta - 45) / 90) * 0.35)),
      };
    }
    window.addEventListener("deviceorientation", onOrient);
    return () => window.removeEventListener("deviceorientation", onOrient);
  }, [open, gyroEnabled]);

  useEffect(() => {
    if (!open) return;
    let disposed = false;
    let rafId = 0;
    let cleanup: (() => void) | null = null;

    async function mountThree() {
      const THREE = await import("three");
      if (disposed || !hostRef.current) return;

      const width = 640;
      const height = 360;
      const scene = new THREE.Scene();
      // Pure matte #808080 gray background — ZERO colored lines/gizmos
      scene.background = new THREE.Color(0x808080);

      const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
      const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      renderer.setSize(width, height, false);
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "auto";
      renderer.domElement.style.borderRadius = "8px";

      hostRef.current.innerHTML = "";
      hostRef.current.appendChild(renderer.domElement);
      canvasRef.current = renderer.domElement;

      const ambient = new THREE.AmbientLight(0xffffff, 0.55);
      scene.add(ambient);
      const keyLight = new THREE.DirectionalLight(0xffffff, 0.95);
      keyLight.position.set(5, 8, 6);
      scene.add(keyLight);

      const matteGray = new THREE.MeshLambertMaterial({ color: 0x808080 });
      const groundMat = new THREE.MeshLambertMaterial({ color: 0x737373 });
      const anchorMat = new THREE.MeshLambertMaterial({ color: 0x8d8d8d });

      // Matte gray ground plane
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), groundMat);
      ground.rotation.x = -Math.PI / 2;
      scene.add(ground);

      // Build matte #808080 architectural blocks from persistent spatialStage landmarks if available
      if (stageLayout && stageLayout.landmarks.length > 0) {
        const scaleX = (stageLayout.widthMeters ?? 30) / 100;
        const scaleZ = (stageLayout.depthMeters ?? 30) / 100;
        for (const lm of stageLayout.landmarks) {
          const w = Math.max(0.6, lm.width * scaleX);
          const d = Math.max(0.6, lm.depth * scaleZ);
          const h = Math.max(0.6, Math.min(12, lm.height));
          const geom = lm.blocksCamera
            ? new THREE.CylinderGeometry(w * 0.45, w * 0.5, h, 14)
            : new THREE.BoxGeometry(w, h, d);
          const mesh = new THREE.Mesh(geom, anchorMat);
          mesh.position.set((lm.x - 50) * scaleX, h / 2, (lm.y - 50) * scaleZ);
          scene.add(mesh);
        }
      } else {
        // Default spatial anchor block (center landmark)
        const anchor = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.1, 1.0), anchorMat);
        anchor.position.set(0, 0.55, 0);
        scene.add(anchor);
      }

      // Pure gray actor blocks (body + head)
      const actorA = new THREE.Group();
      const bodyA = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 1.35, 14), matteGray);
      bodyA.position.y = 0.68;
      const headA = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 14), matteGray);
      headA.position.y = 1.56;
      actorA.add(bodyA, headA);
      scene.add(actorA);

      const actorB = new THREE.Group();
      const bodyB = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 1.35, 14), matteGray);
      bodyB.position.y = 0.68;
      const headB = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 14), matteGray);
      headB.position.y = 1.56;
      actorB.add(bodyB, headB);
      scene.add(actorB);

      const startTime = performance.now();
      function animate(now: number) {
        if (disposed) return;
        const targetFov = LENS_FOV_MAP[lensRef.current] ?? 45;
        if (camera.fov !== targetFov) {
          camera.fov = targetFov;
          camera.updateProjectionMatrix();
        }
        const t = ((now - startTime) / 1000) % 4;
        const p = t / 4;
        const sp = spacingRef.current;
        if (shotBlocking?.actors?.[0] && stageLayout) {
          const sx = (stageLayout.widthMeters ?? 30) / 100;
          const sz = (stageLayout.depthMeters ?? 30) / 100;
          actorA.position.set((shotBlocking.actors[0].x - 50) * sx, 0, (shotBlocking.actors[0].y - 50) * sz);
          actorB.visible = Boolean(shotBlocking.actors[1]);
          if (shotBlocking.actors[1]) {
            actorB.position.set((shotBlocking.actors[1].x - 50) * sx, 0, (shotBlocking.actors[1].y - 50) * sz);
          }
        } else {
          actorA.position.set(-sp * 0.5, 0, 0.4);
          actorB.visible = true;
          actorB.position.set(sp * 0.5, 0, -0.35);
        }

        const mode = presetRef.current;
        if (mode === "manual_still") {
          const rad = (manualRef.current.yaw * Math.PI) / 180;
          camera.position.set(
            Math.sin(rad) * manualRef.current.dist,
            manualRef.current.height,
            Math.cos(rad) * manualRef.current.dist,
          );
        } else if (mode === "orbit") {
          const angle = -Math.PI * 0.35 + p * Math.PI * 0.7;
          camera.position.set(Math.sin(angle) * 6.5, 2.1, Math.cos(angle) * 6.5);
        } else if (mode === "dolly") {
          camera.position.set(-4.0 + p * 8.0, 1.8, 5.4);
        } else if (mode === "push_in") {
          camera.position.set(0.4, 1.75, 7.2 - p * 3.8);
        } else {
          camera.position.set(-2.5 + p * 5.0, 1.65 + Math.sin(p * Math.PI) * 0.35, 5.8 - p * 2.0);
        }

        if (gritRef.current && mode !== "manual_still") {
          camera.position.x += Math.sin(now * 0.011) * 0.06;
          camera.position.y += Math.cos(now * 0.017) * 0.05;
        }
        camera.position.x += gyroOffsetRef.current.yaw * 1.5;
        camera.position.y += gyroOffsetRef.current.pitch * 1.2;
        camera.lookAt(0, 1.15, 0);

        renderer.render(scene, camera);
        rafId = window.requestAnimationFrame(animate);
      }

      rafId = window.requestAnimationFrame(animate);
      cleanup = () => {
        window.cancelAnimationFrame(rafId);
        renderer.dispose();
        matteGray.dispose();
        groundMat.dispose();
        anchorMat.dispose();
      };
    }

    void mountThree();
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [open, stageLayout, shotBlocking]);

  async function exportGeometryStillPng() {
    const canvas = canvasRef.current;
    if (!canvas || recording || uploading) return;
    setUploading(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("PNG export failed");
      const form = new FormData();
      form.append("file", new File([blob], `graybox-geometry-${Date.now()}.png`, { type: "image/png" }));
      form.append("title", `3D Gray-Box Still (${lensMm} · ${preset})`);
      form.append("folder", "Blocking & Previs");
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/uploads`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal menyimpan still geometri 3D." : "Failed to save 3D geometry still.");
        return;
      }
      notifySuccess(
        isId
          ? "Still Geometri 3D 16:9 (#808080) tersimpan di Media Library (0 kredit)! Gunakan sebagai panduan struktur keyframe."
          : "16:9 3D Geometry Still (#808080) saved to Media Library (0 credits)! Use as keyframe structural guide.",
      );
      router.refresh();
      onClose();
    } catch {
      notifyError(isId ? "Gagal mengekspor PNG 3D." : "Failed to export 3D PNG.");
    } finally {
      setUploading(false);
    }
  }

  async function recordAndUploadPrevis() {
    const canvas = canvasRef.current;
    if (!canvas || recording || uploading) return;
    if (typeof MediaRecorder === "undefined" || typeof canvas.captureStream !== "function") {
      notifyError(isId ? "Browser tidak mendukung perekaman video canvas." : "Browser does not support canvas video recording.");
      return;
    }

    setRecording(true);
    try {
      const stream = canvas.captureStream(24);
      const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
        ? "video/webm;codecs=vp9"
        : "video/webm";
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      const donePromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
      });
      recorder.start();
      await new Promise((r) => window.setTimeout(r, 4000));
      recorder.stop();
      const blob = await donePromise;
      setRecording(false);
      setUploading(true);

      const form = new FormData();
      form.append("file", new File([blob], `graybox-previs-${Date.now()}.webm`, { type: "video/webm" }));
      form.append("title", `Gray-Box 3D Previs (${preset})`);
      form.append("folder", "Blocking & Previs");

      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/media?type=video`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal mengunggah Previs 3D ke Media Library." : "Failed to upload 3D Previs to Media Library.");
        return;
      }
      notifySuccess(
        isId
          ? "Previs 3D Gray-Box (4d, murni #808080) tersimpan di Media Library! Gunakan sebagai video reference HappyWan."
          : "Pure Gray-Box 3D Previs (4s, #808080) saved to Media Library! Attach as a HappyWan video reference.",
      );
      router.refresh();
      onClose();
    } catch {
      notifyError(isId ? "Gagal merekam Previs 3D." : "Failed to record 3D Previs.");
    } finally {
      setRecording(false);
      setUploading(false);
    }
  }

  const busy = recording || uploading;
  return (
    <StudioActionDialog
      open={open}
      size="xl"
      title={isId ? "Pratinjau gerak kamera 3D" : "3D Camera Motion Previs"}
      description={isId ? "Rekam 4 detik dari adegan abu-abu sebagai referensi gerak kamera untuk video AI." : "Record 4 seconds of the gray scene as a camera motion reference for AI video."}
      busy={busy}
      onClose={onClose}
    >
      <div className={controls.body}>
        <div ref={hostRef} className={controls.stage} />
        <div className={`${workspace.form} ${controls.controls}`}>
          <label>
            <FieldCaption>{isId ? "Jalur kamera" : "Camera path"}</FieldCaption>
            <select value={preset} disabled={busy} onChange={(e) => setPreset(e.target.value as MotionPreset)}>
              <option value="orbit">{isId ? "Orbit 120°" : "120° Orbit"}</option>
              <option value="dolly">{isId ? "Gerak menyamping" : "Lateral dolly"}</option>
              <option value="push_in">{isId ? "Gerak mendekat" : "Push in"}</option>
              <option value="handheld_chase">{isId ? "Mengikuti subjek" : "Handheld tracking"}</option>
              <option value="manual_still">{isId ? "Kamera Bebas (Still 3D)" : "Free Camera (3D Still)"}</option>
            </select>
          </label>
          <label>
            <FieldCaption>{isId ? "Lensa (FOV)" : "Focal Length (FOV)"}</FieldCaption>
            <select value={lensMm} disabled={busy} onChange={(e) => setLensMm(e.target.value as typeof lensMm)}>
              <option value="24mm">24mm (Wide)</option>
              <option value="35mm">35mm (Cinema)</option>
              <option value="50mm">50mm (Natural)</option>
              <option value="85mm">85mm (Portrait)</option>
              <option value="135mm">135mm (Telephoto)</option>
            </select>
          </label>
          {preset === "manual_still" && (
            <>
              <label className={controls.range}>
                <span>{isId ? "Sudut Orbit" : "Orbit Angle"} <strong>{`${manualYaw}°`}</strong></span>
                <input type="range" min={-180} max={180} step={5} value={manualYaw} disabled={busy} onChange={(e) => setManualYaw(Number(e.target.value))} />
              </label>
              <label className={controls.range}>
                <span>{isId ? "Tinggi Kamera" : "Camera Height"} <strong>{`${manualHeight.toFixed(1)}m`}</strong></span>
                <input type="range" min={0.5} max={8} step={0.2} value={manualHeight} disabled={busy} onChange={(e) => setManualHeight(Number(e.target.value))} />
              </label>
              <label className={controls.range}>
                <span>{isId ? "Jarak Kamera" : "Camera Distance"} <strong>{`${manualDist.toFixed(1)}m`}</strong></span>
                <input type="range" min={2.5} max={16} step={0.5} value={manualDist} disabled={busy} onChange={(e) => setManualDist(Number(e.target.value))} />
              </label>
            </>
          )}
          <label className={controls.range}>
            <span>{isId ? "Jarak aktor" : "Actor spacing"} <strong>{actorSpacing.toFixed(1)}</strong></span>
            <input type="range" min={1.2} max={4.5} step={0.2} value={actorSpacing} disabled={busy} onChange={(e) => setActorSpacing(Number(e.target.value))} />
          </label>
          <label className={workspace.checkRow}>
            <input type="checkbox" checked={handheldGrit} disabled={busy} onChange={(e) => setHandheldGrit(e.target.checked)} />
            <span>{isId ? "Getaran kamera alami" : "Natural camera shake"}</span>
          </label>
          <label className={workspace.checkRow}>
            <input type="checkbox" checked={gyroEnabled} disabled={busy} onChange={(e) => setGyroEnabled(e.target.checked)} />
            <span>{isId ? "Giroskop ponsel" : "Mobile gyroscope"}</span>
          </label>
        </div>
        <div className={dialogStyles.actions}>
          <button type="button" className={workspace.secondary} disabled={busy} onClick={onClose}>{isId ? "Tutup" : "Close"}</button>
          <button type="button" className={workspace.secondary} disabled={busy} onClick={() => void exportGeometryStillPng()}>
            <Icon name="image" size={15} />
            {isId ? "Ekspor Still 3D PNG (0 cr)" : "Export 3D Geometry Still (0 cr)"}
          </button>
          <button type="button" className={workspace.primary} disabled={busy} onClick={() => void recordAndUploadPrevis()}>
            <Icon name="video" size={15} />
            {recording ? (isId ? "Merekam…" : "Recording…") : uploading ? (isId ? "Mengunggah…" : "Uploading…") : (isId ? "Rekam WebM (0 kredit)" : "Record WebM (0 credits)")}
          </button>
        </div>
      </div>
    </StudioActionDialog>
  );
}
