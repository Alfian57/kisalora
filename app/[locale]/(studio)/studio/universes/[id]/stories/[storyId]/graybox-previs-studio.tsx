"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import css from "../../production.module.css";

type MotionPreset = "orbit" | "dolly" | "push_in" | "handheld_chase";

export function GrayboxPrevisStudio({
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
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [preset, setPreset] = useState<MotionPreset>("orbit");
  const [handheldGrit, setHandheldGrit] = useState(true);
  const [gyroEnabled, setGyroEnabled] = useState(false);
  const [actorSpacing, setActorSpacing] = useState(2.2);
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);

  const presetRef = useRef<MotionPreset>(preset);
  const gritRef = useRef(handheldGrit);
  const spacingRef = useRef(actorSpacing);
  const gyroOffsetRef = useRef({ yaw: 0, pitch: 0 });

  useEffect(() => {
    presetRef.current = preset;
    gritRef.current = handheldGrit;
    spacingRef.current = actorSpacing;
  }, [preset, handheldGrit, actorSpacing]);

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

      // Spatial anchor block (center landmark)
      const anchor = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.1, 1.0), anchorMat);
      anchor.position.set(0, 0.55, 0);
      scene.add(anchor);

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
        const t = ((now - startTime) / 1000) % 4;
        const p = t / 4;
        const sp = spacingRef.current;
        actorA.position.set(-sp * 0.5, 0, 0.4);
        actorB.position.set(sp * 0.5, 0, -0.35);

        const mode = presetRef.current;
        if (mode === "orbit") {
          const angle = -Math.PI * 0.35 + p * Math.PI * 0.7;
          camera.position.set(Math.sin(angle) * 6.5, 2.1, Math.cos(angle) * 6.5);
        } else if (mode === "dolly") {
          camera.position.set(-4.0 + p * 8.0, 1.8, 5.4);
        } else if (mode === "push_in") {
          camera.position.set(0.4, 1.75, 7.2 - p * 3.8);
        } else {
          camera.position.set(-2.5 + p * 5.0, 1.65 + Math.sin(p * Math.PI) * 0.35, 5.8 - p * 2.0);
        }

        if (gritRef.current) {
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
  }, [open]);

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

  return (
    <WorkspaceDialog
      ref={dialogRef}
      size="xl"
      title={isId ? "Pure Gray-Box 3D Previs Studio (Anti-CGI Gliding)" : "Pure Gray-Box 3D Previs Studio (Anti-CGI Gliding)"}
      onClose={onClose}
    >
      <div style={{ display: "grid", gap: 10 }}>
        <small style={{ color: "#8EC4A0" }}>
          {isId
            ? "Balok murni abu-abu #808080 tanpa garis warna agar tidak merusak tekstur output video AI. Rekam 4 detik sebagai input gerak kamera."
            : "Pure matte #808080 gray primitives with zero colored gizmos so texture never bleeds into AI video output. Record 4s as camera-motion input."}
        </small>

        <div ref={hostRef} style={{ width: "100%", aspectRatio: "16 / 9", background: "#808080", borderRadius: 8 }} />

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", fontSize: 12.5 }}>
          <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
            <span>{isId ? "Jalur Kamera:" : "Camera Path:"}</span>
            <select value={preset} onChange={(e) => setPreset(e.target.value as MotionPreset)}>
              <option value="orbit">{isId ? "Orbit 120°" : "120° Orbit"}</option>
              <option value="dolly">{isId ? "Lateral Dolly" : "Lateral Dolly"}</option>
              <option value="push_in">{isId ? "Dramatic Push-In" : "Dramatic Push-In"}</option>
              <option value="handheld_chase">{isId ? "Handheld Tracking" : "Handheld Tracking"}</option>
            </select>
          </label>
          <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" checked={handheldGrit} onChange={(e) => setHandheldGrit(e.target.checked)} />
            <span>{isId ? "Handheld Grit (Getaran Alami)" : "Handheld Grit (Natural Shake)"}</span>
          </label>
          <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" checked={gyroEnabled} onChange={(e) => setGyroEnabled(e.target.checked)} />
            <span>{isId ? "Giroskop HP" : "Mobile Gyroscope"}</span>
          </label>
          <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
            <span>{isId ? "Jarak Aktor" : "Actor Spacing"}</span>
            <input type="range" min={1.2} max={4.5} step={0.2} value={actorSpacing} onChange={(e) => setActorSpacing(Number(e.target.value))} />
          </label>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className={css.btn} onClick={onClose}>
            {isId ? "Tutup" : "Close"}
          </button>
          <button type="button" className={css.primary} disabled={recording || uploading} onClick={() => void recordAndUploadPrevis()}>
            {recording
              ? (isId ? "Merekam 4 detik..." : "Recording 4s...")
              : uploading
                ? (isId ? "Mengunggah..." : "Uploading...")
                : (isId ? "Rekam 4d & Simpan ke Media Library (0 cr)" : "Record 4s & Save to Library (0 cr)")}
          </button>
        </div>
      </div>
    </WorkspaceDialog>
  );
}
