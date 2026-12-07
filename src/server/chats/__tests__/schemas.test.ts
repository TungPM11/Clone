import { describe, expect, it } from "vitest";
import * as schemas from "../schemas";

describe("prompt body schemas", () => {
  it.each([
    ["createChatBodySchema", schemas.createChatBodySchema],
    ["sendMessageBodySchema", schemas.sendMessageBodySchema],
  ])("%s has no modelConfiguration and drops one if sent", (_name, schema) => {
    expect(Object.keys(schema.shape).sort()).toEqual([
      "attachments",
      "message",
    ]);
    const parsed = schema.parse({
      message: " Hi ",
      modelConfiguration: { modelId: "anything", imageGenerations: true },
    });
    expect(parsed).toEqual({ message: "Hi" });
  });

  it("updateChatBodySchema only edits the title", () => {
    expect(Object.keys(schemas.updateChatBodySchema.shape)).toEqual(["title"]);
  });

  it("no longer exports the v0 model or disabled-route schemas", () => {
    expect(Object.keys(schemas).sort()).toEqual([
      "chatIdSchema",
      "chatProjectBodySchema",
      "createChatBodySchema",
      "messageIdSchema",
      "projectBodySchema",
      "projectIdSchema",
      "sendMessageBodySchema",
      "updateChatBodySchema",
      "updateFilesBodySchema",
      "visualEditBodySchema",
    ]);
  });
});
