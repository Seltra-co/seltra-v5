import type { LocalAgentFixture } from "../../../../testing/fake-llm-server/localAgentTypes";

// Seltra Chat keeps only read_file, grep and list_files (chat_context.ts), so the ask fixture
// looks a file up with read_file instead of a sandbox script.
export const fixture: LocalAgentFixture = {
  description: "Read a file in ask mode (read-only)",
  turns: [
    {
      text: "Let me look at that file.",
      toolCalls: [
        {
          name: "read_file",
          args: {
            path: "src/App.tsx",
          },
        },
      ],
    },
    {
      text: "This is a simple React component that renders a div with the text 'Minimal imported app'. The component is exported as the default export.",
    },
  ],
};
