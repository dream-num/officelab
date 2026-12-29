import { describe, expect, it } from "vitest";
import { buildServerInstructions } from "../src/gateway/instructions.js";
import { selectTools } from "../src/gateway/tools/registry.js";
import type { ToolPrincipal, ToolScope } from "../src/gateway/tools/definition.js";
import { opSpecs, type OpName } from "../src/shared/executor-protocol.js";

const allOperations = new Set(Object.keys(opSpecs) as OpName[]);
const scopes = new Set<ToolScope>(["read", "write", "publish", "worktree:merge"]);

function instructions(
  toolsets: string | null,
  principal: ToolPrincipal = "human",
  operations: ReadonlySet<OpName> = allOperations,
) {
  const selected = selectTools(toolsets, operations, principal);
  if (!selected) throw new Error(`Invalid toolsets: ${toolsets}`);
  return buildServerInstructions(selected, operations, false, principal, scopes);
}

describe("server instructions for unloaded toolsets", () => {
  it("names print_pdf and the files toolset on a core-only connection", () => {
    const text = instructions(null);
    expect(text).toContain("files is not loaded:");
    expect(text).toContain("print_pdf");
    expect(text).toContain("?toolsets=files");
    expect(text).toContain("admin is not loaded:");
    expect(text).not.toMatch(/\buvw\b/u);
    expect(text).not.toMatch(/print-pdf|browser's print dialog/u);
  });

  it("lists the toolsets a core,admin connection did not load", () => {
    const text = instructions("core,admin");
    expect(text).toContain("files is not loaded:");
    expect(text).toContain("print_pdf");
    expect(text).toContain("compile_markdown");
    expect(text).not.toContain("admin is not loaded:");
    expect(text).not.toContain("core is not loaded:");
  });

  it("omits the unloaded-toolset list when every toolset is loaded", () => {
    expect(instructions("all")).not.toContain("is not loaded:");
  });

  it("does not name print_pdf when the renderer cannot serve it", () => {
    const operations = new Set(
      [...allOperations].filter((name) => !name.startsWith("render.")),
    );
    const text = instructions("core", "human", operations);
    expect(text).toContain("files is not loaded:");
    expect(text).not.toContain("print_pdf");
    expect(text).toContain("compile_markdown");
  });

  it("does not list blob_upload as missing for an agent whose core already has it", () => {
    const text = instructions("core", "agent_unclaimed");
    expect(text).toContain("files is not loaded:");
    expect(text).toContain("print_pdf");
    expect(text).toContain("blob_download");
    expect(text).not.toMatch(/files is not loaded:[^.]*\bblob_upload\b/);
  });
});
