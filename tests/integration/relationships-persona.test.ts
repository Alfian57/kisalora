import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { characterRelationships, mockSubscriptions, plans, universeMembers } from "@/db/schema";
import { approveCharacter, createCharacter, listReferences } from "@/modules/story/references";
import {
  createCharacterRelationship,
  deleteCharacterRelationship,
  listCharacterRelationships,
  saveRelationshipGraphLayout,
  updateCharacterPersona,
  updateCharacterRelationship,
} from "@/modules/story/relationships";
import { createStory } from "@/modules/story/service";
import { deleteUniverse } from "@/modules/universe/service";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("character relationship graph and detailed persona with PostgreSQL", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("supports full relationship CRUD, story moments, layout persistence, validation, and cascade deletion", async () => {
    const { account: owner, project } = await fixture(setup.db);
    const outsider = await fixture(setup.db);

    const [starter] = await setup.db.select().from(plans).where(eq(plans.code, "starter"));
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: owner.id,
      planId: starter.id,
      periodStart: new Date(Date.now() - 60_000),
      periodEnd: new Date(Date.now() + 600_000),
    });

    const father = await createCharacter(owner.id, project.id, {
      name: "Bram",
      identity: "Former archivist",
      appearance: "",
      imageId: null,
      profile: {},
    });
    const child = await createCharacter(owner.id, project.id, {
      name: "Elara",
      identity: "Young cartographer",
      appearance: "",
      imageId: null,
      profile: {},
    });
    const foreignCharacter = await createCharacter(outsider.account.id, outsider.project.id, {
      name: "Stranger",
      identity: "From another universe",
      appearance: "",
      imageId: null,
      profile: {},
    });
    const episode = await createStory(owner.id, project.id, { title: "Chapter One", synopsis: "" });

    // Reject self-link
    await expect(createCharacterRelationship(owner.id, project.id, {
      sourceCharacterId: father.id,
      targetCharacterId: father.id,
      label: "Diri sendiri",
      reverseLabel: "",
      category: "other",
      direction: "mutual",
      status: "active",
      strength: 3,
      description: "",
      storyLinks: [],
    })).rejects.toMatchObject({ status: 422, code: "INVALID_REFERENCE" });

    // Reject cross-universe target character
    await expect(createCharacterRelationship(owner.id, project.id, {
      sourceCharacterId: father.id,
      targetCharacterId: foreignCharacter.id,
      label: "Ayah",
      reverseLabel: "",
      category: "family",
      direction: "mutual",
      status: "active",
      strength: 5,
      description: "",
      storyLinks: [],
    })).rejects.toMatchObject({ status: 422, code: "INVALID_REFERENCE" });

    // Create rich relationship
    const created = await createCharacterRelationship(owner.id, project.id, {
      sourceCharacterId: father.id,
      targetCharacterId: child.id,
      label: "Ayah",
      reverseLabel: "Anak Angkat",
      category: "family",
      direction: "mutual",
      status: "active",
      strength: 5,
      description: "Bram mengangkat Elara sebagai anak setelah tragedi di perpustakaan tua.",
      storyLinks: [{ storyId: episode.id, moment: "Bram menyerahkan kompas warisan kepada Elara." }],
    });
    expect(created).toMatchObject({
      label: "Ayah",
      reverseLabel: "Anak Angkat",
      category: "family",
      direction: "mutual",
      status: "active",
      strength: 5,
      revision: 1,
    });

    const list = await listCharacterRelationships(owner.id, project.id);
    expect(list).toHaveLength(1);
    expect(list[0]?.storyLinks).toEqual([{ storyId: episode.id, moment: "Bram menyerahkan kompas warisan kepada Elara." }]);

    // Update relationship and enforce optimistic revision
    const updated = await updateCharacterRelationship(owner.id, project.id, created.id, {
      revision: 1,
      status: "strained",
      description: "Rahasia masa lalu Bram mulai merenggangkan kepercayaan mereka.",
    });
    expect(updated.revision).toBe(2);
    expect(updated.status).toBe("strained");

    await expect(updateCharacterRelationship(owner.id, project.id, created.id, {
      revision: 1,
      label: "Stale",
    })).rejects.toMatchObject({ status: 409, code: "REVISION_CONFLICT" });

    // Persist node drag-and-drop coordinates
    await saveRelationshipGraphLayout(owner.id, project.id, {
      positions: [
        { characterId: father.id, x: 180, y: 240 },
        { characterId: child.id, x: 520, y: 260 },
      ],
    });
    const refs = await listReferences(owner.id, project.id);
    expect(refs.characters.find((c) => c.id === father.id)).toMatchObject({ graphX: 180, graphY: 240 });
    expect(refs.characters.find((c) => c.id === child.id)).toMatchObject({ graphX: 520, graphY: 260 });

    // Reject layout update referencing character outside universe
    await expect(saveRelationshipGraphLayout(owner.id, project.id, {
      positions: [{ characterId: foreignCharacter.id, x: 10, y: 20 }],
    })).rejects.toMatchObject({ status: 422, code: "INVALID_REFERENCE" });

    // Delete single relationship
    await deleteCharacterRelationship(owner.id, project.id, created.id);
    expect(await listCharacterRelationships(owner.id, project.id)).toHaveLength(0);

    // Verify cascade cleanup when deleting universe
    const recreated = await createCharacterRelationship(owner.id, project.id, {
      sourceCharacterId: father.id,
      targetCharacterId: child.id,
      label: "Mentor",
      reverseLabel: "Murid",
      category: "mentor",
      direction: "oneWay",
      status: "active",
      strength: 4,
      description: "Melatih navigasi peta kuno.",
      storyLinks: [],
    });
    await deleteUniverse(owner.id, project.id);
    const remaining = await setup.db.select().from(characterRelationships)
      .where(eq(characterRelationships.id, recreated.id));
    expect(remaining).toHaveLength(0);
  });

  it("allows editing detailed character persona anytime even after visual approval and enforces collaborator roles", async () => {
    const { account: owner, project } = await fixture(setup.db);
    const editor = await fixture(setup.db);
    const reviewer = await fixture(setup.db);

    const [starter] = await setup.db.select().from(plans).where(eq(plans.code, "starter"));
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: owner.id,
      planId: starter.id,
      periodStart: new Date(Date.now() - 60_000),
      periodEnd: new Date(Date.now() + 600_000),
    });

    await setup.db.insert(universeMembers).values([
      { universeId: project.id, userId: editor.account.id, role: "editor", invitedBy: owner.id },
      { universeId: project.id, userId: reviewer.account.id, role: "reviewer", invitedBy: owner.id },
    ]);

    const hero = await createCharacter(owner.id, project.id, {
      name: "Sora",
      identity: "Quiet watchmaker",
      appearance: "Long green coat",
      imageId: null,
      profile: { role: "Protagonist" },
    });
    const episode = await createStory(owner.id, project.id, { title: "Clocktower", synopsis: "" });

    // Approve visual version — persona must still remain editable!
    await approveCharacter(owner.id, hero.versionId, hero.revision);

    // Reviewer cannot mutate persona
    await expect(updateCharacterPersona(reviewer.account.id, hero.id, {
      revision: 1,
      persona: {
        archetype: "Watcher",
        summary: "",
        motto: "",
        coreValues: [],
        strengths: [],
        flaws: [],
        quirks: [],
        motivations: "",
        goals: "",
        fears: "",
        internalConflict: "",
        greatestSecret: "",
        speechStyle: "",
        voiceTone: "",
        backstory: "",
        arcs: [],
      },
    })).rejects.toMatchObject({ status: 404 });

    // Editor can update detailed persona on an approved character
    const saved = await updateCharacterPersona(editor.account.id, hero.id, {
      revision: 1,
      persona: {
        archetype: "Penjaga Enggan",
        summary: "Terlihat dingin di luar, namun rela berkorban diam-diam untuk keluarganya.",
        motto: "Waktu tidak pernah lupa, manusia yang memilih melupakan.",
        coreValues: ["Kesetiaan", "Kejujuran"],
        strengths: ["Analitis", "Sabar"],
        flaws: ["Sulit percaya", "Memendam rasa bersalah"],
        quirks: ["Memutar kunci jam saat cemas"],
        spectrum: {
          introvertExtrovert: 25,
          rationalEmotional: 30,
          cautiousImpulsive: 20,
          altruisticSelfish: 15,
          lawfulRebellious: 65,
        },
        motivations: "Melindungi adiknya dari sindikat arsip terlarang.",
        goals: "Memulihkan jam menara kota.",
        fears: "Kehilangan orang terakhir yang ia percaya.",
        internalConflict: "Memilih antara kebenaran sejarah atau keselamatan keluarga.",
        greatestSecret: "Ia pernah menukar cetak biru menara demi obat adiknya.",
        speechStyle: "Kalimat pendek, presisi, jarang meninggikan suara.",
        voiceTone: "Rendah, tenang, sedikit serak.",
        backstory: "Dibesarakan oleh ayah angkat seorang pembuat jam di distrik utara.",
        arcs: [{
          storyId: episode.id,
          startingState: "Menutup diri dari rekan satu tim.",
          turningPoint: "Mengakui rahasia cetak biru di hadapan mentornya.",
          endingState: "Mulai memercayai sekutunya untuk menjaga menara bersama.",
        }],
      },
    });

    expect(saved.personaRevision).toBe(2);
    expect(saved.persona.archetype).toBe("Penjaga Enggan");
    expect(saved.persona.spectrum.introvertExtrovert).toBe(25);
    expect(saved.persona.arcs).toHaveLength(1);

    // Stale revision rejected
    await expect(updateCharacterPersona(owner.id, hero.id, {
      revision: 1,
      persona: saved.persona,
    })).rejects.toMatchObject({ status: 409, code: "REVISION_CONFLICT" });

    // Reviewer can read the updated persona via listReferences
    const refs = await listReferences(reviewer.account.id, project.id);
    const loaded = refs.characters.find((c) => c.id === hero.id);
    expect(loaded?.approvedAt).not.toBeNull();
    expect(loaded?.persona.motto).toBe("Waktu tidak pernah lupa, manusia yang memilih melupakan.");
    expect(loaded?.personaRevision).toBe(2);
  });
});
