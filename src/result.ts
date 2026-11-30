export type ToolResult = { content: Array<{ type: "text"; text: string }> };

export function text(value: string): ToolResult {
  return { content: [{ type: "text", text: value }] };
}
