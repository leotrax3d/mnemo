import type { SubjectDto, SubjectStructure } from "@mnemo/core";
import { expect, test } from "@playwright/test";

test.skip(process.env.MNEMO_SUBJECT_LAYOUT !== "1", "Requires the opted-in subject layout");

test("create the first group and subject, then organize the sidebar on desktop and phone", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  const setup = page.getByRole("dialog", { name: "Set up Mnemo" });
  await expect(setup).toBeVisible();
  for (let i = 0; i < 5; i++)
    await setup.getByRole("button", { name: "Next", exact: true }).click();
  await expect(setup.getByRole("heading", { name: "Create your first subject" })).toBeVisible();
  await expect(setup.getByLabel("Group name")).toHaveValue("");
  await expect(setup.getByLabel("Subject name")).toHaveValue("");
  await setup.getByLabel("Group name").fill("Sciences");
  await setup.getByLabel("Subject name").fill("Biology");
  await setup.getByRole("button", { name: "Create subject" }).click();
  await setup.getByRole("button", { name: "Start learning" }).click();
  await expect(setup).toBeHidden();

  const tree = page.getByRole("navigation", { name: "Subjects", exact: true });
  const biology = tree.getByRole("button", { name: "Biology", exact: true });
  await expect(biology).toBeVisible();
  await expect(tree.getByRole("button", { name: "New chat in Biology" })).toBeVisible();

  await tree.getByRole("button", { name: "New group" }).click();
  const addGroup = page.getByRole("dialog", { name: "New group" });
  await addGroup.getByLabel("Group name").fill("Life sciences");
  await addGroup.getByRole("button", { name: "Create group" }).click();
  await expect(addGroup).toBeHidden();
  const destination = tree.getByRole("button", { name: "Life sciences", exact: true });
  await expect(destination).toBeVisible();
  await biology.locator("..").dragTo(destination);
  const subjectData = async () =>
    (await (await page.request.get("/api/subjects")).json()) as SubjectDto[];
  const structureData = async () =>
    (await (await page.request.get("/api/subject-structure")).json()) as SubjectStructure;
  const groups = (await structureData()).groups;
  const firstGroup = groups.find(({ name }) => name === "Sciences");
  const secondGroup = groups.find(({ name }) => name === "Life sciences");
  if (!firstGroup || !secondGroup) throw new Error("Expected both subject groups");
  await expect.poll(async () => (await subjectData())[0]?.groupId).toBe(secondGroup.id);
  await tree.getByRole("button", { name: "Actions for Biology" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await tree.getByRole("textbox", { name: "Rename" }).fill("Cell biology");
  await tree.getByRole("textbox", { name: "Rename" }).press("Enter");
  await expect(tree.getByRole("button", { name: "Cell biology", exact: true })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await expect(tree.getByRole("button", { name: "Cell biology", exact: true })).toBeVisible();
  await tree.getByRole("button", { name: "Actions for Cell biology" }).click();
  await page.getByRole("menuitem", { name: "Move" }).click();
  const move = page.getByRole("dialog", { name: "Move Cell biology" });
  await move.getByLabel("Group", { exact: true }).selectOption(firstGroup.id);
  await move.getByRole("button", { name: "Move", exact: true }).click();
  await expect(move).toBeHidden();
  await expect.poll(async () => (await subjectData())[0]?.groupId).toBe(firstGroup.id);
  expect(errors).toEqual([]);
});
