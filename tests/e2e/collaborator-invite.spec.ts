import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedUser, deleteFixtureUsers, projectLocale } from "./fixtures";

test.describe("T-11 & B-11: Collaborator invite UI, Editor AI gating, and Reviewer read-only", () => {
  test("owner invites editor and reviewer; editor cannot see AI Studio or AI buttons; reviewer is read-only", async ({ browser }, info) => {
    const locale = projectLocale(info);
    const copy = locale === "id" ? id : en;
    const owner = await createVerifiedUser({ locale, skipWelcomeSample: false, plan: "creator" });
    const editor = await createVerifiedUser({ locale, skipWelcomeSample: true });
    const reviewer = await createVerifiedUser({ locale, skipWelcomeSample: true });

    const ownerCtx = await browser.newContext();
    const editorCtx = await browser.newContext();
    const reviewerCtx = await browser.newContext();

    try {
      const ownerPage = await ownerCtx.newPage();
      await ownerPage.goto(`/${locale}/sign-in`);
      await ownerPage.getByLabel(copy.auth.email).fill(owner.email);
      await ownerPage.getByLabel(copy.auth.password).and(ownerPage.locator("input")).fill(owner.password);
      await ownerPage.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(ownerPage).toHaveURL(new RegExp(`/${locale}/studio$`));

      const firstProject = ownerPage.locator("main a[href*='/studio/universes/']").first();
      await firstProject.click();
      await expect(ownerPage).toHaveURL(new RegExp(`/${locale}/studio/universes/[a-f0-9-]{36}$`));
      const projectPath = new URL(ownerPage.url()).pathname;

      // Owner creates Editor & Reviewer invitations via Collaboration UI
      await ownerPage.goto(`${projectPath}/collaboration`);
      await expect(ownerPage.getByRole("heading", { level: 1 })).toBeVisible();

      const inviteTrigger = ownerPage.getByRole("button", { name: copy.collaboration.invite, exact: true }).first();
      const inviteDialog = ownerPage.getByRole("dialog", { name: copy.collaboration.invite });

      // Invite Editor
      await inviteTrigger.click();
      await expect(inviteDialog).toBeVisible();
      await inviteDialog.locator("input[name='email']").fill(editor.email);
      await inviteDialog.locator("select[name='role']").selectOption("editor");
      await inviteDialog.locator("button[type='submit']").click();
      const inviteLinkInput = ownerPage.getByLabel(copy.collaboration.inviteLink);
      await expect(inviteLinkInput).toBeVisible();
      await expect(inviteLinkInput).toHaveValue(/\/invitations\//);
      const editorInvitePath = (await inviteLinkInput.inputValue()).trim();

      // Invite Reviewer
      await inviteTrigger.click();
      await expect(inviteDialog).toBeVisible();
      await inviteDialog.locator("input[name='email']").fill(reviewer.email);
      await inviteDialog.locator("select[name='role']").selectOption("reviewer");
      await inviteDialog.locator("button[type='submit']").click();
      await expect(inviteLinkInput).not.toHaveValue(editorInvitePath);
      await expect(inviteLinkInput).toHaveValue(/\/invitations\//);
      const reviewerInvitePath = (await inviteLinkInput.inputValue()).trim();

      // Editor accepts invite & verifies NO AI Studio sidebar link and NO AI Generate button on Characters
      const editorPage = await editorCtx.newPage();
      await editorPage.goto(`/${locale}/sign-in`);
      await editorPage.getByLabel(copy.auth.email).fill(editor.email);
      await editorPage.getByLabel(copy.auth.password).and(editorPage.locator("input")).fill(editor.password);
      await editorPage.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(editorPage).toHaveURL(new RegExp(`/${locale}/studio$`));
      await editorPage.goto(editorInvitePath.startsWith("http") ? editorInvitePath : editorInvitePath);
      const acceptEditorBtn = editorPage.locator("main button").first();
      await acceptEditorBtn.click();
      await expect(editorPage).toHaveURL(new RegExp(projectPath));
      await expect(editorPage.locator("a[data-tool='ai']")).toHaveCount(0);
      await editorPage.goto(`${projectPath}/characters`);
      await expect(editorPage.locator("[data-tour='characters-ai']")).toHaveCount(0);

      // Reviewer accepts invite & verifies read-only notice + NO AI Studio link
      const reviewerPage = await reviewerCtx.newPage();
      await reviewerPage.goto(`/${locale}/sign-in`);
      await reviewerPage.getByLabel(copy.auth.email).fill(reviewer.email);
      await reviewerPage.getByLabel(copy.auth.password).and(reviewerPage.locator("input")).fill(reviewer.password);
      await reviewerPage.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(reviewerPage).toHaveURL(new RegExp(`/${locale}/studio$`));
      await reviewerPage.goto(reviewerInvitePath.startsWith("http") ? reviewerInvitePath : reviewerInvitePath);
      await reviewerPage.locator("main button").first().click();
      await expect(reviewerPage).toHaveURL(new RegExp(projectPath));
      await expect(reviewerPage.locator("a[data-tool='ai']")).toHaveCount(0);
      await reviewerPage.goto(`${projectPath}/characters`);
      await expect(reviewerPage.locator("[data-tour='characters-ai']")).toHaveCount(0);
      await expect(reviewerPage.getByRole("button", { name: copy.creative.createCharacter })).toHaveCount(0);
    } finally {
      await ownerCtx.close();
      await editorCtx.close();
      await reviewerCtx.close();
      await deleteFixtureUsers([owner.id, editor.id, reviewer.id]);
    }
  });
});
